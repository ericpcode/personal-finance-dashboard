/**
 * Raise alerts: build one from the catalog, print its console line, and send
 * it to the right webhook. Never throws and never prints a setting's value.
 *
 * - An alert id is sent at most once per alerter (so once per run).
 * - P4 is sent only when ALERT_SEND_SUMMARY=true.
 * - With no webhook configured it prints the line and does nothing else.
 */
import { ALERTS, type AlertId } from './catalog.js'
import {
  readAlertConfig,
  webhookFor,
  type AlertConfig,
  type AlertEnv,
} from './config.js'
import { sendDiscordPayload, type DiscordSendOptions } from './discord.js'
import { buildAlert, type AlertFields } from './format.js'

export type AlertOutcome =
  'sent' | 'failed' | 'not_configured' | 'summary_off' | 'duplicate'

export interface Alerter {
  raise(id: AlertId, fields?: AlertFields): Promise<AlertOutcome>
}

export interface AlerterOptions {
  config: AlertConfig
  /** Where console lines go. */
  log: (line: string) => void
  send?: DiscordSendOptions
  /** alerts:test sends a P4 test even with summaries off. */
  forceSummary?: boolean
  test?: boolean
}

const OUTCOME_TEXT: Record<AlertOutcome, string> = {
  sent: 'alert sent',
  failed: 'alert could not be sent (details hidden)',
  not_configured: 'alert not configured',
  summary_off: '',
  duplicate: '',
}

export function createAlerter(options: AlerterOptions): Alerter {
  const { config, log } = options
  const raised = new Set<AlertId>()
  // Say once which settings were ignored. Names only, never values.
  for (const name of config.ignored) {
    log(`Alerts: ${name} ignored (not a valid value)`)
  }

  return {
    async raise(id, fields) {
      const def = ALERTS[id]
      if (raised.has(id)) return 'duplicate'
      if (
        def.severity === 'P4' &&
        !config.sendSummary &&
        !options.forceSummary
      ) {
        return 'summary_off'
      }
      raised.add(id)

      const built = buildAlert(id, fields, {
        mention: config.p1Mention,
        test: options.test,
      })
      const url = webhookFor(config, def.severity)
      if (!url) {
        log(`${built.line} - ${OUTCOME_TEXT.not_configured}`)
        return 'not_configured'
      }
      let sent: boolean
      try {
        sent = await sendDiscordPayload(url, built.payload, options.send)
      } catch {
        sent = false
      }
      const outcome: AlertOutcome = sent ? 'sent' : 'failed'
      log(`${built.line} - ${OUTCOME_TEXT[outcome]}`)
      return outcome
    },
  }
}

/** An alerter configured from environment variables (process.env by default). */
export function createAlerterFromEnv(
  log: (line: string) => void,
  env: AlertEnv = process.env,
  send?: DiscordSendOptions,
): Alerter {
  return createAlerter({ config: readAlertConfig(env), log, send })
}
