/**
 * The closed alert catalog. Every alert has a stable id, a severity, and a
 * fixed title and hint. Nothing else is ever sent: the only variable parts of
 * an alert are the counts (and one closed word) named in `fields`.
 *
 * ALERT RULE: never institution or account names, merchants, amounts, error
 * messages, URLs, or tokens. Text lives here, in code, and is reviewed here.
 */

export const SEVERITIES = ['P1', 'P2', 'P3', 'P4'] as const
export type Severity = (typeof SEVERITIES)[number]

export const SEVERITY_MEANING: Record<Severity, string> = {
  P1: 'act today',
  P2: 'act in a day or two',
  P3: 'look this week',
  P4: 'info, off by default',
}

/** The only values an alert may carry, with their fixed labels. */
export const FIELD_LABELS = {
  failing: 'Institutions failing',
  total: 'Institutions total',
  attention: 'Need attention',
  affected: 'Institutions affected',
  retries: 'Retries',
  invalidRules: 'Invalid rules skipped',
  synced: 'Institutions synced',
  added: 'Transactions added',
  modified: 'Transactions modified',
  removed: 'Transactions removed',
  ageDays: 'Days since newest',
  percentUsed: 'Percent used',
  items: 'Plaid items',
  backupKind: 'Backup',
} as const
export type FieldKey = keyof typeof FIELD_LABELS

/** The one non-number a field can hold. */
export const BACKUP_KINDS = [
  'database',
  'tokens',
  'database and tokens',
] as const
export type BackupKindValue = (typeof BACKUP_KINDS)[number]

export type FieldValue = number | BackupKindValue

export interface AlertDefinition {
  readonly severity: Severity
  readonly title: string
  readonly hint: string
  /** Which values this alert may show. Anything else passed is dropped. */
  readonly fields: readonly FieldKey[]
}

export const ALERTS = {
  // P1: act today
  backup_stale: {
    severity: 'P1',
    title: 'Backups are out of date',
    hint: 'No successful backup in more than 14 days. Run npm run backup:db and npm run backup:tokens, then check the scheduled backup task.',
    fields: ['backupKind', 'ageDays'],
  },
  sync_total_failure: {
    severity: 'P1',
    title: 'Sync failed completely',
    hint: 'No institution could be synced. Run npm run sync:plaid by hand to see which step fails, and check the configuration.',
    fields: ['failing', 'total'],
  },
  database_unreachable: {
    severity: 'P1',
    title: 'Database is unreachable',
    hint: 'Check that the database is up and DATABASE_URL is correct.',
    fields: [],
  },
  offsite_copy_too_old: {
    severity: 'P1',
    title: 'Offsite backup copy is out of date',
    hint: 'The newest backup copied offsite is more than 14 days old, or none is recorded. Run npm run backup:offsite by hand, and check the rclone login and the scheduled task.',
    fields: ['backupKind', 'ageDays'],
  },

  // P2: act in a day or two
  backup_db_failed: {
    severity: 'P2',
    title: 'Database backup failed',
    hint: 'Run npm run backup:db by hand to see the error. Docker must be running.',
    fields: [],
  },
  backup_tokens_failed: {
    severity: 'P2',
    title: 'Token backup failed',
    hint: 'Run npm run backup:tokens by hand to see the error.',
    fields: [],
  },
  offsite_upload_failed: {
    severity: 'P2',
    title: 'Offsite backup copy failed',
    hint: 'Run npm run backup:offsite by hand to see the error. The rclone login may have expired: run rclone config again.',
    fields: [],
  },
  sync_partial_failure: {
    severity: 'P2',
    title: 'Sync finished with failures',
    hint: 'Some institutions did not sync. Run npm run sync:plaid by hand to see which.',
    fields: ['failing', 'total', 'retries'],
  },
  plaid_item_needs_attention: {
    severity: 'P2',
    title: 'A bank connection needs attention',
    hint: 'Re-link the institution (login required or error). Run npm run sync:plaid to see which one.',
    fields: ['attention', 'total'],
  },
  plaid_investments_unavailable: {
    severity: 'P2',
    title: 'Investments could not be loaded for an institution',
    hint: 'Plaid needs the owner for investments (extra consent or a re-link). Run npm run sync:plaid -- --only investments and read the error code.',
    fields: ['affected', 'total'],
  },
  sync_stale: {
    severity: 'P2',
    title: 'No successful sync recently',
    hint: 'No sync has succeeded in over 36 hours. Check the scheduled task and run npm run sync:all by hand.',
    fields: ['ageDays'],
  },
  classify_errors: {
    severity: 'P2',
    title: 'Classification had errors',
    hint: 'Run npm run classify:run by hand. Invalid rules are skipped: check the rules in the database.',
    fields: ['invalidRules'],
  },

  // P3: look this week
  sync_succeeded_after_retries: {
    severity: 'P3',
    title: 'Sync succeeded after retries',
    hint: 'Plaid or the network had transient errors. Nothing to do unless it keeps happening.',
    fields: ['retries'],
  },
  storage_nearing_limit: {
    severity: 'P3',
    title: 'Database storage is nearing its limit',
    hint: 'Check storage in the Neon console, and plan to upgrade or clean up before it fills.',
    fields: ['percentUsed'],
  },
  plaid_item_limit_near: {
    severity: 'P3',
    title: 'Plaid item limit is near',
    hint: 'The number of linked institutions is close to the limit you configured. Check your Plaid plan before adding more.',
    fields: ['items', 'percentUsed'],
  },

  // P4: info, off by default
  run_summary: {
    severity: 'P4',
    title: 'Sync run summary',
    hint: 'Counts from the latest sync. Sent only when ALERT_SEND_SUMMARY=true.',
    fields: ['synced', 'total', 'added', 'modified', 'removed'],
  },
} as const satisfies Record<string, AlertDefinition>

export type AlertId = keyof typeof ALERTS

export const ALERT_IDS = Object.keys(ALERTS) as AlertId[]

export function isAlertId(value: unknown): value is AlertId {
  return typeof value === 'string' && Object.hasOwn(ALERTS, value)
}

export function isSeverity(value: unknown): value is Severity {
  return SEVERITIES.some((s) => s === value)
}

/** The first alert of a severity, in catalog order (used by alerts:test). */
export function firstAlertOf(severity: Severity): AlertId {
  const id = ALERT_IDS.find((i) => ALERTS[i].severity === severity)
  if (!id) throw new Error('no alert of that severity')
  return id
}
