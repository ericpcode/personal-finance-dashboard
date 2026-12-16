import { describe, expect, it } from 'vitest'
import { createAlerter } from './alerter.js'
import {
  runStaleCheck,
  type StaleCheckDb,
  type StaleCheckOptions,
} from './checkStale.js'
import { readAlertConfig } from './config.js'
import { DAY_MS, HOUR_MS } from './stale.js'

const WEBHOOK = 'https://discord.com/api/webhooks/111/fake-SECRET_TOKEN'
// Wednesday: the weekly checks do not run.
const WEDNESDAY = new Date('2026-12-16T15:00:00Z')
// Monday: they do.
const MONDAY = new Date('2026-12-14T15:00:00Z')

function stamp(now: Date, msAgo: number): string {
  return new Date(now.getTime() - msAgo)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+/, '')
}
const backupNames = (now: Date, dbAgo: number, tokensAgo: number) => ({
  db: [`db-${stamp(now, dbAgo)}.dump.enc`],
  tokens: [`tokens-${stamp(now, tokensAgo)}.tokens.enc`],
})

const okDb = (over: Partial<StaleCheckDb> = {}): StaleCheckDb => ({
  readSyncRun: async () => ({
    createdAt: new Date('2026-01-01T00:00:00Z'),
    lastSuccessAt: new Date(WEDNESDAY.getTime() - 2 * HOUR_MS),
  }),
  databaseSizeBytes: async () => 10n * 1024n * 1024n,
  plaidItemCount: async () => 2,
  ...over,
})

function setup(o: {
  now?: Date
  names?: { db: string[]; tokens: string[] }
  db?: StaleCheckDb | null
  limits?: StaleCheckOptions['limits']
  listBackups?: StaleCheckOptions['listBackups']
  expectedKinds?: StaleCheckOptions['expectedKinds']
  env?: Record<string, string>
}) {
  const now = o.now ?? WEDNESDAY
  const sent: string[] = []
  const logs: string[] = []
  const alerter = createAlerter({
    config: readAlertConfig({ DISCORD_WEBHOOK_URL: WEBHOOK, ...o.env }),
    log: (l) => logs.push(l),
    send: {
      fetch: async (_url, init) => {
        sent.push(String(init?.body))
        return new Response(null, { status: 204 })
      },
    },
  })
  const names = o.names ?? backupNames(now, DAY_MS, DAY_MS)
  const run = () =>
    runStaleCheck({
      now,
      timeZone: 'America/New_York',
      listBackups: o.listBackups ?? (async (kind) => names[kind]),
      db: o.db === null ? undefined : (o.db ?? okDb()),
      limits: o.limits ?? {},
      expectedKinds: o.expectedKinds,
      alerter,
      log: (l) => logs.push(l),
    })
  return { run, sent, logs }
}

const ids = (sent: string[]) =>
  sent.map(
    (body) =>
      (JSON.parse(body) as { embeds: { footer: { text: string } }[] })
        .embeds[0]!.footer.text,
  )

describe('a healthy system', () => {
  it('raises nothing and says what it saw', async () => {
    const t = setup({})
    const result = await t.run()
    expect(result).toEqual({ raised: [], skippedDatabase: false })
    expect(t.sent).toHaveLength(0)
    expect(t.logs).toContain(
      'Check: newest backup: database 1 days, tokens 1 days',
    )
    expect(t.logs).toContain('Check: sync is recent')
  })
})

describe('backup_stale', () => {
  it('fires over 14 days, as P1, with the kind and age', async () => {
    const t = setup({ names: backupNames(WEDNESDAY, 15 * DAY_MS, DAY_MS) })
    expect((await t.run()).raised).toEqual(['backup_stale'])
    expect(ids(t.sent)).toEqual(['backup_stale'])
    const body = t.sent[0]!
    expect(body).toContain('[P1] Backups are out of date')
    expect(body).toContain('"value":"database"')
    expect(body).toContain('"value":"15"')
  })

  it('does not fire just under 14 days', async () => {
    const t = setup({
      names: backupNames(WEDNESDAY, 14 * DAY_MS - 60_000, 14 * DAY_MS - 60_000),
    })
    expect((await t.run()).raised).toEqual([])
  })

  it('a missing folder (no names) is stale, with no age', async () => {
    const t = setup({ names: { db: [], tokens: [] } })
    expect((await t.run()).raised).toEqual(['backup_stale'])
    expect(t.sent[0]).toContain('database and tokens')
    expect(t.sent[0]).not.toContain('Days since newest')
    expect(t.logs).toContain('Check: newest backup: database none, tokens none')
  })

  it('a folder that cannot be read counts as no backups, not a crash', async () => {
    const t = setup({
      listBackups: async () => {
        throw new Error('EACCES: permission denied, scandir /home/SECRET_USER')
      },
    })
    expect((await t.run()).raised).toEqual(['backup_stale'])
    expect(t.logs.join('\n')).not.toContain('SECRET_USER')
  })

  it('still runs when there is no database configured', async () => {
    const t = setup({ db: null, names: { db: [], tokens: [] } })
    expect(await t.run()).toEqual({
      raised: ['backup_stale'],
      skippedDatabase: true,
    })
    expect(t.logs).toContain(
      'Check: no database configured; sync and limit checks skipped',
    )
  })
})

