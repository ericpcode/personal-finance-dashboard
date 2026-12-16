import { describe, expect, it } from 'vitest'
import { loadEnv } from '../config/env.js'
import { isDiscordWebhookUrl, sendDiscordPayload } from './discord.js'
import type { DiscordPayload } from './discord.js'

const WEBHOOK = 'https://discord.com/api/webhooks/000/fake-webhook-token'
const PAYLOAD: DiscordPayload = {
  embeds: [{ title: '[P2] Fake', description: 'Fixed text.', color: 1 }],
  allowed_mentions: { parse: [] },
}

describe('isDiscordWebhookUrl', () => {
  it('accepts https webhook URLs on discord.com and discordapp.com only', () => {
    expect(isDiscordWebhookUrl(WEBHOOK)).toBe(true)
    expect(
      isDiscordWebhookUrl('https://discordapp.com/api/webhooks/1/fake'),
    ).toBe(true)
  })

  it.each([
    'http://discord.com/api/webhooks/1/x',
    'https://discord.com.evil.example/api/webhooks/1/x',
    'https://evil.example/api/webhooks/1/x',
    'https://evil.example/https://discord.com/api/webhooks/1/x',
    'https://discord.com@evil.example/api/webhooks/1/x',
    'https://user:pass@discord.com/api/webhooks/1/x',
    'https://discord.com:8443/api/webhooks/1/x',
    'https://ptb.discord.com/api/webhooks/1/x',
    'https://sub.discord.com/api/webhooks/1/x',
    'https://notdiscord.com/api/webhooks/1/x',
    'https://discord.com/channels/1',
    'https://discord.com/',
    'ftp://discord.com/api/webhooks/1/x',
    'discord.com/api/webhooks/1/x',
    'not a url',
    '',
  ])('rejects %j', (bad) => {
    expect(isDiscordWebhookUrl(bad)).toBe(false)
  })
})

describe('DISCORD_WEBHOOK_URL in the env', () => {
  it('is optional, and validated only when set, without echoing it', () => {
    expect(loadEnv({}).DISCORD_WEBHOOK_URL).toBeUndefined()
    expect(loadEnv({ DISCORD_WEBHOOK_URL: WEBHOOK }).DISCORD_WEBHOOK_URL).toBe(
      WEBHOOK,
    )
    const bad = 'https://evil.example/secret-token'
    let message = ''
    try {
      loadEnv({ DISCORD_WEBHOOK_URL: bad })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('DISCORD_WEBHOOK_URL')
    expect(message).not.toContain('secret-token')
  })

  it('the other alert settings never stop startup, whatever they hold', () => {
    const env = loadEnv({
      DISCORD_WEBHOOK_URL_P1: 'https://evil.example/secret-token',
      DISCORD_P1_MENTION: 'not-a-number',
      ALERT_SEND_SUMMARY: 'maybe',
    })
    expect(env.DISCORD_WEBHOOK_URL_P1).toBe('https://evil.example/secret-token')
  })
})

describe('sendDiscordPayload', () => {
  it('posts the payload as JSON to the webhook, without following redirects', async () => {
    let sent: { url: string; init: RequestInit | undefined } | undefined
    const ok = await sendDiscordPayload(WEBHOOK, PAYLOAD, {
      fetch: async (url, init) => {
        sent = { url: String(url), init }
        return new Response(null, { status: 204 })
      },
    })
    expect(ok).toBe(true)
    expect(sent?.url).toBe(WEBHOOK)
    expect(sent?.init?.method).toBe('POST')
    expect(sent?.init?.redirect).toBe('error')
    expect(JSON.parse(String(sent?.init?.body))).toEqual(PAYLOAD)
  })

  it('returns false instead of throwing on errors and bad statuses', async () => {
    await expect(
      sendDiscordPayload(WEBHOOK, PAYLOAD, {
        fetch: async () => {
          throw new Error('network down')
        },
      }),
    ).resolves.toBe(false)
    await expect(
      sendDiscordPayload(WEBHOOK, PAYLOAD, {
        fetch: async () => new Response('rate limited', { status: 429 }),
      }),
    ).resolves.toBe(false)
  })

  it('gives up after the timeout', async () => {
    const started = Date.now()
    const ok = await sendDiscordPayload(WEBHOOK, PAYLOAD, {
      timeoutMs: 50,
      fetch: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new Error('aborted')),
          )
        }),
    })
    expect(ok).toBe(false)
    expect(Date.now() - started).toBeLessThan(2000)
  })
})
