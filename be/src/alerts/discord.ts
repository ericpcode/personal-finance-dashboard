/**
 * Discord webhook transport.
 *
 * ALERT RULE: messages are built from the closed catalog (catalog.ts) and
 * counts only. Never institution or account names, amounts, ids, tokens, URLs,
 * or error text. The webhook URL holds a secret token, so it is never logged.
 *
 * Sending never throws: it reports success as a boolean, so a failed alert
 * can't change the outcome of the job that sent it.
 */
export const DISCORD_TIMEOUT_MS = 5000

export interface DiscordEmbedField {
  name: string
  value: string
  inline?: boolean
}

export interface DiscordPayload {
  /** Only ever a user mention, on P1. */
  content?: string
  embeds: {
    title: string
    description: string
    color: number
    fields?: DiscordEmbedField[]
    footer?: { text: string }
  }[]
  allowed_mentions: { parse: never[] } | { users: string[] }
}

export interface DiscordSendOptions {
  /** For tests. Defaults to the global fetch. */
  fetch?: typeof fetch
  timeoutMs?: number
}

/** The only hosts Discord serves webhooks from. */
const WEBHOOK_HOSTS = new Set(['discord.com', 'discordapp.com'])

/**
 * True for an https Discord webhook URL: host discord.com or discordapp.com,
 * the default port, no embedded credentials, under /api/webhooks/.
 */
export function isDiscordWebhookUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    url.protocol === 'https:' &&
    WEBHOOK_HOSTS.has(url.hostname) &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    url.pathname.startsWith('/api/webhooks/')
  )
}

/** Post one payload. Returns true if Discord accepted it. */
export async function sendDiscordPayload(
  webhookUrl: string,
  payload: DiscordPayload,
  options: DiscordSendOptions = {},
): Promise<boolean> {
  const doFetch = options.fetch ?? fetch
  try {
    const response = await doFetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(options.timeoutMs ?? DISCORD_TIMEOUT_MS),
      // A webhook never redirects: following one could send the body elsewhere.
      redirect: 'error',
    })
    return response.ok
  } catch {
    return false
  }
}
