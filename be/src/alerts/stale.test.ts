import { describe, expect, it } from 'vitest'
import {
  ALL_KINDS_EXPECTED,
  ageMs,
  atLimitWarning,
  BACKUP_STALE_DAYS,
  checkBackups,
  checkOffsite,
  checkSyncStaleness,
  DAY_MS,
  HOUR_MS,
  isMonday,
  newestBackupTime,
  parseBackupTime,
  parseExpectedKinds,
  parsePositiveInt,
  percentUsed,
  SYNC_STALE_HOURS,
  wholeDays,
} from './stale.js'

const NOW = new Date('2026-12-16T12:00:00Z')

/** A file name for a backup made this long before NOW. */
function name(kind: 'db' | 'tokens', msAgo: number): string {
  const t = new Date(NOW.getTime() - msAgo)
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  const stamp = `${p(t.getUTCFullYear(), 4)}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}T${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}Z`
  return kind === 'db' ? `db-${stamp}.dump.enc` : `tokens-${stamp}.tokens.enc`
}
const FRESH = { db: [name('db', DAY_MS)], tokens: [name('tokens', DAY_MS)] }

describe('parseBackupTime', () => {
  it('reads the UTC time from the file name', () => {
    expect(parseBackupTime('db-20261215T030000Z.dump.enc', 'db')).toEqual(
      new Date('2026-12-15T03:00:00Z'),
    )
    expect(
      parseBackupTime('tokens-20261201T235959Z.tokens.enc', 'tokens'),
    ).toEqual(new Date('2026-12-01T23:59:59Z'))
  })

  it.each([
    'db-20261215T030000Z.dump', // missing .enc
    'db-20261215T030000.dump.enc', // missing Z
    'db-2026121T030000Z.dump.enc',
    'db-20261345T030000Z.dump.enc', // month 13
    'db-20261232T030000Z.dump.enc', // day 32
    'db-20260230T030000Z.dump.enc', // Feb 30
    'db-20261215T250000Z.dump.enc', // hour 25
    'db-20261215T036100Z.dump.enc', // minute 61
    'tokens-20261215T030000Z.tokens.enc', // wrong kind for db
    'xdb-20261215T030000Z.dump.enc',
    'db-20261215T030000Z.dump.enc.partial',
    'notes.txt',
    '',
  ])('rejects %j as a db backup name', (bad) => {
    expect(parseBackupTime(bad, 'db')).toBeNull()
  })

  it('a name of the other kind does not count', () => {
    expect(parseBackupTime('db-20261215T030000Z.dump.enc', 'tokens')).toBeNull()
  })
})

describe('newestBackupTime', () => {
  it('is the latest valid name, ignoring junk and order', () => {
    expect(
      newestBackupTime(
        [
          'db-20261201T000000Z.dump.enc',
          'junk.txt',
          'db-20261210T000000Z.dump.enc',
          'db-20261205T000000Z.dump.enc',
          'db-99999999T000000Z.dump.enc',
        ],
        'db',
      ),
    ).toEqual(new Date('2026-12-10T00:00:00Z'))
  })

  it('is null for no names', () => {
    expect(newestBackupTime([], 'db')).toBeNull()
    expect(newestBackupTime(['x', 'y'], 'db')).toBeNull()
  })
})