describe('sync_stale', () => {
  it('fires over 36 hours without a success, as P2', async () => {
    const t = setup({
      db: okDb({
        readSyncRun: async () => ({
          createdAt: new Date('2026-01-01T00:00:00Z'),
          lastSuccessAt: new Date(WEDNESDAY.getTime() - 37 * HOUR_MS),
        }),
      }),
    })
    expect((await t.run()).raised).toEqual(['sync_stale'])
    expect(t.sent[0]).toContain('[P2] No successful sync recently')
  })

  it('does not fire just under 36 hours', async () => {
    const t = setup({
      db: okDb({
        readSyncRun: async () => ({
          createdAt: new Date('2026-01-01T00:00:00Z'),
          lastSuccessAt: new Date(WEDNESDAY.getTime() - 35 * HOUR_MS),
        }),
      }),
    })
    expect((await t.run()).raised).toEqual([])
  })

  it('with no job_runs row at all, does nothing', async () => {
    const t = setup({ db: okDb({ readSyncRun: async () => null }) })
    expect((await t.run()).raised).toEqual([])
    expect(t.logs).toContain(
      'Check: no sync run recorded yet; sync_stale skipped',
    )
  })

  it('a row that never succeeded fires once its first attempt is over 36 hours old', async () => {
    const t = setup({
      db: okDb({
        readSyncRun: async () => ({
          createdAt: new Date(WEDNESDAY.getTime() - 40 * HOUR_MS),
          lastSuccessAt: null,
        }),
      }),
    })
    expect((await t.run()).raised).toEqual(['sync_stale'])
  })

  it('a missing job_runs table is reported without an alert, and the rest still runs', async () => {
    const t = setup({
      db: okDb({
        readSyncRun: async () => {
          throw Object.assign(new Error('relation "job_runs" does not exist'), {
            code: '42P01',
          })
        },
      }),
    })
    expect((await t.run()).raised).toEqual([])
    expect(t.logs).toContain(
      'Check: sync status unavailable (table missing: run db:migrate)',
    )
    expect(t.logs.join('\n')).not.toContain('relation')
  })
})

describe('database_unreachable', () => {
  const down = () =>
    okDb({
      readSyncRun: async () => {
        throw Object.assign(
          new Error('connect ECONNREFUSED SECRET_HOST:5432'),
          {
            code: 'ECONNREFUSED',
          },
        )
      },
    })

  it('fires once, as P1, and skips the remaining database checks', async () => {
    let sizeCalls = 0
    const t = setup({
      now: MONDAY,
      names: backupNames(MONDAY, DAY_MS, DAY_MS),
      db: {
        ...down(),
        databaseSizeBytes: async () => {
          sizeCalls++
          return 1n
        },
      },
      limits: { storageMb: 100, plaidItems: 10 },
    })
    expect((await t.run()).raised).toEqual(['database_unreachable'])
    expect(ids(t.sent)).toEqual(['database_unreachable'])
    expect(sizeCalls).toBe(0)
    expect(t.logs.join('\n')).not.toContain('SECRET_HOST')
  })
})

