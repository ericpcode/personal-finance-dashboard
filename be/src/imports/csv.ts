/**
 * A small strict CSV reader (RFC 4180 style). No dependency.
 *
 * - A leading UTF-8 byte order mark is dropped.
 * - Rows end at LF or CRLF.
 * - A field may be quoted; inside quotes a comma, a line break and a doubled
 *   quote ("") are all literal.
 * - Lines with nothing on them are skipped.
 * - Anything else that is malformed (a quote in the middle of an unquoted
 *   field, text after a closing quote, a quote that never closes) throws
 *   CsvSyntaxError. Its message is fixed: it never contains file content.
 */

export class CsvSyntaxError extends Error {
  constructor() {
    super('The file is not valid CSV')
  }
}

export function parseCsv(input: string): string[][] {
  const text = input.startsWith('﻿') ? input.slice(1) : input
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false // inside a quoted field
  let wasQuoted = false // the current field began with a quote
  let rowQuoted = false // some field of this row was quoted
  let i = 0

  const endField = () => {
    row.push(field)
    field = ''
    wasQuoted = false
  }
  const endRow = () => {
    endField()
    // A blank line is one empty, unquoted field: skip it.
    if (!(row.length === 1 && row[0] === '' && !rowQuoted)) rows.push(row)
    row = []
    rowQuoted = false
  }

  while (i < text.length) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        quoted = false
        i += 1
        const next = text[i]
        // After the closing quote only a separator or the end may follow.
        if (
          next !== undefined &&
          next !== ',' &&
          next !== '\n' &&
          next !== '\r'
        ) {
          throw new CsvSyntaxError()
        }
        continue
      }
      field += ch
      i += 1
      continue
    }
    if (ch === '"') {
      if (field !== '' || wasQuoted) throw new CsvSyntaxError()
      quoted = true
      wasQuoted = true
      rowQuoted = true
      i += 1
    } else if (ch === ',') {
      endField()
      i += 1
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1
      endRow()
      i += 1
    } else if (ch === '\n') {
      endRow()
      i += 1
    } else {
      field += ch
      i += 1
    }
  }
  if (quoted) throw new CsvSyntaxError()
  // A last line with no line break.
  if (field !== '' || wasQuoted || row.length > 0) endRow()
  return rows
}
