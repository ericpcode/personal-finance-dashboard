/**
 * Running docker for the backup scripts. Everything goes through a Spawner
 * so tests can fake it and never start Docker.
 *
 * OUTPUT RULE: stderr from docker, pg_dump, and pg_restore is never printed.
 * It can contain hosts, user names, or (for pg_restore) rows from the dump.
 * Callers report exit codes and fixed messages only.
 */
import { spawn } from 'node:child_process'
import { Readable, type Writable } from 'node:stream'
import { SafeError } from '../plaidTokenLoader.js'

export interface ProcessHandle {
  stdout: Readable
  /** Present when the process was started with stdin: 'pipe'. */
  stdin: Writable | null
  /**
   * Exit code. Never rejects: a failed start resolves 127 when the command
   * wasn't found, -1 for any other start error.
   */
  exit: Promise<number>
  /** Collected stderr, capped. For pattern checks only; never print it. */
  stderr(): string
  kill(): void
}

export interface SpawnOptions {
  env: NodeJS.ProcessEnv
  stdin: 'pipe' | 'ignore'
}

export type Spawner = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => ProcessHandle

const STDERR_CAP = 64 * 1024

/** The real spawner. No shell, so arguments are passed as they are. */
export const spawnProcess: Spawner = (command, args, options) => {
  const child = spawn(command, args, {
    env: options.env,
    stdio: [options.stdin, 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
  })
  if (!child.stdout || !child.stderr) {
    throw new SafeError('Could not start docker (no output pipes)')
  }
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    if (stderr.length < STDERR_CAP) stderr += chunk
  })
  const exit = new Promise<number>((resolve) => {
    child.once('error', (error: NodeJS.ErrnoException) => {
      resolve(error.code === 'ENOENT' ? 127 : -1)
    })
    child.once('close', (code) => resolve(code ?? -1))
  })
  return {
    stdout: child.stdout,
    stdin: child.stdin,
    exit,
    stderr: () => stderr,
    kill: () => {
      child.kill()
    },
  }
}

/** Run to completion and collect stdout as text. */
export async function runForOutput(
  spawner: Spawner,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const handle = spawner(command, args, { env, stdin: 'ignore' })
  const chunks: Buffer[] = []
  const collect = (async () => {
    for await (const chunk of handle.stdout) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
    }
  })()
  const [code] = await Promise.all([handle.exit, collect.catch(() => {})])
  return {
    code,
    stdout: Buffer.concat(chunks).toString('utf8'),
    stderr: handle.stderr(),
  }
}

/**
 * A fixed message for a pg_dump that ran directly (PG_DUMP_MODE=local) and
 * failed. The collected stderr is only matched against one pattern here and
 * is never printed.
 */
export function describeLocalExit(
  step: string,
  code: number,
  stderr: string,
): string {
  if (code === 127) {
    return `${step} failed: ${step} was not found on PATH (is the Postgres client installed?)`
  }
  if (
    /server version mismatch|aborting because of server version/i.test(stderr)
  ) {
    return `${step} failed: its version is older than the database server's (rebuild the image with a newer PG_MAJOR)`
  }
  return `${step} failed (exit code ${code}; details hidden)`
}

/** A fixed message for a docker exit code. Never includes stderr. */
export function describeExit(step: string, code: number): string {
  if (code === 127) return `${step} failed: docker was not found on PATH`
  if (code === 125) {
    return `${step} failed: docker could not start the container (is Docker Desktop running?)`
  }
  return `${step} failed (exit code ${code}; details hidden)`
}

/**
 * Variables that may come from be/.env. None of them are passed to docker
 * processes, except DATABASE_URL where a caller adds it back on purpose.
 */
const APP_ENV_NAMES = new Set([
  'NODE_ENV',
  'PORT',
  'DATABASE_URL',
  'TEST_DATABASE_URL',
  'TOKEN_ENCRYPTION_KEY',
  'BACKUP_ENCRYPTION_KEY',
  'BACKUP_DIR',
  'PG_DOCKER_IMAGE',
  'PG_DUMP_MODE',
  'API_TOKEN',
  'DISCORD_WEBHOOK_URL',
  'DISCORD_WEBHOOK_URL_P1',
  'PLAID_CLIENT_ID',
  'PLAID_SECRET',
  'PLAID_ENV',
  'PLAID_TOKENS_DIR',
])

