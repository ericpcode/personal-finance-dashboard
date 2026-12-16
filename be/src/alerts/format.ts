/**
 * Build an alert's Discord payload and console line from the catalog.
 *
 * Only the alert's fixed title and hint, fixed field labels, and checked
 * values (whole numbers, or one word from a closed list) go in. Anything
 * else passed in is dropped. Only P1 can mention anyone, and only with a
 * valid Discord user id.
 */
import {
  ALERTS,
  BACKUP_KINDS,
  FIELD_LABELS,
  type AlertId,
  type FieldKey,
  type FieldValue,
  type Severity,
} from './catalog.js'
import { DISCORD_USER_ID } from './config.js'
import type { DiscordEmbedField, DiscordPayload } from './discord.js'

export type AlertFields = Partial<Record<FieldKey, FieldValue>>

export const SEVERITY_COLOR: Record<Severity, number> = {
  P1: 0xe74c3c, // red
  P2: 0xe67e22, // orange
  P3: 0xf1c40f, // yellow
  P4: 0x95a5a6, // grey
}

const MAX_COUNT = 1_000_000_000

/** A value as text, or null if it is not a safe count or closed word. */
function fieldText(key: FieldKey, value: unknown): string | null {
  if (key === 'backupKind') {
    return BACKUP_KINDS.find((k) => k === value) ?? null
  }
  if (typeof value !== 'number') return null
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_COUNT) {
    return null
  }
  return String(value)
}

export function alertFields(
  id: AlertId,
  fields: AlertFields = {},
): DiscordEmbedField[] {
  const allowed: readonly FieldKey[] = ALERTS[id].fields
  const out: DiscordEmbedField[] = []
  for (const key of allowed) {
    const text = fieldText(key, fields[key])
    if (text !== null) {
      out.push({ name: FIELD_LABELS[key], value: text, inline: true })
    }
  }
  return out
}

export interface BuildOptions {
  /** A Discord user id to ping. Used on P1 only. */
  mention?: string
  /** Marks the message as a test (alerts:test). */
  test?: boolean
}

export interface BuiltAlert {
  id: AlertId
  severity: Severity
  /** "[P2] Database backup failed" */
  title: string
  /** The console line: prefix, id, and fixed title, plus any counts. */
  line: string
  payload: DiscordPayload
}

export function buildAlert(
  id: AlertId,
  fields: AlertFields = {},
  options: BuildOptions = {},
): BuiltAlert {
  const def = ALERTS[id]
  const title = `[${def.severity}] ${def.title}`
  const embedFields = alertFields(id, fields)
  const mention =
    def.severity === 'P1' &&
    options.mention !== undefined &&
    DISCORD_USER_ID.test(options.mention)
      ? options.mention
      : undefined

  const counts = embedFields.map((f) => `${f.name}: ${f.value}`).join(', ')
  const payload: DiscordPayload = {
    ...(mention ? { content: `<@${mention}>` } : {}),
    embeds: [
      {
        title,
        description: options.test
          ? `${def.hint}\n\nThis is a test message.`
          : def.hint,
        color: SEVERITY_COLOR[def.severity],
        ...(embedFields.length > 0 ? { fields: embedFields } : {}),
        footer: { text: options.test ? `${id} (test)` : id },
      },
    ],
    allowed_mentions: mention ? { users: [mention] } : { parse: [] },
  }
  return {
    id,
    severity: def.severity,
    title,
    line: `[${def.severity}] ${id}: ${def.title}${counts ? ` (${counts})` : ''}`,
    payload,
  }
}
