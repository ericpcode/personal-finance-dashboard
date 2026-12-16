/**
 * Backup and restore scripts, with fakes only: a fake spawner stands in for
 * docker (nothing here starts Docker or touches a database), keys and
 * tokens are made up, and every file lives in a temporary directory.
 */
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { chmod } from 'node:fs/promises'
import { PassThrough, Readable, Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { safeErrorMessage } from '../scripts/backup/cli.js'
import { backupDatabase, PG_DUMP_SCRIPT } from '../scripts/backup/dbBackup.js'
import { checkDbBackup, parseCounts } from '../scripts/backup/dbRestoreCheck.js'
import {
  assertLocalDocker,
  describeLocalExit,
  dockerEnv,
  isLocalDockerEndpoint,
  localPgDumpEnv,
  spawnProcess,
  type ProcessHandle,
  type Spawner,
  withSslRootCert,
} from '../scripts/backup/docker.js'
import {
  assertOutsideRepo,
  backupFileName,
  backupKindOf,
  isInsideDir,
  newestBackup,
  parseKeep,
  pruneBackups,
  REPO_ROOT,
  resolveBackupDir,
  utcTimestamp,
} from '../scripts/backup/paths.js'
import {
  backupTokens,
  checkTokenBackup,
  readTokenBackup,
  restoreTokens,
} from '../scripts/backup/tokenBackup.js'
import {
  loadEnv,
  requireBackupEncryptionKey,
  requirePgDockerImage,
  requirePgDumpMode,
} from '../src/config/env.js'
import {
  decryptFileToBuffer,
  encryptBufferToFile,
} from '../src/security/fileCrypto.js'

// ---------------------------------------------------------------- fakes

// Obviously fake values. Never real ones.
const KEY = Buffer.alloc(32, 3)
const KEY_B64 = KEY.toString('base64')
const OTHER_KEY_B64 = Buffer.alloc(32, 4).toString('base64')
const FAKE_PASSWORD = 'fake-pw-s3cr3t-9999'
const FAKE_DB_URL = `postgres://fake_user:${FAKE_PASSWORD}@db.fake-host.example/fakedb?sslmode=verify-full`
const FAKE_DUMP = Buffer.concat([
  Buffer.from('PGDMP'),
  Buffer.from('fake dump bytes ACME LANDLORD -1234.56 '.repeat(500)),
])
const FAKE_TOKEN_FILES = [
  {
    name: 'acme-fake-bank-secret-name.json',
    content: {
      label: 'Acme Fake Bank',
      item_id: 'fake-item-id-111',
      access_token: 'access-fake-token-aaa',
      saved: '2026-01-01T00:00:00Z',
    },
  },
  {
    name: 'globex-fake-credit-union.json',
    content: {
      label: 'Globex Fake Credit Union',
      item_id: 'fake-item-id-222',
      access_token: 'access-fake-token-bbb',
      saved: '2026-01-02T00:00:00Z',
    },
  },
]
const SECRETS = [
  KEY_B64,
  FAKE_DB_URL,
  FAKE_PASSWORD,
  'db.fake-host.example',
  'ACME LANDLORD',
  ...FAKE_TOKEN_FILES.flatMap((f) => [
    f.name,
    f.content.label,
    f.content.item_id,
    f.content.access_token,
  ]),
]

/** The error a promise rejects with (fails the test if it resolves). */
async function errorOf(promise: Promise<unknown>): Promise<Error> {
  const outcome = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(outcome).toBeInstanceOf(Error)
  return outcome as Error
}

function expectNoSecrets(lines: string[]) {
  const text = lines.join('\n')
  for (const secret of SECRETS) expect(text).not.toContain(secret)
}

interface Call {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
  stdinData?: Buffer
}

interface FakeReply {
  stdout?: Buffer | string
  code?: number
  stderr?: string
}

/**
 * A fake docker. `reply` picks the result for each call from its args.
 * Records every call, including bytes written to stdin.
 */
function fakeSpawner(reply: (args: string[]) => FakeReply) {
  const calls: Call[] = []
  const spawner: Spawner = (command, args, options) => {
    const r = reply(args)
    const call: Call = { command, args: [...args], env: { ...options.env } }
    calls.push(call)
    let stdin: Writable | null = null
    let stdinDone: Promise<void> = Promise.resolve()
    if (options.stdin === 'pipe') {
      const chunks: Buffer[] = []
      let finish!: () => void
      stdinDone = new Promise((resolve) => (finish = resolve))
      stdin = new Writable({
        write(chunk: Buffer, _enc, cb) {
          chunks.push(chunk)
          cb()
        },
        final(cb) {
          call.stdinData = Buffer.concat(chunks)
          finish()
          cb()
        },
        destroy(error, cb) {
          call.stdinData = Buffer.concat(chunks)
          finish()
          cb(error)
        },
      })
    }
    const stdout =
      r.stdout === undefined
        ? Readable.from([])
        : Readable.from([Buffer.from(r.stdout)])
    const handle: ProcessHandle = {
      stdout,
      stdin,
      exit: stdinDone.then(() => r.code ?? 0),
      stderr: () => r.stderr ?? '',
      kill: () => {},
    }
    return handle
  }
  return { spawner, calls }
}

const LOCAL_CONTEXT: FakeReply = {
  stdout: 'npipe:////./pipe/dockerDesktopLinuxEngine\n',
}

let dir: string
let output: string[]
const log = (line: string) => output.push(line)

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'pfd-backup-'))
  output = []
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

