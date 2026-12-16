import { describe, expect, it } from 'vitest'
import { readAlertConfig, webhookFor } from './config.js'

const MAIN = 'https://discord.com/api/webhooks/111/fake-main-token'
const P1 = 'https://discordapp.com/api/webhooks/222/fake-p1-token'

describe('readAlertConfig', () => {
  it('reads nothing from an empty environment', () => {
    expect(readAlertConfig({})).toEqual({
      webhookUrl: undefined,
      webhookUrlP1: undefined,
      p1Mention: undefined,
      sendSummary: false,
      ignored: [],
    })
  })

  it('reads valid settings', () => {
    const config = readAlertConfig({
      DISCORD_WEBHOOK_URL: MAIN,
      DISCORD_WEBHOOK_URL_P1: P1,
      DISCORD_P1_MENTION: '123456789012345678',
      ALERT_SEND_SUMMARY: 'true',
    })
    expect(config).toMatchObject({
      webhookUrl: MAIN,
      webhookUrlP1: P1,
      p1Mention: '123456789012345678',
      sendSummary: true,
      ignored: [],
    })
  })

  it('treats empty or blank values as unset, without complaint', () => {
    const config = readAlertConfig({
      DISCORD_WEBHOOK_URL: '',
      DISCORD_WEBHOOK_URL_P1: '   ',
      DISCORD_P1_MENTION: '',
    })
    expect(config.ignored).toEqual([])
    expect(config.webhookUrl).toBeUndefined()
  })

  it('ignores URLs that are not https Discord webhooks, naming only the variable', () => {
    const config = readAlertConfig({
      DISCORD_WEBHOOK_URL: 'https://evil.example/api/webhooks/1/SECRET_TOKEN',
      DISCORD_WEBHOOK_URL_P1: 'http://discord.com/api/webhooks/1/SECRET_TOKEN',
    })
    expect(config.webhookUrl).toBeUndefined()
    expect(config.webhookUrlP1).toBeUndefined()
    expect(config.ignored).toEqual([
      'DISCORD_WEBHOOK_URL',
      'DISCORD_WEBHOOK_URL_P1',
    ])
    expect(JSON.stringify(config)).not.toContain('SECRET_TOKEN')
  })

  it('ignores a mention that is not a Discord user id', () => {
    for (const value of ['@everyone', 'abc', '123', '1234567890123456789012']) {
      const config = readAlertConfig({ DISCORD_P1_MENTION: value })
      expect(config.p1Mention).toBeUndefined()
      expect(config.ignored).toEqual(['DISCORD_P1_MENTION'])
      expect(JSON.stringify(config)).not.toContain(value)
    }
  })

  it('turns the summary on only for exactly "true"', () => {
    for (const value of ['false', 'TRUE', '1', 'yes', '', 'true ok']) {
      expect(readAlertConfig({ ALERT_SEND_SUMMARY: value }).sendSummary).toBe(
        false,
      )
    }
    expect(readAlertConfig({ ALERT_SEND_SUMMARY: ' true ' }).sendSummary).toBe(
      true,
    )
  })
})

describe('webhookFor', () => {
  it('P1 uses its own webhook, falling back to the main one', () => {
    expect(
      webhookFor(
        readAlertConfig({
          DISCORD_WEBHOOK_URL: MAIN,
          DISCORD_WEBHOOK_URL_P1: P1,
        }),
        'P1',
      ),
    ).toBe(P1)
    expect(
      webhookFor(readAlertConfig({ DISCORD_WEBHOOK_URL: MAIN }), 'P1'),
    ).toBe(MAIN)
  })

  it('P2 to P4 always use the main webhook', () => {
    const config = readAlertConfig({
      DISCORD_WEBHOOK_URL: MAIN,
      DISCORD_WEBHOOK_URL_P1: P1,
    })
    for (const severity of ['P2', 'P3', 'P4']) {
      expect(webhookFor(config, severity)).toBe(MAIN)
    }
  })

  it('a P1 webhook alone does not receive the other severities', () => {
    const config = readAlertConfig({ DISCORD_WEBHOOK_URL_P1: P1 })
    expect(webhookFor(config, 'P1')).toBe(P1)
    expect(webhookFor(config, 'P2')).toBeUndefined()
  })

  it('an invalid P1 URL falls back to the main one', () => {
    const config = readAlertConfig({
      DISCORD_WEBHOOK_URL: MAIN,
      DISCORD_WEBHOOK_URL_P1: 'https://evil.example/x',
    })
    expect(webhookFor(config, 'P1')).toBe(MAIN)
  })
})