describe('checkBackups: the 14-day threshold', () => {
  const limit = BACKUP_STALE_DAYS * DAY_MS

  it('fresh backups are fine', () => {
    expect(checkBackups(FRESH, NOW)).toEqual({
      ageDays: { database: 1, tokens: 1 },
      staleKind: null,
      staleAgeDays: null,
    })
  })

  it('just under 14 days is not stale', () => {
    const names = {
      db: [name('db', limit - 1000)],
      tokens: [name('tokens', limit - 1000)],
    }
    expect(checkBackups(names, NOW).staleKind).toBeNull()
  })

  it('exactly 14 days is not stale (it must be more than)', () => {
    const names = { db: [name('db', limit)], tokens: [name('tokens', limit)] }
    expect(checkBackups(names, NOW).staleKind).toBeNull()
  })

  it('just over 14 days is stale', () => {
    const names = {
      db: [name('db', limit + 1000)],
      tokens: [name('tokens', limit + 1000)],
    }
    const result = checkBackups(names, NOW)
    expect(result.staleKind).toBe('database and tokens')
    expect(result.staleAgeDays).toBe(14)
  })

  it('names which kind is stale', () => {
    const dbOld = { db: [name('db', limit + DAY_MS)], tokens: FRESH.tokens }
    expect(checkBackups(dbOld, NOW)).toMatchObject({
      staleKind: 'database',
      staleAgeDays: 15,
    })
    const tokensOld = {
      db: FRESH.db,
      tokens: [name('tokens', limit + 3 * DAY_MS)],
    }
    expect(checkBackups(tokensOld, NOW)).toMatchObject({
      staleKind: 'tokens',
      staleAgeDays: 17,
    })
  })

  it('uses the newest backup, not the oldest', () => {
    const names = {
      db: [name('db', 40 * DAY_MS), name('db', 2 * DAY_MS)],
      tokens: [name('tokens', 30 * DAY_MS), name('tokens', DAY_MS)],
    }
    expect(checkBackups(names, NOW).staleKind).toBeNull()
  })

  it('no backups at all is stale, with no age', () => {
    expect(checkBackups({ db: [], tokens: [] }, NOW)).toEqual({
      ageDays: { database: null, tokens: null },
      staleKind: 'database and tokens',
      staleAgeDays: null,
    })
  })

  it('one kind missing is stale for that kind only', () => {
    expect(checkBackups({ db: FRESH.db, tokens: [] }, NOW)).toMatchObject({
      staleKind: 'tokens',
      staleAgeDays: null,
    })
    expect(checkBackups({ db: [], tokens: FRESH.tokens }, NOW)).toMatchObject({
      staleKind: 'database',
    })
  })

  it('files that are not backups do not count as backups', () => {
    const names = { db: ['notes.txt', 'db-bad.dump.enc'], tokens: ['x'] }
    expect(checkBackups(names, NOW).staleKind).toBe('database and tokens')
  })

  it('a timestamp in the future counts as age 0', () => {
    const future = new Date(NOW.getTime() + 3 * DAY_MS)
    expect(ageMs(future, NOW)).toBe(0)
    const stamp = future.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
    const result = checkBackups(
      {
        db: [`db-${stamp}.dump.enc`],
        tokens: [`tokens-${stamp}.tokens.enc`],
      },
      NOW,
    )
    expect(result.staleKind).toBeNull()
    expect(result.ageDays).toEqual({ database: 0, tokens: 0 })
  })
})

describe('checkSyncStaleness: the 36-hour threshold', () => {
  const limit = SYNC_STALE_HOURS * HOUR_MS
  const ago = (ms: number) => new Date(NOW.getTime() - ms)

  it('no row at all: nothing to judge', () => {
    expect(checkSyncStaleness(null, NOW)).toBeNull()
  })

  it('just under 36 hours is fine', () => {
    const row = {
      createdAt: ago(90 * DAY_MS),
      lastSuccessAt: ago(limit - 1000),
    }
    expect(checkSyncStaleness(row, NOW)?.stale).toBe(false)
  })

  it('exactly 36 hours is fine (it must be more than)', () => {
    const row = { createdAt: ago(90 * DAY_MS), lastSuccessAt: ago(limit) }
    expect(checkSyncStaleness(row, NOW)?.stale).toBe(false)
  })

  it('just over 36 hours is stale', () => {
    const row = {
      createdAt: ago(90 * DAY_MS),
      lastSuccessAt: ago(limit + 1000),
    }
    expect(checkSyncStaleness(row, NOW)).toEqual({ stale: true, ageDays: 1 })
  })

  it('a row that never succeeded counts from its first attempt', () => {
    const young = { createdAt: ago(limit - 1000), lastSuccessAt: null }
    expect(checkSyncStaleness(young, NOW)?.stale).toBe(false)
    const old = { createdAt: ago(limit + 1000), lastSuccessAt: null }
    expect(checkSyncStaleness(old, NOW)).toEqual({ stale: true, ageDays: 1 })
  })

  it('reports whole days', () => {
    const row = {
      createdAt: ago(30 * DAY_MS),
      lastSuccessAt: ago(5 * DAY_MS + HOUR_MS),
    }
    expect(checkSyncStaleness(row, NOW)).toEqual({ stale: true, ageDays: 5 })
  })
})