/**
 * Environment for a docker CLI process: the parent's (docker needs PATH,
 * its config, and so on) minus every app variable, plus `extra`. Only names
 * given with `-e` reach a container; this keeps the rest out of the docker
 * CLI process too.
 */
export function dockerEnv(
  base: NodeJS.ProcessEnv,
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(base)) {
    if (!APP_ENV_NAMES.has(name.toUpperCase())) env[name] = value
  }
  return { ...env, ...extra }
}

/** The only parent variables a directly run pg_dump may see. */
const LOCAL_PG_DUMP_ENV_NAMES = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TZ',
  'LANG',
  'LC_ALL',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
]

/**
 * Environment for a pg_dump that runs directly (PG_DUMP_MODE=local): a short
 * allowlist from the parent, plus DATABASE_URL. Nothing else gets through, so
 * no key, token, webhook, or PG* variable (which libpq would honor) reaches
 * pg_dump or the shell that starts it.
 */
export function localPgDumpEnv(
  base: NodeJS.ProcessEnv,
  databaseUrl: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const name of LOCAL_PG_DUMP_ENV_NAMES) {
    const value = base[name]
    if (value !== undefined) env[name] = value
  }
  return { ...env, DATABASE_URL: databaseUrl }
}

/**
 * pg_dump in the container is libpq, which needs a CA source to verify the
 * server. With sslmode=verify-full and no sslrootcert, add sslrootcert=system
 * (the container's CA store). The URL is otherwise left as it is.
 */
export function withSslRootCert(databaseUrl: string): string {
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new SafeError('DATABASE_URL is not a valid URL')
  }
  const sslmode = url.searchParams.get('sslmode')
  if (sslmode !== 'verify-full' || url.searchParams.has('sslrootcert')) {
    return databaseUrl
  }
  const hashAt = databaseUrl.indexOf('#')
  const base = hashAt === -1 ? databaseUrl : databaseUrl.slice(0, hashAt)
  const separator = base.includes('?') ? '&' : '?'
  return `${base}${separator}sslrootcert=system`
}

const LOCAL_TCP_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/**
 * True for a Docker endpoint on this machine: a named pipe, a unix socket,
 * or tcp to a loopback address. Anything else (ssh://, a remote tcp host)
 * is not local.
 */
export function isLocalDockerEndpoint(endpoint: string): boolean {
  const value = endpoint.trim()
  if (/^npipe:\/\//i.test(value) || /^unix:\/\//i.test(value)) return true
  if (/^tcp:\/\//i.test(value)) {
    try {
      return LOCAL_TCP_HOSTS.has(
        new URL(value.replace(/^tcp:/i, 'http:')).hostname,
      )
    } catch {
      return false
    }
  }
  return false
}

/**
 * Refuse to run restore checks against a Docker daemon that isn't on this
 * machine. Checks DOCKER_HOST, then the endpoint of the current docker
 * context.
 */
export async function assertLocalDocker(
  spawner: Spawner,
  baseEnv: NodeJS.ProcessEnv,
): Promise<void> {
  const dockerHost = baseEnv.DOCKER_HOST?.trim()
  if (dockerHost && !isLocalDockerEndpoint(dockerHost)) {
    throw new SafeError(
      'Refusing to restore: DOCKER_HOST points at a non-local Docker daemon',
    )
  }
  const { code, stdout } = await runForOutput(
    spawner,
    'docker',
    ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    dockerEnv(baseEnv),
  )
  if (code !== 0)
    throw new SafeError(describeExit('docker context inspect', code))
  const endpoint = stdout.trim()
  if (!isLocalDockerEndpoint(endpoint)) {
    throw new SafeError(
      'Refusing to restore: the current docker context is not a local Docker daemon',
    )
  }
}