// ---------------------------------------------------------------- config

describe('backup config', () => {
  it('is optional for loadEnv, even when malformed', () => {
    const env = loadEnv({ BACKUP_ENCRYPTION_KEY: 'not-a-key' })
    expect(env.BACKUP_DIR).toBeUndefined()
  })

  it('requires a key of exactly 32 bytes without echoing it', () => {
    expect(() => requireBackupEncryptionKey(loadEnv({}))).toThrow(
      'BACKUP_ENCRYPTION_KEY is not set',
    )
    const short = Buffer.alloc(16, 1).toString('base64')
    let message = ''
    try {
      requireBackupEncryptionKey(loadEnv({ BACKUP_ENCRYPTION_KEY: short }))
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toMatch(/BACKUP_ENCRYPTION_KEY must be base64/)
    expect(message).not.toContain(short)
    expect(
      requireBackupEncryptionKey(loadEnv({ BACKUP_ENCRYPTION_KEY: KEY_B64 })),
    ).toEqual(KEY)
  })

  it('rejects a backup key equal to TOKEN_ENCRYPTION_KEY', () => {
    const env = loadEnv({
      BACKUP_ENCRYPTION_KEY: KEY_B64,
      TOKEN_ENCRYPTION_KEY: KEY_B64,
    })
    expect(() => requireBackupEncryptionKey(env)).toThrow(/different from/)
    expect(
      requireBackupEncryptionKey(
        loadEnv({
          BACKUP_ENCRYPTION_KEY: KEY_B64,
          TOKEN_ENCRYPTION_KEY: OTHER_KEY_B64,
        }),
      ),
    ).toEqual(KEY)
  })

  it('defaults PG_DOCKER_IMAGE and rejects option-like values', () => {
    expect(requirePgDockerImage(loadEnv({}))).toBe('postgres:18')
    expect(
      requirePgDockerImage(loadEnv({ PG_DOCKER_IMAGE: 'postgres:17' })),
    ).toBe('postgres:17')
    expect(() =>
      requirePgDockerImage(loadEnv({ PG_DOCKER_IMAGE: '--privileged' })),
    ).toThrow(/PG_DOCKER_IMAGE/)
  })

  it('defaults BACKUP_DIR to finance-backups in the user profile', () => {
    expect(resolveBackupDir({ USERPROFILE: path.join(dir, 'me') })).toBe(
      path.join(dir, 'me', 'finance-backups'),
    )
    expect(resolveBackupDir({ BACKUP_DIR: path.join(dir, 'x') })).toBe(
      path.join(dir, 'x'),
    )
  })

  it('prints env and crypto errors but hides anything else', () => {
    expect(
      safeErrorMessage(new Error('BACKUP_ENCRYPTION_KEY is not set'), 'x'),
    ).toBe('BACKUP_ENCRYPTION_KEY is not set')
    expect(
      safeErrorMessage(new Error(`connect failed ${FAKE_DB_URL}`), 'hidden'),
    ).toBe('hidden')
  })
})

// ---------------------------------------------------------------- paths

describe('inside-the-repo refusal', () => {
  it('detects paths inside and outside a directory', () => {
    const repo = path.join(dir, 'repo')
    expect(isInsideDir(repo, repo)).toBe(true)
    expect(isInsideDir(path.join(repo, 'be', 'backups'), repo)).toBe(true)
    expect(isInsideDir(path.join(dir, 'repo-other'), repo)).toBe(false)
    expect(isInsideDir(path.join(repo, '..', 'elsewhere'), repo)).toBe(false)
    expect(isInsideDir(path.join(repo, 'x', '..', '..', 'out'), repo)).toBe(
      false,
    )
    expect(isInsideDir(path.join(repo, '..foo'), repo)).toBe(true)
  })

  it('refuses a folder inside the repository, existing or not', async () => {
    const repo = path.join(dir, 'repo')
    await mkdir(path.join(repo, 'be'), { recursive: true })
    for (const target of [
      repo,
      path.join(repo, 'be'),
      path.join(repo, 'not', 'yet', 'created'),
      path.join(dir, 'other', '..', 'repo', 'be'),
    ]) {
      await expect(
        assertOutsideRepo(target, 'BACKUP_DIR', repo),
      ).rejects.toThrow(/BACKUP_DIR is inside the repository/)
    }
    await expect(
      assertOutsideRepo(path.join(dir, 'backups'), 'BACKUP_DIR', repo),
    ).resolves.toBeUndefined()
  })

  it.skipIf(process.platform !== 'win32')(
    'ignores letter case on Windows',
    async () => {
      const repo = path.join(dir, 'Repo')
      await mkdir(repo)
      await expect(
        assertOutsideRepo(path.join(dir, 'REPO', 'x'), 'BACKUP_DIR', repo),
      ).rejects.toThrow(/inside the repository/)
    },
  )

  it('refuses the real repository and its be folder by default', async () => {
    await expect(assertOutsideRepo(REPO_ROOT, 'BACKUP_DIR')).rejects.toThrow()
    await expect(
      assertOutsideRepo(path.join(REPO_ROOT, 'be', 'backups'), 'BACKUP_DIR'),
    ).rejects.toThrow()
  })

  it('does not print the path', async () => {
    const repo = path.join(dir, 'repo-with-a-private-name')
    await mkdir(repo)
    const error = await errorOf(assertOutsideRepo(repo, 'BACKUP_DIR', repo))
    expect(error.message).not.toContain('private-name')
  })
})

// ---------------------------------------------------------------- naming and retention

describe('backup names and retention', () => {
  const at = (day: number) => new Date(Date.UTC(2026, 0, day, 3, 0, 0))

  it('names backups with a UTC timestamp', () => {
    expect(utcTimestamp(new Date('2026-12-15T03:04:05.678Z'))).toBe(
      '20261215T030405Z',
    )
    expect(backupFileName('db', at(2))).toBe('db-20260102T030000Z.dump.enc')
    expect(backupFileName('tokens', at(2))).toBe(
      'tokens-20260102T030000Z.tokens.enc',
    )
    expect(backupKindOf('C:\\x\\db-20260102T030000Z.dump.enc')).toBe('db')
    expect(backupKindOf('tokens-1.tokens.enc')).toBe('tokens')
    expect(backupKindOf('notes.txt')).toBeNull()
  })

  it('parses --keep', () => {
    expect(parseKeep(undefined)).toBe(14)
    expect(parseKeep('3')).toBe(3)
    for (const bad of ['0', '-1', '2.5', 'abc', '']) {
      expect(() => parseKeep(bad)).toThrow(/--keep/)
    }
  })

  it('deletes only the oldest db backups beyond keep', async () => {
    for (let day = 1; day <= 5; day++) {
      await writeFile(path.join(dir, backupFileName('db', at(day))), 'x')
    }
    await writeFile(path.join(dir, backupFileName('tokens', at(1))), 'x')
    await writeFile(path.join(dir, 'db-notes.txt'), 'x')
    await writeFile(
      path.join(dir, 'db-20260101T030000Z.dump.enc.abc.partial'),
      'x',
    )

    expect(await pruneBackups(dir, 'db', 2)).toBe(3)
    expect((await readdir(dir)).sort()).toEqual(
      [
        'db-20260101T030000Z.dump.enc.abc.partial',
        'db-20260104T030000Z.dump.enc',
        'db-20260105T030000Z.dump.enc',
        'db-notes.txt',
        'tokens-20260101T030000Z.tokens.enc',
      ].sort(),
    )
    expect(await pruneBackups(dir, 'db', 2)).toBe(0)
    expect(await newestBackup(dir, 'db')).toBe(
      path.join(dir, 'db-20260105T030000Z.dump.enc'),
    )
  })

  it('refuses keep below 1', async () => {
    await expect(pruneBackups(dir, 'db', 0)).rejects.toThrow()
  })
})

// ---------------------------------------------------------------- docker helpers

describe('docker helpers', () => {
  it('adds sslrootcert=system only for verify-full without one', () => {
    expect(withSslRootCert('postgres://u:p@h/d?sslmode=verify-full')).toBe(
      'postgres://u:p@h/d?sslmode=verify-full&sslrootcert=system',
    )
    expect(withSslRootCert('postgres://u:p@h/d?sslmode=require')).toBe(
      'postgres://u:p@h/d?sslmode=require',
    )
    expect(
      withSslRootCert(
        'postgres://u:p@h/d?sslmode=verify-full&sslrootcert=/ca.pem',
      ),
    ).toBe('postgres://u:p@h/d?sslmode=verify-full&sslrootcert=/ca.pem')
    expect(withSslRootCert('postgres://u:p@h/d')).toBe('postgres://u:p@h/d')
  })

  it('strips app variables from the docker environment', () => {
    const env = dockerEnv(
      {
        PATH: '/bin',
        DATABASE_URL: FAKE_DB_URL,
        TOKEN_ENCRYPTION_KEY: OTHER_KEY_B64,
        BACKUP_ENCRYPTION_KEY: KEY_B64,
        PLAID_SECRET: 'fake-plaid-secret',
        PLAID_CLIENT_ID: 'fake-client',
        TEST_DATABASE_URL: 'postgres://local',
      },
      { EXTRA: '1' },
    )
    expect(env).toEqual({ PATH: '/bin', EXTRA: '1' })
  })

  it('knows which docker endpoints are local', () => {
    for (const local of [
      'npipe:////./pipe/docker_engine',
      'npipe:////./pipe/dockerDesktopLinuxEngine',
      'unix:///var/run/docker.sock',
      'tcp://localhost:2375',
      'tcp://127.0.0.1:2376',
      'tcp://[::1]:2375',
    ]) {
      expect(isLocalDockerEndpoint(local)).toBe(true)
    }
    for (const remote of [
      'tcp://10.0.0.5:2376',
      'tcp://docker.example.com:2376',
      'ssh://user@remote-host',
      'tcp://localhost.example.com:2375',
      '',
    ]) {
      expect(isLocalDockerEndpoint(remote)).toBe(false)
    }
  })
})

describe('refuse non-local restore target', () => {
  it('refuses a remote DOCKER_HOST before running anything', async () => {
    const { spawner, calls } = fakeSpawner(() => LOCAL_CONTEXT)
    await expect(
      assertLocalDocker(spawner, { DOCKER_HOST: 'ssh://user@remote-host' }),
    ).rejects.toThrow(/non-local/)
    expect(calls).toEqual([])
  })

  it('refuses a remote docker context', async () => {
    const { spawner } = fakeSpawner(() => ({ stdout: 'tcp://10.0.0.5:2376\n' }))
    await expect(assertLocalDocker(spawner, {})).rejects.toThrow(/not a local/)
  })

  it('accepts the local Docker Desktop context', async () => {
    const { spawner } = fakeSpawner(() => LOCAL_CONTEXT)
    await expect(assertLocalDocker(spawner, {})).resolves.toBeUndefined()
  })

  it('never restores a db backup when the target is remote', async () => {
    const file = path.join(dir, 'db-20260101T000000Z.dump.enc')
    await encryptBufferToFile(FAKE_DUMP, file, KEY)
    const { spawner, calls } = fakeSpawner((args) =>
      args[0] === 'context' ? { stdout: 'ssh://user@remote-host\n' } : {},
    )
    await expect(
      checkDbBackup({ file, key: KEY, spawner, baseEnv: {}, log }),
    ).rejects.toThrow(/not a local/)
    expect(calls.map((c) => c.args[0])).toEqual(['context'])
  })
})

// ---------------------------------------------------------------- backup:db

describe('backup:db', () => {
  function run(
    spawner: Spawner,
    keep = 14,
    now = new Date('2026-12-15T03:00:00Z'),
  ) {
    return backupDatabase({
      databaseUrl: FAKE_DB_URL,
      image: 'postgres:18',
      dir,
      key: KEY,
      keep,
      now,
      spawner,
      baseEnv: {
        PATH: '/bin',
        DATABASE_URL: FAKE_DB_URL,
        BACKUP_ENCRYPTION_KEY: KEY_B64,
        TOKEN_ENCRYPTION_KEY: OTHER_KEY_B64,
        PLAID_SECRET: 'fake-plaid-secret',
      },
      log,
    })
  }

  it('streams pg_dump through encryption into a timestamped file', async () => {
    const { spawner, calls } = fakeSpawner(() => ({ stdout: FAKE_DUMP }))
    const result = await run(spawner)

    expect(path.basename(result.file)).toBe('db-20261215T030000Z.dump.enc')
    expect(await decryptFileToBuffer(result.file, KEY)).toEqual(FAKE_DUMP)
    expect(
      (await readFile(result.file)).includes(Buffer.from('ACME LANDLORD')),
    ).toBe(false)

    expect(calls).toHaveLength(1)
    const [call] = calls
    expect(call?.command).toBe('docker')
    expect(call?.args).toEqual([
      'run',
      '--rm',
      '-e',
      'DATABASE_URL',
      'postgres:18',
      'sh',
      '-c',
      PG_DUMP_SCRIPT,
    ])
    expect(PG_DUMP_SCRIPT).toContain('--format=custom')
    expect(PG_DUMP_SCRIPT).toContain('--no-owner')
    expect(PG_DUMP_SCRIPT).toContain('--no-privileges')
    // The URL goes only through the environment, with sslrootcert added.
    expect(call?.args.join(' ')).not.toContain(FAKE_PASSWORD)
    expect(call?.env.DATABASE_URL).toBe(`${FAKE_DB_URL}&sslrootcert=system`)
    expect(call?.env.PATH).toBe('/bin')
    expect(call?.env.BACKUP_ENCRYPTION_KEY).toBeUndefined()
    expect(call?.env.TOKEN_ENCRYPTION_KEY).toBeUndefined()
    expect(call?.env.PLAID_SECRET).toBeUndefined()
    expectNoSecrets(output)
  })

  it('writes nothing when pg_dump fails, and hides its stderr', async () => {
    const { spawner } = fakeSpawner(() => ({
      stdout: 'partial',
      code: 1,
      stderr: `connection to ${FAKE_DB_URL} failed`,
    }))
    const error = await errorOf(run(spawner))
    expect(error.message).toMatch(/pg_dump failed \(exit code 1/)
    expect(await readdir(dir)).toEqual([])
    expectNoSecrets([...output, error.message])
  })

  it('writes nothing when pg_dump produces no output', async () => {
    const { spawner } = fakeSpawner(() => ({}))
    await expect(run(spawner)).rejects.toThrow(/no output/)
    expect(await readdir(dir)).toEqual([])
  })

  it('explains a missing docker', async () => {
    const { spawner } = fakeSpawner(() => ({ code: 127 }))
    await expect(run(spawner)).rejects.toThrow(/docker was not found/)
  })

  it('keeps only the newest N db backups', async () => {
    const { spawner } = fakeSpawner(() => ({ stdout: FAKE_DUMP }))
    for (let day = 1; day <= 4; day++) {
      await run(spawner, 2, new Date(Date.UTC(2026, 0, day)))
    }
    expect((await readdir(dir)).sort()).toEqual([
      'db-20260103T000000Z.dump.enc',
      'db-20260104T000000Z.dump.enc',
    ])
    expect(output.at(-1)).toMatch(/deleted 1 older/)
  })
})

// ------------------------------------------------- backup:db, pg_dump local

describe('PG_DUMP_MODE', () => {
  it('is optional for loadEnv, even when malformed', () => {
    expect(() => loadEnv({ PG_DUMP_MODE: 'banana' })).not.toThrow()
  })

  it('defaults to docker; accepts docker and local, with spaces', () => {
    expect(requirePgDumpMode(loadEnv({}))).toBe('docker')
    expect(requirePgDumpMode(loadEnv({ PG_DUMP_MODE: '' }))).toBe('docker')
    expect(requirePgDumpMode(loadEnv({ PG_DUMP_MODE: 'docker' }))).toBe(
      'docker',
    )
    expect(requirePgDumpMode(loadEnv({ PG_DUMP_MODE: ' local ' }))).toBe(
      'local',
    )
  })

  it('anything else is an error that names the variable, not the value', () => {
    for (const bad of ['Local', 'LOCAL', 'native', 'sh -c x', '1']) {
      const error = (() => {
        try {
          requirePgDumpMode(loadEnv({ PG_DUMP_MODE: bad }))
        } catch (e) {
          return e as Error
        }
        return null
      })()
      expect(error?.message, bad).toBe('PG_DUMP_MODE must be docker or local')
      // So the backup scripts will print it (see safeErrorMessage).
      expect(safeErrorMessage(error, 'fallback')).toBe(error?.message)
    }
  })
})

describe('localPgDumpEnv and describeLocalExit', () => {
  it('keeps only a short allowlist, plus DATABASE_URL', () => {
    const env = localPgDumpEnv(
      {
        PATH: '/usr/bin',
        HOME: '/home/node',
        TZ: 'America/New_York',
        LANG: 'C.UTF-8',
        SSL_CERT_FILE: '/etc/ssl/certs/ca-certificates.crt',
        DATABASE_URL: 'postgres://old@h/db',
        BACKUP_ENCRYPTION_KEY: KEY_B64,
        TOKEN_ENCRYPTION_KEY: OTHER_KEY_B64,
        PLAID_SECRET: 'fake-plaid-secret',
        API_TOKEN: 'fake-api-token',
        DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/fake',
        PGPASSWORD: 'fake-pgpassword',
        PGHOST: 'other-host.example',
        JOBS_RUNNER_ID: 'container',
      },
      'postgres://new@h/db',
    )
    expect(env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/node',
      TZ: 'America/New_York',
      LANG: 'C.UTF-8',
      SSL_CERT_FILE: '/etc/ssl/certs/ca-certificates.crt',
      DATABASE_URL: 'postgres://new@h/db',
    })
  })

  it('has fixed messages only, and stderr is matched but never printed', () => {
    const secret = `connection to ${FAKE_DB_URL} failed`
    expect(describeLocalExit('pg_dump', 127, secret)).toBe(
      'pg_dump failed: pg_dump was not found on PATH (is the Postgres client installed?)',
    )
    expect(
      describeLocalExit(
        'pg_dump',
        1,
        `pg_dump: error: aborting because of server version mismatch ${secret}`,
      ),
    ).toBe(
      "pg_dump failed: its version is older than the database server's (rebuild the image with a newer PG_MAJOR)",
    )
    for (const code of [1, 2, 137]) {
      const message = describeLocalExit('pg_dump', code, secret)
      expect(message).toBe(`pg_dump failed (exit code ${code}; details hidden)`)
      expect(message).not.toContain('fake')
    }
  })
})

const HAS_SH = spawnSync('sh', ['-c', 'true'], { stdio: 'ignore' }).status === 0

describe('backup:db with PG_DUMP_MODE=local', () => {
  function run(spawner: Spawner, now = new Date('2026-12-15T03:00:00Z')) {
    return backupDatabase({
      databaseUrl: FAKE_DB_URL,
      image: '',
      mode: 'local',
      dir,
      key: KEY,
      keep: 14,
      now,
      spawner,
      baseEnv: {
        PATH: '/usr/bin',
        HOME: '/home/node',
        DATABASE_URL: FAKE_DB_URL,
        BACKUP_ENCRYPTION_KEY: KEY_B64,
        TOKEN_ENCRYPTION_KEY: OTHER_KEY_B64,
        PLAID_SECRET: 'fake-plaid-secret',
        API_TOKEN: 'fake-api-token',
        DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/fake-token',
        PGPASSWORD: 'fake-pgpassword',
      },
      log,
    })
  }

  it('runs the same shell line directly, with no docker, and encrypts the dump', async () => {
    const { spawner, calls } = fakeSpawner(() => ({ stdout: FAKE_DUMP }))
    const result = await run(spawner)

    expect(path.basename(result.file)).toBe('db-20261215T030000Z.dump.enc')
    expect(await decryptFileToBuffer(result.file, KEY)).toEqual(FAKE_DUMP)
    expect(calls).toHaveLength(1)
    const [call] = calls
    expect(call?.command).toBe('sh')
    expect(call?.args).toEqual(['-c', PG_DUMP_SCRIPT])
    // The URL goes only through the environment, with sslrootcert added.
    expect(call?.args.join(' ')).not.toContain(FAKE_PASSWORD)
    expect(call?.env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/node',
      DATABASE_URL: `${FAKE_DB_URL}&sslrootcert=system`,
    })
    expect(output).toContain('Running pg_dump...')
    expectNoSecrets(output)
  })

  it('writes nothing when pg_dump fails, and prints only a fixed message', async () => {
    const { spawner } = fakeSpawner(() => ({
      stdout: 'partial',
      code: 1,
      stderr: `connection to ${FAKE_DB_URL} failed`,
    }))
    const error = await errorOf(run(spawner))
    expect(error.message).toBe('pg_dump failed (exit code 1; details hidden)')
    expect(await readdir(dir)).toEqual([])
    expectNoSecrets([...output, error.message])
  })

  it('says so when the client is older than the server, without printing stderr', async () => {
    const { spawner } = fakeSpawner(() => ({
      code: 1,
      stderr: `pg_dump: error: aborting because of server version mismatch (${FAKE_DB_URL})`,
    }))
    const error = await errorOf(run(spawner))
    expect(error.message).toContain('newer PG_MAJOR')
    expect(await readdir(dir)).toEqual([])
    expectNoSecrets([...output, error.message])
  })

  it('explains a missing pg_dump, and writes nothing for empty output', async () => {
    const missing = fakeSpawner(() => ({ code: 127 }))
    await expect(run(missing.spawner)).rejects.toThrow(
      /pg_dump was not found on PATH/,
    )
    const empty = fakeSpawner(() => ({}))
    await expect(run(empty.spawner)).rejects.toThrow(/no output/)
    expect(await readdir(dir)).toEqual([])
  })

  it('docker mode is still the default when no mode is given', async () => {
    const { spawner, calls } = fakeSpawner(() => ({ stdout: FAKE_DUMP }))
    await backupDatabase({
      databaseUrl: FAKE_DB_URL,
      image: 'postgres:18',
      dir,
      key: KEY,
      keep: 14,
      now: new Date('2026-12-15T03:00:00Z'),
      spawner,
      baseEnv: { PATH: '/bin' },
      log,
    })
    expect(calls[0]?.command).toBe('docker')
  })

  // A real process: sh runs a stand-in pg_dump found through PATH. Skipped
  // where there is no sh (a plain Windows shell; Git Bash has one).
  it.skipIf(!HAS_SH)(
    'a real sh runs pg_dump from PATH with only the allowed environment',
    async () => {
      const bin = path.join(dir, 'bin')
      const seen = path.join(dir, 'seen.txt')
      await mkdir(bin)
      const fake = path.join(bin, 'pg_dump')
      await writeFile(
        fake,
        [
          '#!/bin/sh',
          // Record the arguments and which sensitive variables are present.
          `printf '%s\\n' "$@" > '${seen}'`,
          `env | sort | grep -E '^(DATABASE_URL|BACKUP_ENCRYPTION_KEY|TOKEN_ENCRYPTION_KEY|API_TOKEN|DISCORD_WEBHOOK_URL|PGPASSWORD|PLAID_SECRET)=' | sed 's/=.*//' >> '${seen}'`,
          "printf 'PGDMP fake dump bytes'",
          '',
        ].join('\n'),
      )
      await chmod(fake, 0o755)
      const result = await backupDatabase({
        databaseUrl: FAKE_DB_URL,
        image: '',
        mode: 'local',
        dir: path.join(dir, 'out'),
        key: KEY,
        keep: 14,
        now: new Date('2026-12-15T03:00:00Z'),
        spawner: spawnProcess,
        baseEnv: {
          PATH: `${bin}${path.delimiter}${process.env.PATH ?? '/usr/bin:/bin'}`,
          BACKUP_ENCRYPTION_KEY: KEY_B64,
          TOKEN_ENCRYPTION_KEY: OTHER_KEY_B64,
          API_TOKEN: 'fake-api-token',
          DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/fake',
          PGPASSWORD: 'fake-pgpassword',
          PLAID_SECRET: 'fake-plaid-secret',
        },
        log,
      })
      expect((await decryptFileToBuffer(result.file, KEY)).toString()).toBe(
        'PGDMP fake dump bytes',
      )
      const recorded = (await readFile(seen, 'utf8')).trim().split('\n')
      expect(recorded).toEqual([
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        // The URL is the last argument (the shell expanded it); the only
        // variable that reached pg_dump is DATABASE_URL.
        `${FAKE_DB_URL}&sslrootcert=system`,
        'DATABASE_URL',
      ])
      expectNoSecrets(output)
    },
  )
})

