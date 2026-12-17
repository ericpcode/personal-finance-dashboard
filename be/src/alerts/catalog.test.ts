import { describe, expect, it } from 'vitest'
import {
  ALERT_IDS,
  ALERTS,
  FIELD_LABELS,
  firstAlertOf,
  isAlertId,
  isSeverity,
  SEVERITIES,
  SEVERITY_MEANING,
} from './catalog.js'

const EXPECTED: Record<string, string[]> = {
  P1: [
    'backup_stale',
    'sync_total_failure',
    'database_unreachable',
    'offsite_copy_too_old',
  ],
  P2: [
    'backup_db_failed',
    'backup_tokens_failed',
    'offsite_upload_failed',
    'sync_partial_failure',
    'plaid_item_needs_attention',
    'plaid_investments_unavailable',
    'sync_stale',
    'classify_errors',
  ],
  P3: [
    'sync_succeeded_after_retries',
    'storage_nearing_limit',
    'plaid_item_limit_near',
  ],
  P4: ['run_summary'],
}

describe('the alert catalog', () => {
  it('has exactly the agreed alerts at the agreed severities', () => {
    for (const severity of SEVERITIES) {
      const ids = ALERT_IDS.filter((id) => ALERTS[id].severity === severity)
      expect(ids.sort()).toEqual([...EXPECTED[severity]!].sort())
    }
    expect(ALERT_IDS).toHaveLength(16)
  })

  it('a single failed backup is P2, and only staleness is P1', () => {
    expect(ALERTS.backup_db_failed.severity).toBe('P2')
    expect(ALERTS.backup_tokens_failed.severity).toBe('P2')
    expect(ALERTS.backup_stale.severity).toBe('P1')
  })

  it.each(ALERT_IDS)(
    '%s has an id, severity, fixed title, and fixed hint',
    (id) => {
      const def = ALERTS[id]
      expect(id).toMatch(/^[a-z]+(_[a-z]+)+$/)
      expect(SEVERITIES).toContain(def.severity)
      expect(def.title.length).toBeGreaterThan(5)
      expect(def.title.length).toBeLessThanOrEqual(80)
      expect(def.hint.length).toBeGreaterThan(10)
      // Plain sentences: no placeholders, URLs, or template markers.
      for (const text of [def.title, def.hint]) {
        expect(text).not.toMatch(/https?:|[{}$<>`]|%s|undefined|\bnull\b/)
      }
      expect(def.title).not.toMatch(/\.$/)
      expect(def.hint).toMatch(/\.$/)
    },
  )

  it('every field an alert may show has a fixed label', () => {
    for (const id of ALERT_IDS) {
      for (const key of ALERTS[id].fields) {
        expect(FIELD_LABELS[key]).toBeTruthy()
      }
    }
  })

  it('titles and hints are unique, so two alerts never read the same', () => {
    expect(new Set(ALERT_IDS.map((id) => ALERTS[id].title)).size).toBe(
      ALERT_IDS.length,
    )
    expect(new Set(ALERT_IDS.map((id) => ALERTS[id].hint)).size).toBe(
      ALERT_IDS.length,
    )
  })

  it('has a meaning for each severity', () => {
    expect(SEVERITY_MEANING.P1).toBe('act today')
    expect(Object.keys(SEVERITY_MEANING)).toEqual([...SEVERITIES])
  })

  it('recognizes only real ids and severities', () => {
    expect(isAlertId('backup_stale')).toBe(true)
    for (const bad of [
      '',
      'nope',
      'toString',
      '__proto__',
      'constructor',
      5,
      null,
    ]) {
      expect(isAlertId(bad)).toBe(false)
    }
    expect(isSeverity('P3')).toBe(true)
    for (const bad of ['p3', 'P5', '', 3, undefined]) {
      expect(isSeverity(bad)).toBe(false)
    }
  })

  it('picks the first alert of a severity', () => {
    expect(firstAlertOf('P1')).toBe('backup_stale')
    expect(firstAlertOf('P2')).toBe('backup_db_failed')
    expect(firstAlertOf('P4')).toBe('run_summary')
  })
})