describe('limits', () => {
  it('parsePositiveInt accepts whole numbers of 1 or more only', () => {
    expect(parsePositiveInt('512')).toBe(512)
    expect(parsePositiveInt(' 10 ')).toBe(10)
    for (const bad of [
      undefined,
      '',
      '0',
      '-5',
      '1.5',
      '10MB',
      'abc',
      '1e3',
      '1234567890',
      '+5',
    ]) {
      expect(parsePositiveInt(bad)).toBeUndefined()
    }
  })

  it('percentUsed rounds down and handles bad input', () => {
    expect(percentUsed(79n, 100n)).toBe(79)
    expect(percentUsed(80n, 100n)).toBe(80)
    expect(percentUsed(799n, 1000n)).toBe(79)
    expect(percentUsed(150n, 100n)).toBe(150)
    expect(percentUsed(0n, 100n)).toBe(0)
    expect(percentUsed(5n, 0n)).toBe(0)
    expect(percentUsed(-5n, 100n)).toBe(0)
  })

  it('warns at 80% or more, not at 79%', () => {
    expect(atLimitWarning(79)).toBe(false)
    expect(atLimitWarning(80)).toBe(true)
    expect(atLimitWarning(100)).toBe(true)
  })
})

describe('isMonday', () => {
  it('uses the given time zone, not UTC', () => {
    // 2026-12-14 is a Monday.
    expect(isMonday(new Date('2026-12-14T15:00:00Z'), 'America/New_York')).toBe(
      true,
    )
    // 03:00 UTC Monday is still Sunday evening in New York.
    expect(isMonday(new Date('2026-12-14T03:00:00Z'), 'America/New_York')).toBe(
      false,
    )
    expect(isMonday(new Date('2026-12-14T03:00:00Z'), 'UTC')).toBe(true)
    // Late Sunday UTC is already Monday in Tokyo.
    expect(isMonday(new Date('2026-12-13T16:00:00Z'), 'Asia/Tokyo')).toBe(true)
  })

  it('is false on every other day', () => {
    for (const day of [15, 16, 17, 18, 19, 20]) {
      expect(isMonday(new Date(`2026-12-${day}T15:00:00Z`), 'UTC')).toBe(false)
    }
    expect(isMonday(new Date('2026-12-13T15:00:00Z'), 'UTC')).toBe(false)
  })
})

describe('helpers', () => {
  it('wholeDays rounds down', () => {
    expect(wholeDays(DAY_MS - 1)).toBe(0)
    expect(wholeDays(DAY_MS)).toBe(1)
    expect(wholeDays(3.9 * DAY_MS)).toBe(3)
  })
})

describe('parseExpectedKinds (BACKUP_KINDS_EXPECTED)', () => {
  it('no value (or only spaces) expects both kinds, with nothing ignored', () => {
    for (const raw of [undefined, '', '   ']) {
      expect(parseExpectedKinds(raw)).toEqual({
        expected: ALL_KINDS_EXPECTED,
        ignored: false,
      })
    }
  })

  it('accepts db, tokens, or both, in any order, with spaces', () => {
    const cases: [string, { db: boolean; tokens: boolean }][] = [
      ['db', { db: true, tokens: false }],
      ['tokens', { db: false, tokens: true }],
      ['db,tokens', { db: true, tokens: true }],
      ['tokens,db', { db: true, tokens: true }],
      [' db , tokens ', { db: true, tokens: true }],
      ['db,db', { db: true, tokens: false }],
    ]
    for (const [raw, expected] of cases) {
      expect(parseExpectedKinds(raw), raw).toEqual({ expected, ignored: false })
    }
  })

  it('anything else is ignored and expects both, so a typo can only add checks', () => {
    for (const raw of [
      'database',
      'DB',
      'db;tokens',
      'db,',
      ',db',
      'db,,tokens',
      'none',
      'db tokens',
      '0',
      'false',
    ]) {
      expect(parseExpectedKinds(raw), raw).toEqual({
        expected: ALL_KINDS_EXPECTED,
        ignored: true,
      })
    }
  })
})

