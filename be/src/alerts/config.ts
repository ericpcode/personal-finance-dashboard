/**
 * Alert settings, read from the environment (or any object shaped like it).
 *
 * Every value is validated here and anything invalid is ignored: the alert
 * code never throws on a bad setting, and never prints one. When something
 * is ignored, only the variable's NAME is reported, never its value (a
 * webhook URL holds a secret token).
 *
 * It reads its own variables instead of using loadEnv(), so an alert can
 * still go out when some other setting is what made a script fail.
 */
import { isDiscordWebhookUrl } from './discord.js'

export interface AlertConfig {
  /** DISCORD_WEBHOOK_URL: every severity, unless P1 has its own. */
  webhookUrl?: string
  /** DISCORD_WEBHOOK_URL_P1: a separate channel for P1 only. */
  webhookUrlP1?: string
  /** DISCORD_P1_MENTION: a Discord user id, pinged on P1 only. */
  p1Mention?: string
  /** ALERT_SEND_SUMMARY=true: send the P4 run summary. */
  sendSummary: boolean
  /** Names (never values) of settings that were set but ignored. */
  ignored: string[]
}

/** A Discord user id (a "snowflake"): digits only. */
export const DISCORD_USER_ID = /^\d{17,20}$/

export type AlertEnv = Record<string, string | undefined>

export function readAlertConfig(env: AlertEnv): AlertConfig {
  const ignored: string[] = []
  const url = (name: string): string | undefined => {
    const value = env[name]
    if (value === undefined || value.trim() === '') return undefined
    if (isDiscordWebhookUrl(value.trim())) return value.trim()
    ignored.push(name)
    return undefined
  }
  const webhookUrl = url('DISCORD_WEBHOOK_URL')
  const webhookUrlP1 = url('DISCORD_WEBHOOK_URL_P1')

  let p1Mention: string | undefined
  const mention = env.DISCORD_P1_MENTION?.trim()
  if (mention) {
    if (DISCORD_USER_ID.test(mention)) p1Mention = mention
    else ignored.push('DISCORD_P1_MENTION')
  }

  return {
    webhookUrl,
    webhookUrlP1,
    p1Mention,
    sendSummary: env.ALERT_SEND_SUMMARY?.trim() === 'true',
    ignored,
  }
}

/** The webhook for a severity: P1 may have its own; the rest use the main one. */
export function webhookFor(
  config: AlertConfig,
  severity: string,
): string | undefined {
  return severity === 'P1'
    ? (config.webhookUrlP1 ?? config.webhookUrl)
    : config.webhookUrl
}
