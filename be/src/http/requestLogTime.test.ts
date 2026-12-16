import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import type { LogLevel } from './requestLog.js'

type Entry = { level: LogLevel; text: string }

function appWith(now?: () => Date) {
  const lines: Entry[] = []
  const app = createApp({
    now,
    log: (level, text) => lines.push({ level, text }),
  })
  return { app, lines }
}

describe('the request log time', () => {
  it('is the clock, in UTC, right after level and before method', async () => {
    const { app, lines } = appWith(() => new Date('2026-06-15T16:00:00.123Z'))
    await request(app).get('/nope')
    expect(lines).toHaveLength(1)
    expect(lines[0]?.text).toMatch(
      /^level=warn time=2026-06-15T16:00:00\.123Z method=GET route=- status=404 /,
    )
  })

  it('is exactly one time field per line', async () => {
    const { app, lines } = appWith(() => new Date('2026-06-15T16:00:00.000Z'))
    await request(app).get('/nope')
    expect(lines[0]?.text.match(/\btime=/g)).toHaveLength(1)
  })

  it('is read for each request, so each line has its own time', async () => {
    const times = ['2026-06-15T16:00:00.000Z', '2026-06-15T16:00:07.250Z']
    let i = 0
    const { app, lines } = appWith(() => new Date(times[i++ % 2]!))
    await request(app).get('/nope')
    await request(app).get('/also-nope')
    expect(lines.map((l) => /time=(\S+)/.exec(l.text)?.[1])).toEqual(
      // The clock is read when each response ends.
      times,
    )
  })

  it('uses the real clock by default', async () => {
    const { app, lines } = appWith()
    const before = Date.now()
    await request(app).get('/nope')
    const stamp = /time=(\S+)/.exec(lines[0]?.text ?? '')?.[1] ?? ''
    expect(stamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(Date.parse(stamp)).toBeGreaterThanOrEqual(before - 1)
    expect(Date.parse(stamp)).toBeLessThanOrEqual(Date.now())
  })

  it('does not log /health, so no time either', async () => {
    const { app, lines } = appWith(() => new Date('2026-06-15T16:00:00.000Z'))
    await request(app).get('/health')
    expect(lines).toEqual([])
  })
})