// ---------------------------------------------------------------- tokens

describe('backup:tokens and restore:tokens', () => {
  let tokensDir: string
  let backupDir: string

  beforeEach(async () => {
    tokensDir = path.join(dir, 'tokens')
    backupDir = path.join(dir, 'backups')
    await mkdir(tokensDir)
    for (const f of FAKE_TOKEN_FILES) {
      await writeFile(path.join(tokensDir, f.name), JSON.stringify(f.content))
    }
    await writeFile(path.join(tokensDir, 'readme.txt'), 'not a token file')
  })

  const now = new Date('2026-12-15T03:00:00Z')

  it('packs every token file into one encrypted array and prints only the count', async () => {
    const { file, count } = await backupTokens({
      tokensDir,
      dir: backupDir,
      key: KEY,
      now,
      log,
    })
    expect(count).toBe(2)
    expect(path.basename(file)).toBe('tokens-20261215T030000Z.tokens.enc')
    expect(await readTokenBackup(file, KEY)).toEqual(
      FAKE_TOKEN_FILES.map((f) => f.content),
    )
    const raw = await readFile(file)
    expect(raw.includes(Buffer.from('access-fake-token-aaa'))).toBe(false)
    expect(output).toEqual([
      `Backed up 2 token files to ${path.basename(file)}`,
    ])
    expectNoSecrets(output)
  })

  it('refuses unreadable JSON without naming the file', async () => {
    await writeFile(
      path.join(tokensDir, 'broken-secret-name.json'),
      '{"access_token": "access-fake-token-ccc"',
    )
    const error = await errorOf(
      backupTokens({
        tokensDir,
        dir: backupDir,
        key: KEY,
        now,
        log,
      }),
    )
    expect(error.message).toMatch(/1 of 3 token files are not readable JSON/)
    expect(error.message).not.toContain('broken-secret-name')
    expect(error.message).not.toContain('access-fake-token-ccc')
    expect(await readdir(dir)).not.toContain('backups')
  })

  it('refuses an empty or missing token folder', async () => {
    await expect(
      backupTokens({
        tokensDir: path.join(dir, 'missing'),
        dir: backupDir,
        key: KEY,
        now,
        log,
      }),
    ).rejects.toThrow(/not found/)
    const empty = path.join(dir, 'empty')
    await mkdir(empty)
    await expect(
      backupTokens({ tokensDir: empty, dir: backupDir, key: KEY, now, log }),
    ).rejects.toThrow(/No token files/)
  })

  it('restore:check validates a tokens backup and prints only the count', async () => {
    const { file } = await backupTokens({
      tokensDir,
      dir: backupDir,
      key: KEY,
      now,
      log,
    })
    output = []
    expect(await checkTokenBackup(file, KEY, log)).toBe(2)
    expect(output).toEqual(['Tokens backup OK: 2 entries'])
  })

  it('restore:check rejects entries missing a field, by count only', async () => {
    const file = path.join(dir, 'tokens-20260101T000000Z.tokens.enc')
    const entries = [
      FAKE_TOKEN_FILES[0]?.content,
      { label: 'Acme Fake Bank', item_id: 'fake-item-id-111' },
    ]
    await encryptBufferToFile(Buffer.from(JSON.stringify(entries)), file, KEY)
    const error = await errorOf(checkTokenBackup(file, KEY, log))
    expect(error.message).toMatch(/1 of 2 entries are missing/)
    expectNoSecrets([...output, error.message])
  })

  it('restore:check fails loudly on a wrong key', async () => {
    const { file } = await backupTokens({
      tokensDir,
      dir: backupDir,
      key: KEY,
      now,
      log,
    })
    await expect(
      checkTokenBackup(file, Buffer.alloc(32, 5), log),
    ).rejects.toThrow(/authentication failed/)
  })

  it('restores the files into a new folder', async () => {
    const { file } = await backupTokens({
      tokensDir,
      dir: backupDir,
      key: KEY,
      now,
      log,
    })
    output = []
    const to = path.join(dir, 'restored', 'nested')
    expect(await restoreTokens({ file, to, key: KEY, log })).toBe(2)
    expect((await readdir(to)).sort()).toEqual([
      'plaid-token-001.json',
      'plaid-token-002.json',
    ])
    const first = JSON.parse(
      await readFile(path.join(to, 'plaid-token-001.json'), 'utf8'),
    )
    expect(first).toEqual(FAKE_TOKEN_FILES[0]?.content)
    expect(output).toEqual(['Restored 2 token files'])
    expectNoSecrets(output)
  })

  it('refuses to overwrite existing files and writes nothing', async () => {
    const { file } = await backupTokens({
      tokensDir,
      dir: backupDir,
      key: KEY,
      now,
      log,
    })
    const to = path.join(dir, 'restored')
    await mkdir(to)
    await writeFile(path.join(to, 'plaid-token-002.json'), 'keep me')
    await expect(restoreTokens({ file, to, key: KEY, log })).rejects.toThrow(
      /refusing to overwrite/,
    )
    expect(await readdir(to)).toEqual(['plaid-token-002.json'])
    expect(await readFile(path.join(to, 'plaid-token-002.json'), 'utf8')).toBe(
      'keep me',
    )
  })

  it('writes nothing from a tampered backup', async () => {
    const { file } = await backupTokens({
      tokensDir,
      dir: backupDir,
      key: KEY,
      now,
      log,
    })
    const bytes = await readFile(file)
    bytes[30] = (bytes[30] ?? 0) ^ 0x01
    await writeFile(file, bytes)
    const to = path.join(dir, 'restored')
    await expect(restoreTokens({ file, to, key: KEY, log })).rejects.toThrow(
      /authentication failed/,
    )
    await expect(readdir(to)).rejects.toThrow()
  })
})

