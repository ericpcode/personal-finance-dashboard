import { describe, expect, it } from 'vitest'
import { loadEnv } from '../config/env.js'
import { isDiscordWebhookUrl, sendDiscordAlert } from './discord.js'

const WEBHOOK = 'https://discord.com/api/webhooks/000/fake-webhook-token'

describe('isDiscordWebhookUrl', () => {
  it('accepts https Discord webhook URLs only', () => {
    expect(isDiscordWebhookUrl(WEBHOOK)).toBe(true)
    expect(
      isDiscordWebhookUrl('https://discordapp.com/api/webhooks/1/fake'),
    ).toBe(true)
    expect(
      isDiscordWebhookUrl('https://ptb.discord.com/api/webhooks/1/x'),
    ).toBe(true)
    for (const bad of [
      'http://discord.com/api/webhooks/1/x',
      'https://discord.com.evil.example/api/webhooks/1/x',
      'https://evil.example/api/webhooks/1/x',
      'https://discord.com/channels/1',
      'not a url',
    ]) {
      expect(isDiscordWebhookUrl(bad)).toBe(false)
    }
  })

  it('is optional in the env, and validated only when set, without echoing it', () => {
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
})

describe('sendDiscordAlert', () => {
  it('posts the message as JSON with mentions disabled', async () => {
    let sent: { url: string; init: RequestInit | undefined } | undefined
    const ok = await sendDiscordAlert(WEBHOOK, 'Finance sync finished.', {
      fetch: async (url, init) => {
        sent = { url: String(url), init }
        return new Response(null, { status: 204 })
      },
    })
    expect(ok).toBe(true)
    expect(sent?.url).toBe(WEBHOOK)
    expect(sent?.init?.method).toBe('POST')
    expect(JSON.parse(String(sent?.init?.body))).toEqual({
      content: 'Finance sync finished.',
      allowed_mentions: { parse: [] },
    })
  })

  it('returns false instead of throwing on errors and bad statuses', async () => {
    await expect(
      sendDiscordAlert(WEBHOOK, 'x', {
        fetch: async () => {
          throw new Error('network down')
        },
      }),
    ).resolves.toBe(false)
    await expect(
      sendDiscordAlert(WEBHOOK, 'x', {
        fetch: async () => new Response('rate limited', { status: 429 }),
      }),
    ).resolves.toBe(false)
  })

  it('gives up after the timeout', async () => {
    const started = Date.now()
    const ok = await sendDiscordAlert(WEBHOOK, 'x', {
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
