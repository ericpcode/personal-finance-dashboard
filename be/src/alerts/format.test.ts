import { describe, expect, it } from 'vitest'
import { ALERT_IDS, ALERTS, FIELD_LABELS, SEVERITIES } from './catalog.js'
import { alertFields, buildAlert, SEVERITY_COLOR } from './format.js'

const USER = '123456789012345678'

describe('buildAlert: formatting per severity', () => {
  it.each(SEVERITIES)(
    '%s has its prefix, color, and fixed text',
    (severity) => {
      const id = ALERT_IDS.find((i) => ALERTS[i].severity === severity)!
      const built = buildAlert(id)
      const embed = built.payload.embeds[0]!
      expect(embed.title).toBe(`[${severity}] ${ALERTS[id].title}`)
      expect(embed.description).toBe(ALERTS[id].hint)
      expect(embed.color).toBe(SEVERITY_COLOR[severity])
      expect(embed.footer).toEqual({ text: id })
      expect(built.line).toMatch(new RegExp(`^\\[${severity}\\] ${id}: `))
    },
  )

  it('uses a different color for every severity', () => {
    expect(new Set(Object.values(SEVERITY_COLOR)).size).toBe(4)
  })

  it('shows allowed counts with fixed labels', () => {
    const built = buildAlert('sync_partial_failure', {
      failing: 1,
      total: 4,
      retries: 2,
    })
    expect(built.payload.embeds[0]?.fields).toEqual([
      { name: 'Institutions failing', value: '1', inline: true },
      { name: 'Institutions total', value: '4', inline: true },
      { name: 'Retries', value: '2', inline: true },
    ])
    expect(built.line).toBe(
      '[P2] sync_partial_failure: Sync finished with failures (Institutions failing: 1, Institutions total: 4, Retries: 2)',
    )
  })

  it('leaves out the fields block when there are no values', () => {
    expect(
      buildAlert('database_unreachable').payload.embeds[0],
    ).not.toHaveProperty('fields')
  })

  it('shows the closed backup-kind word', () => {
    const built = buildAlert('backup_stale', {
      backupKind: 'database and tokens',
      ageDays: 15,
    })
    expect(
      alertFields('backup_stale', { backupKind: 'tokens', ageDays: 3 }),
    ).toEqual([
      { name: FIELD_LABELS.backupKind, value: 'tokens', inline: true },
      { name: FIELD_LABELS.ageDays, value: '3', inline: true },
    ])
    expect(built.line).toContain(
      'Backup: database and tokens, Days since newest: 15',
    )
  })

  it('marks a test message, and only then', () => {
    const test = buildAlert('backup_db_failed', {}, { test: true })
    expect(test.payload.embeds[0]?.description).toContain(
      'This is a test message.',
    )
    expect(test.payload.embeds[0]?.footer?.text).toBe('backup_db_failed (test)')
    expect(
      buildAlert('backup_db_failed').payload.embeds[0]?.description,
    ).not.toContain('test')
  })
})

describe('buildAlert: only checked values get in', () => {
  it('drops values that are not whole non-negative numbers', () => {
    const bad = [-1, 1.5, NaN, Infinity, 2 ** 40, '3', null, undefined, {}, [1]]
    for (const value of bad) {
      const fields = alertFields('sync_partial_failure', {
        failing: value as never,
      })
      expect(fields).toEqual([])
    }
    expect(alertFields('sync_partial_failure', { failing: 0 })).toHaveLength(1)
  })

  it('drops a backup kind that is not in the closed list', () => {
    for (const value of ['SECRET', 'database; DROP', 5, '', 'Database']) {
      expect(
        alertFields('backup_stale', { backupKind: value as never }),
      ).toEqual([])
    }
  })

  it('drops fields the alert does not list, and keys that are not fields', () => {
    const fields = alertFields('database_unreachable', {
      failing: 3,
      SECRET_KEY: 'SECRET_VALUE',
    } as never)
    expect(fields).toEqual([])
    const some = alertFields('classify_errors', {
      invalidRules: 2,
      failing: 9,
      institution: 'Acme Fake Bank',
    } as never)
    expect(some).toEqual([
      { name: 'Invalid rules skipped', value: '2', inline: true },
    ])
  })
})

describe('mentions', () => {
  it('only P1 mentions anyone, and only the configured user', () => {
    for (const id of ALERT_IDS) {
      const built = buildAlert(id, {}, { mention: USER })
      if (ALERTS[id].severity === 'P1') {
        expect(built.payload.content).toBe(`<@${USER}>`)
        expect(built.payload.allowed_mentions).toEqual({ users: [USER] })
      } else {
        expect(built.payload).not.toHaveProperty('content')
        expect(built.payload.allowed_mentions).toEqual({ parse: [] })
        expect(JSON.stringify(built.payload)).not.toContain(USER)
      }
    }
  })

  it('P1 without a mention setting mentions nobody', () => {
    const built = buildAlert('backup_stale')
    expect(built.payload).not.toHaveProperty('content')
    expect(built.payload.allowed_mentions).toEqual({ parse: [] })
  })

  it('never builds a mention from something that is not a user id', () => {
    for (const mention of [
      '@everyone',
      '@here',
      '<@&1234567890123456789>',
      '123',
      '123456789012345678 @everyone',
      '12345678901234567a',
      '',
    ]) {
      const built = buildAlert('database_unreachable', {}, { mention })
      expect(built.payload).not.toHaveProperty('content')
      expect(built.payload.allowed_mentions).toEqual({ parse: [] })
    }
  })

  it('the embed text itself can never ping', () => {
    for (const id of ALERT_IDS) {
      const text = JSON.stringify(buildAlert(id).payload.embeds)
      expect(text).not.toMatch(/@everyone|@here|<@/)
    }
  })
})