// ---------------------------------------------------------------- restore:check (db)

describe('restore:check for a db backup', () => {
  const composeFile = path.join(tmpdir(), 'fake-compose', 'docker-compose.yml')
  const tempDbName = 'restore_check_test0001'
  let file: string

  beforeEach(async () => {
    file = path.join(dir, 'db-20260101T000000Z.dump.enc')
    await encryptBufferToFile(FAKE_DUMP, file, KEY)
  })

  function replies(overrides: Partial<Record<string, FakeReply>> = {}) {
    return (args: string[]): FakeReply => {
      if (args[0] === 'context') return LOCAL_CONTEXT
      const tool = args[6]
      return (
        overrides[tool ?? ''] ??
        (tool === 'psql'
          ? { stdout: 'public\taccounts\t3\npublic\ttransactions\t42\n' }
          : {})
      )
    }
  }

  function run(spawner: Spawner, key = KEY) {
    return checkDbBackup({
      file,
      key,
      spawner,
      baseEnv: {
        PATH: '/bin',
        DATABASE_URL: FAKE_DB_URL,
        BACKUP_ENCRYPTION_KEY: KEY_B64,
      },
      log,
      composeFile,
      tempDbName,
    })
  }

  it('restores into a temporary test-db database, counts rows, and drops it', async () => {
    const { spawner, calls } = fakeSpawner(replies())
    const result = await run(spawner)

    expect(result).toEqual({
      ok: true,
      tables: [
        { table: 'public.accounts', rows: 3 },
        { table: 'public.transactions', rows: 42 },
      ],
    })
    const exec = ['compose', '-f', composeFile, 'exec', '-T', 'test-db']
    expect(calls.map((c) => c.args.slice(0, 7))).toEqual([
      ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
      [...exec, 'createdb'],
      [...exec, 'pg_restore'],
      [...exec, 'psql'],
      [...exec, 'dropdb'],
    ])
    expect(calls[1]?.args).toContain(tempDbName)
    expect(calls[4]?.args).toEqual([
      ...exec,
      'dropdb',
      '-U',
      'pfd_test',
      '--if-exists',
      '--force',
      tempDbName,
    ])
    // pg_restore received the decrypted dump on stdin.
    expect(calls[2]?.stdinData).toEqual(FAKE_DUMP)
    // No secrets reach docker, and none are printed.
    for (const call of calls) {
      expect(call.env.DATABASE_URL).toBeUndefined()
      expect(call.env.BACKUP_ENCRYPTION_KEY).toBeUndefined()
      expect(call.args.join(' ')).not.toContain(FAKE_PASSWORD)
    }
    expect(output).toContain('  public.accounts: 3')
    expectNoSecrets(output)
  })

  it('never touches the database with a wrong key', async () => {
    const { spawner, calls } = fakeSpawner(replies())
    await expect(run(spawner, Buffer.alloc(32, 8))).rejects.toThrow(
      /authentication failed/,
    )
    expect(calls.map((c) => c.args[0])).toEqual(['context'])
  })

  it('never touches the database with a truncated file', async () => {
    const bytes = await readFile(file)
    await writeFile(file, bytes.subarray(0, bytes.length - 5))
    const { spawner, calls } = fakeSpawner(replies())
    await expect(run(spawner)).rejects.toThrow()
    expect(calls.map((c) => c.args[0])).toEqual(['context'])
  })

  it('drops the temporary database even when pg_restore fails, and hides its stderr', async () => {
    const { spawner, calls } = fakeSpawner(
      replies({
        pg_restore: {
          code: 1,
          stderr:
            'ERROR: duplicate key (description)=(ACME LANDLORD)\nWARNING: errors ignored on restore: 2\n',
        },
      }),
    )
    const result = await run(spawner)
    expect(result.ok).toBe(false)
    expect(output).toContain(
      'pg_restore finished with 2 errors (details hidden)',
    )
    expect(calls.at(-1)?.args).toContain('dropdb')
    expectNoSecrets(output)
  })

  it('explains a pg_restore that is older than the dump', async () => {
    const { spawner, calls } = fakeSpawner(
      replies({
        pg_restore: {
          code: 1,
          stderr:
            'pg_restore: error: unsupported version (1.99) in file header',
        },
      }),
    )
    await expect(run(spawner)).rejects.toThrow(/same Postgres major version/)
    expect(calls.at(-1)?.args).toContain('dropdb')
  })

  it('stops if the temporary database cannot be created', async () => {
    const { spawner, calls } = fakeSpawner(replies({ createdb: { code: 1 } }))
    await expect(run(spawner)).rejects.toThrow(/createdb in test-db failed/)
    expect(calls.map((c) => c.args[6])).not.toContain('pg_restore')
  })

  it('parses row counts strictly', () => {
    expect(parseCounts('public\ta\t1\r\n\n')).toEqual([
      { table: 'public.a', rows: 1 },
    ])
    expect(() => parseCounts('garbage')).toThrow()
  })

  it('works with a real stream as pg_restore stdin', async () => {
    // Guards against a fake that hides backpressure problems.
    const sink = new PassThrough()
    const received: Buffer[] = []
    sink.on('data', (c: Buffer) => received.push(c))
    let resolveExit!: (code: number) => void
    const exit = new Promise<number>((r) => (resolveExit = r))
    sink.on('finish', () => resolveExit(0))
    const { spawner: base } = fakeSpawner(replies())
    const spawner: Spawner = (command, args, options) =>
      args[6] === 'pg_restore'
        ? {
            stdout: Readable.from([]),
            stdin: sink,
            exit,
            stderr: () => '',
            kill: () => {},
          }
        : base(command, args, options)
    await run(spawner)
    expect(Buffer.concat(received)).toEqual(FAKE_DUMP)
  })
})
