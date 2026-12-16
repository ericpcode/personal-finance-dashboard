/**
 * The logic behind `npm run alerts:test`. It builds one alert from the
 * catalog and prints it. It sends only when asked with --send, so the
 * webhook can be tried by hand. It never prints a webhook URL.
 */
import { parseArgs } from 'node:util'
import { createAlerter } from './alerter.js'
import {
  firstAlertOf,
  isAlertId,
  isSeverity,
  SEVERITIES,
  type AlertId,
  type FieldKey,
  type FieldValue,
} from './catalog.js'
import { ALERTS } from './catalog.js'
import { readAlertConfig, webhookFor, type AlertEnv } from './config.js'
import type { DiscordSendOptions } from './discord.js'
import { buildAlert, type AlertFields } from './format.js'

export const USAGE =
  'Usage: alerts:test --severity P1|P2|P3|P4 [--id <alert id>] [--send]'

/** Sample values, so a test message shows what the real one would look like. */
export function sampleFields(id: AlertId): AlertFields {
  const out: AlertFields = {}
  for (const key of ALERTS[id].fields as readonly FieldKey[]) {
    const value: FieldValue = key === 'backupKind' ? 'database' : 1
    out[key] = value
  }
  return out
}

export interface TestCommandOptions {
  argv: string[]
  env: AlertEnv
  log: (line: string) => void
  send?: DiscordSendOptions
}

/** Returns the exit code: 0 ok, 1 the send failed, 2 bad usage. */
export async function runAlertsTest(o: TestCommandOptions): Promise<number> {
  let values: { severity?: string; id?: string; send?: boolean }
  try {
    values = parseArgs({
      args: o.argv,
      options: {
        severity: { type: 'string' },
        id: { type: 'string' },
        send: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    }).values
  } catch {
    o.log(USAGE)
    return 2
  }

  let id: AlertId
  if (values.id !== undefined) {
    if (!isAlertId(values.id)) {
      o.log(`Unknown alert id. ${USAGE}`)
      return 2
    }
    id = values.id
    if (
      values.severity !== undefined &&
      values.severity !== ALERTS[id].severity
    ) {
      o.log(`That alert is ${ALERTS[id].severity}, not ${values.severity}.`)
      return 2
    }
  } else if (isSeverity(values.severity)) {
    id = firstAlertOf(values.severity)
  } else {
    o.log(`Pass --severity (${SEVERITIES.join(', ')}). ${USAGE}`)
    return 2
  }

  const config = readAlertConfig(o.env)
  const built = buildAlert(id, sampleFields(id), {
    mention: config.p1Mention,
    test: true,
  })
  o.log(`Test alert: ${built.line}`)
  o.log(JSON.stringify(built.payload, null, 2))

  if (!values.send) {
    o.log('Dry run: nothing was sent. Add --send to post it to your webhook.')
    return 0
  }
  if (!webhookFor(config, built.severity)) {
    o.log(`No valid webhook is configured for ${built.severity}; nothing sent.`)
    return 2
  }
  const alerter = createAlerter({
    config,
    log: o.log,
    send: o.send,
    test: true,
    forceSummary: true,
  })
  return (await alerter.raise(id, sampleFields(id))) === 'sent' ? 0 : 1
}
