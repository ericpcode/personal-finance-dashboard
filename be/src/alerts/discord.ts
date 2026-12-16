/**
 * Discord webhook alerts.
 *
 * ALERT RULE: messages are generic and built from counts only. Never
 * institution or account names, amounts, ids, tokens, or error text. The
 * webhook URL holds a secret token, so it is never logged either.
 *
 * Sending never throws: it reports success as a boolean, so a failed alert
 * can't change the outcome of the job that sent it.
 */

export const DISCORD_TIMEOUT_MS = 5000

export interface DiscordAlertOptions {
  /** For tests. Defaults to the global fetch. */
  fetch?: typeof fetch
  timeoutMs?: number
}

/** True for an https Discord webhook URL. */
export function isDiscordWebhookUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    url.protocol === 'https:' &&
    /^(?:(?:ptb|canary)\.)?discord(?:app)?\.com$/.test(url.hostname) &&
    url.pathname.startsWith('/api/webhooks/')
  )
}

/** Post one plain-text message. Returns true if Discord accepted it. */
export async function sendDiscordAlert(
  webhookUrl: string,
  content: string,
  options: DiscordAlertOptions = {},
): Promise<boolean> {
  const doFetch = options.fetch ?? fetch
  try {
    const response = await doFetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // No mentions, so a message can never ping anyone.
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(options.timeoutMs ?? DISCORD_TIMEOUT_MS),
    })
    return response.ok
  } catch {
    return false
  }
}
