/**
 * Running rclone for the offsite copies. Everything goes through a Spawner,
 * so tests use a fake and never start rclone, never touch a network, and
 * never see a login token.
 *
 * SAFETY RULES (each one has a test):
 * - A CLOSED list of subcommands: lsjson (list), copyto (upload or download
 *   one file), and version. Nothing that can delete, overwrite, move, or
 *   rewrite the remote (delete, purge, sync, move, cleanup, ...) can be run:
 *   `run` refuses any other name before a process is started.
 * - An upload never replaces an existing remote file (--ignore-existing,
 *   --immutable).
 * - OUTPUT RULE: rclone's stdout (apart from the parsed listing) and stderr
 *   are never printed. They can name remotes, folders, or carry parts of
 *   the login. Callers get fixed messages chosen from the exit code, and
 *   stderr is only matched against a pattern for the "login expired" hint.
 * - The config file (which holds the login token) is passed as a path in
 *   --config; its contents are never read here. The environment given to
 *   rclone is a short allowlist, so no app secret reaches it.
 */
import { z } from 'zod'
import { SafeError } from '../plaidTokenLoader.js'
import { runForOutput, type Spawner } from './docker.js'

/** The only rclone subcommands this program can run. */
export const ALLOWED_SUBCOMMANDS = ['lsjson', 'copyto', 'version'] as const
export type RcloneSubcommand = (typeof ALLOWED_SUBCOMMANDS)[number]

/** Environment variables rclone may see (names only; values pass through). */
const ENV_ALLOWLIST = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'SystemRoot',
  'TMP',
  'TEMP',
  'TMPDIR',
  'TZ',
  'LANG',
  'LC_ALL',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
] as const

export function rcloneEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const name of ENV_ALLOWLIST) {
    const value = base[name]
    if (value !== undefined) env[name] = value
  }
  return env
}

/**
 * A fixed message for a failed rclone call. stderr is only tested against
 * one pattern (a login that expired or was revoked) and is never printed.
 */
export function describeRcloneExit(code: number, stderr: string): string {
  if (
    /invalid_grant|token.*(expired|revoked)|cannot fetch token/i.test(stderr)
  ) {
    return 'rclone failed: the login has expired or was revoked (run rclone config again to sign in)'
  }
  switch (code) {
    case 127:
      return 'rclone failed: rclone was not found (is it installed, on PATH, or OFFSITE_RCLONE_BIN set?)'
    case 3:
      return 'rclone failed: a remote folder was not found'
    case 4:
      return 'rclone failed: a file was not found'
    case 5:
      return 'rclone failed: a temporary error (try again later)'
    case 7:
      return 'rclone failed: a fatal error (check the remote and the config)'
    default:
      return `rclone failed (exit code ${code}; details hidden)`
  }
}

export interface RemoteFile {
  name: string
  size: number
  /** Present when the provider reports an MD5. Lower-case hex. */
  md5?: string
}

const listingSchema = z.array(
  z.object({
    Name: z.string(),
    Size: z.number(),
    Hashes: z.record(z.string(), z.string()).optional(),
  }),
)

export interface Rclone {
  /** The rclone version line, to prove it starts. */
  version(): Promise<string>
  /** Files (not folders) directly inside a remote folder. [] if it doesn't exist. */
  list(remoteDir: string): Promise<RemoteFile[]>
  /** Copy one local file to a remote path that must not exist yet. */
  upload(localFile: string, remoteFile: string): Promise<void>
  /** Copy one remote file to a new local path. */
  download(remoteFile: string, localFile: string): Promise<void>
}

export interface RcloneOptions {
  spawner: Spawner
  /** The rclone program. */
  bin: string
  /** Absolute path of the rclone config file. */
  configFile: string
  baseEnv: NodeJS.ProcessEnv
}

export function createRclone(options: RcloneOptions): Rclone {
  const env = rcloneEnv(options.baseEnv)

  async function run(sub: RcloneSubcommand, args: string[]) {
    // Defence in depth: the type already limits this, a cast cannot widen it.
    if (!ALLOWED_SUBCOMMANDS.includes(sub)) {
      throw new SafeError('rclone subcommand not allowed')
    }
    const result = await runForOutput(
      options.spawner,
      options.bin,
      ['--config', options.configFile, '--quiet', sub, ...args],
      env,
    )
    return result
  }

  function fail(code: number, stderr: string): never {
    throw new SafeError(describeRcloneExit(code, stderr))
  }

  return {
    async version() {
      const r = await run('version', [])
      if (r.code !== 0) fail(r.code, r.stderr)
      return r.stdout.split(/\r?\n/)[0]?.trim() ?? ''
    },

    async list(remoteDir) {
      const r = await run('lsjson', ['--files-only', '--hash', remoteDir])
      // Exit 3: the folder does not exist yet, which means no files.
      if (r.code === 3) return []
      if (r.code !== 0) fail(r.code, r.stderr)
      let parsed: z.infer<typeof listingSchema>
      try {
        parsed = listingSchema.parse(JSON.parse(r.stdout))
      } catch {
        throw new SafeError('rclone returned a listing that could not be read')
      }
      return parsed.map((item) => {
        const md5 = item.Hashes?.['md5'] ?? item.Hashes?.['MD5']
        return {
          name: item.Name,
          size: item.Size,
          ...(md5 ? { md5: md5.toLowerCase() } : {}),
        }
      })
    },

    async upload(localFile, remoteFile) {
      // --ignore-existing and --immutable: an existing remote file is never
      // replaced, even if it appeared after the listing was taken.
      const r = await run('copyto', [
        '--ignore-existing',
        '--immutable',
        localFile,
        remoteFile,
      ])
      if (r.code !== 0) fail(r.code, r.stderr)
    },

    async download(remoteFile, localFile) {
      const r = await run('copyto', [remoteFile, localFile])
      if (r.code !== 0) fail(r.code, r.stderr)
    },
  }
}
