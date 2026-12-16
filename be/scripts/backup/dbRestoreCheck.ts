/**
 * restore:check for a database backup: prove that a backup decrypts and
 * restores, without touching any real database.
 *
 * 1. Refuse unless Docker is local (DOCKER_HOST and the docker context).
 * 2. Decrypt the whole file once and discard the output, so a wrong key or a
 *    tampered or truncated file fails before anything reaches Postgres.
 * 3. Create a temporary database in the local docker-compose test-db
 *    service, stream the decrypted dump into pg_restore there
 *    (`docker compose exec -T test-db pg_restore ...`), and count rows per
 *    table.
 * 4. Drop the temporary database, whatever happened.
 *
 * DATABASE_URL is never read or passed anywhere by this module.
 *
 * OUTPUT RULE: table names and row counts only. pg_restore's stderr is never
 * printed: its errors can quote rows from the dump.
 */
import { randomBytes } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import {
  BackupCryptoError,
  createDecryptFileStream,
  verifyEncryptedFile,
} from '../../src/security/fileCrypto.js'
import { SafeError } from '../plaidTokenLoader.js'
import {
  assertLocalDocker,
  describeExit,
  dockerEnv,
  runForOutput,
  type Spawner,
} from './docker.js'
import { COMPOSE_FILE } from './paths.js'

/** Fake, local-only credentials from docker-compose.yml. */
const TEST_DB_USER = 'pfd_test'
const SERVICE = 'test-db'

/** Exact row counts for every user table, in one query. */
export const COUNT_ROWS_SQL = `select table_schema, table_name,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_type = 'BASE TABLE'
  and table_schema not in ('pg_catalog', 'information_schema')
order by 1, 2`

export interface TableCount {
  table: string
  rows: number
}

export interface DbRestoreCheckOptions {
  file: string
  key: Buffer
  spawner: Spawner
  baseEnv: NodeJS.ProcessEnv
  log: (line: string) => void
  composeFile?: string
  /** For tests; defaults to a random name. */
  tempDbName?: string
}

export interface DbRestoreCheckResult {
  ok: boolean
  tables: TableCount[]
}

export function composeExecArgs(composeFile: string): string[] {
  return ['compose', '-f', composeFile, 'exec', '-T', SERVICE]
}

export function parseCounts(output: string): TableCount[] {
  return output
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [schema, table, rows] = line.split('\t')
      if (!schema || !table || !rows || !/^\d+$/.test(rows)) {
        throw new SafeError('Could not read the row counts')
      }
      return { table: `${schema}.${table}`, rows: Number(rows) }
    })
}

export async function checkDbBackup(
  options: DbRestoreCheckOptions,
): Promise<DbRestoreCheckResult> {
  const { file, key, spawner, log } = options
  const exec = composeExecArgs(options.composeFile ?? COMPOSE_FILE)
  const env = dockerEnv(options.baseEnv)
  const dbName =
    options.tempDbName ?? `restore_check_${randomBytes(6).toString('hex')}`
  if (!/^restore_check_[a-z0-9_]+$/.test(dbName)) {
    throw new SafeError('Invalid temporary database name')
  }

  await assertLocalDocker(spawner, options.baseEnv)

  const bytes = await verifyEncryptedFile(file, key)
  log(`Decrypted and authenticated (${bytes} bytes of dump)`)

  const created = await runForOutput(
    spawner,
    'docker',
    [...exec, 'createdb', '-U', TEST_DB_USER, dbName],
    env,
  )
  if (created.code !== 0) {
    throw new SafeError(
      `${describeExit('createdb in test-db', created.code)}. Is it running? docker compose up -d test-db`,
    )
  }
  log(`Created temporary database ${dbName} in the local test-db container`)

  try {
    let ok = true
    const restore = spawner(
      'docker',
      [
        ...exec,
        'pg_restore',
        '-U',
        TEST_DB_USER,
        '-d',
        dbName,
        '--no-owner',
        '--no-privileges',
      ],
      { env, stdin: 'pipe' },
    )
    if (!restore.stdin) throw new SafeError('pg_restore has no stdin')
    let streamError: unknown = null
    try {
      await pipeline(createDecryptFileStream(file, key), restore.stdin)
    } catch (error) {
      streamError = error
      restore.kill()
    }
    const code = await restore.exit
    if (streamError instanceof BackupCryptoError) throw streamError

    if (code !== 0) {
      const stderr = restore.stderr()
      if (/unsupported version/i.test(stderr)) {
        throw new SafeError(
          'pg_restore in test-db is older than the pg_dump that made the backup. ' +
            'Use the same Postgres major version for PG_DOCKER_IMAGE and the test-db image',
        )
      }
      const ignored = /errors ignored on restore: (\d+)/i.exec(stderr)?.[1]
      log(
        ignored
          ? `pg_restore finished with ${ignored} errors (details hidden)`
          : describeExit('pg_restore', code),
      )
      ok = false
    } else if (streamError) {
      throw new SafeError('Could not stream the backup into pg_restore')
    }

    const counted = await runForOutput(
      spawner,
      'docker',
      [
        ...exec,
        'psql',
        '-U',
        TEST_DB_USER,
        '-d',
        dbName,
        '-X',
        '-A',
        '-t',
        '-F',
        '\t',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        COUNT_ROWS_SQL,
      ],
      env,
    )
    if (counted.code !== 0) {
      throw new SafeError(describeExit('Counting rows', counted.code))
    }
    const tables = parseCounts(counted.stdout)
    for (const { table, rows } of tables) log(`  ${table}: ${rows}`)
    log(
      ok
        ? `Restore check passed: ${tables.length} tables restored`
        : `Restore check finished with errors: ${tables.length} tables restored`,
    )
    if (tables.length === 0) ok = false
    return { ok, tables }
  } finally {
    const dropped = await runForOutput(
      spawner,
      'docker',
      [...exec, 'dropdb', '-U', TEST_DB_USER, '--if-exists', '--force', dbName],
      env,
    )
    log(
      dropped.code === 0
        ? `Dropped temporary database ${dbName}`
        : `Warning: could not drop temporary database ${dbName} (${describeExit('dropdb', dropped.code)})`,
    )
  }
}
