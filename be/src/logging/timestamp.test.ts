import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  logTime,
  stampedError,
  stampedLog,
  stampLine,
  type Clock,
} from './timestamp.js'

const at =
  (iso: string): Clock =>
  () =>
    new Date(iso)
const FIXED = at('2026-12-16T20:21:31.950Z')

afterEach(() => vi.restoreAllMocks())

describe('logTime', () => {
  it('is ISO 8601 UTC with milliseconds and a Z', () => {
    expect(logTime(FIXED)).toBe('2026-12-16T20:21:31.950Z')
  })

  it('pads milliseconds and every field', () => {
    expect(logTime(at('2026-01-02T03:04:05.006Z'))).toBe(
      '2026-01-02T03:04:05.006Z',
    )
    expect(logTime(at('2026-01-02T03:04:05Z'))).toBe('2026-01-02T03:04:05.000Z')
  })

  it('is UTC, not local time, even across a local midnight', () => {
    // 03:30 UTC on the 16th is still the evening of the 15th in New York.
    expect(logTime(at('2026-12-16T03:30:00.000Z'))).toBe(
      '2026-12-16T03:30:00.000Z',
    )
    // An offset in the input is converted to UTC.
    expect(logTime(at('2026-12-15T22:30:00.000-05:00'))).toBe(
      '2026-12-16T03:30:00.000Z',
    )
  })

  it('uses the real clock by default', () => {
    const before = Date.now()
    const value = Date.parse(logTime())
    expect(value).toBeGreaterThanOrEqual(before)
    expect(value).toBeLessThanOrEqual(Date.now())
    expect(logTime()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })
})

describe('stampLine', () => {
  it('puts the time, a space, then the line', () => {
    expect(stampLine('Exit 0: success', FIXED)).toBe(
      '2026-12-16T20:21:31.950Z Exit 0: success',
    )
  })

  it('leaves the line itself exactly as it was', () => {
    const line = '[P2] sync_stale: No successful sync recently (Days: 2)  - x'
    expect(
      stampLine(line, FIXED).slice('2026-12-16T20:21:31.950Z '.length),
    ).toBe(line)
  })

  it('stamps every line of a multi-line message with the same time', () => {
    expect(stampLine('one\ntwo\nthree', FIXED)).toBe(
      [
        '2026-12-16T20:21:31.950Z one',
        '2026-12-16T20:21:31.950Z two',
        '2026-12-16T20:21:31.950Z three',
      ].join('\n'),
    )
  })

  it('an empty line becomes just the time, with no trailing space', () => {
    expect(stampLine('', FIXED)).toBe('2026-12-16T20:21:31.950Z')
    expect(stampLine('a\n\nb', FIXED)).toBe(
      '2026-12-16T20:21:31.950Z a\n2026-12-16T20:21:31.950Z\n2026-12-16T20:21:31.950Z b',
    )
  })

  it('reads the clock once per call', () => {
    const now = vi.fn(() => new Date('2026-12-16T20:21:31.950Z'))
    stampLine('a\nb\nc', now)
    expect(now).toHaveBeenCalledTimes(1)
  })
})

describe('stampedLog and stampedError', () => {
  it('write the stamped line to stdout and stderr respectively', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    stampedLog(FIXED)('hello')
    stampedError(FIXED)('oops')
    expect(out).toHaveBeenCalledExactlyOnceWith(
      '2026-12-16T20:21:31.950Z hello',
    )
    expect(err).toHaveBeenCalledExactlyOnceWith('2026-12-16T20:21:31.950Z oops')
  })

  it('read the clock on every call, so each line has its own time', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const times = ['2026-12-16T20:00:00.000Z', '2026-12-16T20:00:01.500Z']
    let i = 0
    const log = stampedLog(() => new Date(times[i++]!))
    log('first')
    log('second')
    expect(out.mock.calls).toEqual([
      ['2026-12-16T20:00:00.000Z first'],
      ['2026-12-16T20:00:01.500Z second'],
    ])
  })

  it('use the real clock when none is given', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    stampedLog()('x')
    expect(String(out.mock.calls[0]?.[0])).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z x$/,
    )
  })
})