describe('checkBackups with expected kinds', () => {
  const old = BACKUP_STALE_DAYS * DAY_MS + DAY_MS
  const dbOnly = { db: true, tokens: false }
  const tokensOnly = { db: false, tokens: true }

  it('a kind that is not expected is never stale, even with no files', () => {
    expect(
      checkBackups({ db: FRESH.db, tokens: [] }, NOW, dbOnly),
    ).toMatchObject({ staleKind: null, staleAgeDays: null })
    expect(
      checkBackups({ db: [], tokens: FRESH.tokens }, NOW, tokensOnly),
    ).toMatchObject({ staleKind: null, staleAgeDays: null })
  })

  it('an expected kind is still checked: missing or old means stale', () => {
    expect(checkBackups({ db: [], tokens: [] }, NOW, dbOnly).staleKind).toBe(
      'database',
    )
    expect(
      checkBackups({ db: [name('db', old)], tokens: [] }, NOW, dbOnly),
    ).toMatchObject({ staleKind: 'database', staleAgeDays: 15 })
    expect(
      checkBackups({ db: [], tokens: [name('tokens', old)] }, NOW, tokensOnly),
    ).toMatchObject({ staleKind: 'tokens', staleAgeDays: 15 })
  })

  it('an old unexpected kind does not make the alert name it, or set the age', () => {
    const result = checkBackups(
      { db: [name('db', old)], tokens: [name('tokens', 3 * old)] },
      NOW,
      dbOnly,
    )
    expect(result.staleKind).toBe('database')
    expect(result.staleAgeDays).toBe(15)
  })

  it('defaults to both kinds', () => {
    expect(checkBackups({ db: [], tokens: [] }, NOW).staleKind).toBe(
      'database and tokens',
    )
    expect(
      checkBackups({ db: [], tokens: [] }, NOW, ALL_KINDS_EXPECTED),
    ).toEqual(checkBackups({ db: [], tokens: [] }, NOW))
  })
})

describe('checkOffsite: the 14-day threshold', () => {
  const NOW = new Date('2026-12-16T12:00:00Z')
  const BOTH = { db: true, tokens: true }
  const stampAgo = (days: number, extraSeconds = 0) =>
    new Date(NOW.getTime() - days * DAY_MS - extraSeconds * 1000)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+/, '')

  it('exactly 14 days is fine, one second over is stale', () => {
    const fine = checkOffsite(
      { db: stampAgo(14), tokens: stampAgo(1) },
      NOW,
      BOTH,
    )
    expect(fine.staleKind).toBeNull()
    const stale = checkOffsite(
      { db: stampAgo(14, 1), tokens: stampAgo(1) },
      NOW,
      BOTH,
    )
    expect(stale.staleKind).toBe('database')
    expect(stale.staleAgeDays).toBe(14)
  })

  it('none recorded is stale, with no age', () => {
    const r = checkOffsite({ db: null, tokens: null }, NOW, BOTH)
    expect(r.staleKind).toBe('database and tokens')
    expect(r.staleAgeDays).toBeNull()
    expect(r.ageDays).toEqual({ database: null, tokens: null })
  })

  it('names the stale kind, and the oldest age of the stale kinds', () => {
    const r = checkOffsite(
      { db: stampAgo(20), tokens: stampAgo(30) },
      NOW,
      BOTH,
    )
    expect(r.staleKind).toBe('database and tokens')
    expect(r.staleAgeDays).toBe(30)
    expect(
      checkOffsite({ db: stampAgo(1), tokens: stampAgo(20) }, NOW, BOTH)
        .staleKind,
    ).toBe('tokens')
  })

  it('a kind that is not expected is never stale, but its age is reported', () => {
    const r = checkOffsite({ db: stampAgo(1), tokens: stampAgo(40) }, NOW, {
      db: true,
      tokens: false,
    })
    expect(r.staleKind).toBeNull()
    expect(r.ageDays.tokens).toBe(40)
    expect(
      checkOffsite({ db: null, tokens: null }, NOW, {
        db: false,
        tokens: false,
      }).staleKind,
    ).toBeNull()
  })

  it('a stamp that is not a real date counts as none', () => {
    expect(
      checkOffsite({ db: '20261345T000000Z', tokens: stampAgo(1) }, NOW, BOTH)
        .staleKind,
    ).toBe('database')
    expect(
      checkOffsite({ db: 'garbage', tokens: stampAgo(1) }, NOW, BOTH).staleKind,
    ).toBe('database')
  })

  it('a stamp in the future counts as age 0', () => {
    const future = new Date(NOW.getTime() + DAY_MS)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+/, '')
    expect(
      checkOffsite({ db: future, tokens: future }, NOW, BOTH).ageDays,
    ).toEqual({
      database: 0,
      tokens: 0,
    })
  })
})