describe('weekly limit checks', () => {
  const MB = 1024n * 1024n

  it('run only on Mondays', async () => {
    const t = setup({
      db: okDb({ databaseSizeBytes: async () => 99n * MB }),
      limits: { storageMb: 100 },
    })
    expect((await t.run()).raised).toEqual([])
    expect(t.logs).toContain(
      'Check: storage and Plaid item limits are checked on Mondays',
    )
  })

  it('storage fires at 80% (P3) and not at 79%', async () => {
    const at80 = setup({
      now: MONDAY,
      db: okDb({ databaseSizeBytes: async () => 80n * MB }),
      limits: { storageMb: 100 },
    })
    expect((await at80.run()).raised).toEqual(['storage_nearing_limit'])
    expect(at80.sent[0]).toContain('[P3] Database storage is nearing its limit')
    expect(at80.sent[0]).toContain('"value":"80"')

    const at79 = setup({
      now: MONDAY,
      db: okDb({ databaseSizeBytes: async () => 79n * MB }),
      limits: { storageMb: 100 },
    })
    expect((await at79.run()).raised).toEqual([])
  })

  it('Plaid items fire at 80% and show the count', async () => {
    const t = setup({
      now: MONDAY,
      db: okDb({ plaidItemCount: async () => 8 }),
      limits: { plaidItems: 10 },
    })
    expect((await t.run()).raised).toEqual(['plaid_item_limit_near'])
    expect(t.sent[0]).toContain('"name":"Plaid items","value":"8"')
    const under = setup({
      now: MONDAY,
      db: okDb({ plaidItemCount: async () => 7 }),
      limits: { plaidItems: 10 },
    })
    expect((await under.run()).raised).toEqual([])
  })

  it('are skipped, with a note, when the limit is not set', async () => {
    const t = setup({
      now: MONDAY,
      db: okDb({ databaseSizeBytes: async () => 10_000n * MB }),
    })
    expect((await t.run()).raised).toEqual([])
    expect(t.logs).toContain(
      'Check: STORAGE_LIMIT_MB not set; storage check skipped',
    )
    expect(t.logs).toContain(
      'Check: PLAID_ITEM_LIMIT not set; item limit check skipped',
    )
  })

  it('a failing query is reported with a fixed note, not its error', async () => {
    const t = setup({
      now: MONDAY,
      db: okDb({
        databaseSizeBytes: async () => {
          throw new Error('permission denied for SECRET_FUNCTION')
        },
      }),
      limits: { storageMb: 100 },
    })
    expect((await t.run()).raised).toEqual([])
    expect(t.logs).toContain('Check: database size unavailable (query failed)')
    expect(t.logs.join('\n')).not.toContain('SECRET')
  })
})

describe('de-duplication and leaks', () => {
  it('raises each alert at most once', async () => {
    const t = setup({ names: { db: [], tokens: [] } })
    await t.run()
    await t.run()
    expect(ids(t.sent)).toEqual(['backup_stale'])
  })

  it('backup file names (even ones with secrets) and the webhook never reach a log or payload', async () => {
    const secretNames = {
      db: [
        'db-SECRET_NAME-20261215T030000Z.dump.enc',
        'SECRET_CUSTOMER_FILE.dump.enc',
        `db-${stamp(WEDNESDAY, 20 * DAY_MS)}.dump.enc`,
      ],
      tokens: ['tokens-SECRET_NAME.tokens.enc'],
    }
    const t = setup({ names: secretNames })
    expect((await t.run()).raised).toEqual(['backup_stale'])
    const everything = [...t.logs, ...t.sent].join('\n')
    expect(everything).not.toContain('SECRET')
    expect(everything).not.toContain('.dump.enc')
    expect(everything).not.toContain('.tokens.enc')
    expect(everything).not.toContain('discord.com')
    expect(everything).not.toContain('/home')
  })
})

describe('expected backup kinds (the jobs container has no token files)', () => {
  const dbOnly = { db: true, tokens: false }

  it('db only: no token backups at all is healthy, and the line says so', async () => {
    const t = setup({
      names: { db: backupNames(WEDNESDAY, DAY_MS, DAY_MS).db, tokens: [] },
      expectedKinds: dbOnly,
    })
    expect(await t.run()).toEqual({ raised: [], skippedDatabase: false })
    expect(t.sent).toEqual([])
    expect(t.logs).toContain(
      'Check: newest backup: database 1 days, tokens not checked',
    )
  })

  it('db only: the token files are never even listed', async () => {
    const asked: string[] = []
    const t = setup({
      expectedKinds: dbOnly,
      listBackups: async (kind) => {
        asked.push(kind)
        return backupNames(WEDNESDAY, DAY_MS, DAY_MS)[kind]
      },
    })
    await t.run()
    expect(asked).toEqual(['db'])
  })

  it('db only: a stale or missing database backup still alerts, naming only the database', async () => {
    const t = setup({
      names: { db: [], tokens: backupNames(WEDNESDAY, DAY_MS, DAY_MS).tokens },
      expectedKinds: dbOnly,
    })
    expect((await t.run()).raised).toEqual(['backup_stale'])
    const body = t.sent[0]!
    expect(body).toContain('"value":"database"')
    expect(body).not.toContain('database and tokens')
  })

  it('tokens only: the database backup is not judged', async () => {
    const t = setup({
      names: { db: [], tokens: backupNames(WEDNESDAY, DAY_MS, DAY_MS).tokens },
      expectedKinds: { db: false, tokens: true },
    })
    expect((await t.run()).raised).toEqual([])
    expect(t.logs).toContain(
      'Check: newest backup: database not checked, tokens 1 days',
    )
  })

  it('not given: both kinds are expected, as before', async () => {
    const t = setup({ names: { db: [], tokens: [] } })
    expect((await t.run()).raised).toEqual(['backup_stale'])
    expect(t.sent[0]).toContain('database and tokens')
  })
})
