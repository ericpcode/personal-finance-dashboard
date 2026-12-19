import { describe, expect, it } from 'vitest'
import { CsvSyntaxError, parseCsv } from './csv.js'

describe('parseCsv', () => {
  it('reads plain rows with LF and CRLF line ends', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ])
    expect(parseCsv('a,b,c\r\n1,2,3\r\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ])
  })

  it('handles a last line with no line break', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('drops a UTF-8 byte order mark', () => {
    expect(parseCsv('﻿a,b\n1,2\n')[0]).toEqual(['a', 'b'])
  })

  it('keeps commas, doubled quotes and line breaks inside quotes', () => {
    expect(parseCsv('x,"ACME, INC",y\n')).toEqual([['x', 'ACME, INC', 'y']])
    expect(parseCsv('"say ""hi""",z\n')).toEqual([['say "hi"', 'z']])
    expect(parseCsv('"two\r\nlines",z\r\n')).toEqual([['two\r\nlines', 'z']])
  })

  it('keeps empty fields, including a trailing one', () => {
    expect(parseCsv('a,,c,\n')).toEqual([['a', '', 'c', '']])
    expect(parseCsv('"",b\n')).toEqual([['', 'b']])
  })

  it('skips blank lines, wherever they are', () => {
    expect(parseCsv('\n\na,b\n\r\n\n1,2\n\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
    expect(parseCsv('')).toEqual([])
    expect(parseCsv('\r\n')).toEqual([])
  })

  it('a quoted empty line is a real row, not a blank line', () => {
    expect(parseCsv('""\n')).toEqual([['']])
  })

  it.each([
    ['a quote that never closes', 'a,"oops\n'],
    ['a quote in the middle of a field', 'a,b"c,d\n'],
    ['text after a closing quote', '"ab"c,d\n'],
    ['a second quoted part', '"a""b"c\n'],
  ])('refuses %s, with a message that holds no file content', (_n, text) => {
    let caught: unknown
    try {
      parseCsv(text)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(CsvSyntaxError)
    expect((caught as Error).message).toBe('The file is not valid CSV')
  })
})
