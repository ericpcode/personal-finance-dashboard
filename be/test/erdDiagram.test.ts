/**
 * Keeps the ERD in docs/DATABASE.md from rotting: every table exported from
 * the Drizzle schema must be an entity in the diagram, and the diagram must
 * not name a table the schema does not have. Names only; columns are not
 * checked. Source check: no database.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import * as schema from '../src/db/schema.js'

const DOC = join(import.meta.dirname, '..', '..', 'docs', 'DATABASE.md')

/** The body of the one ```mermaid block that starts with erDiagram. */
function erDiagramBlock(markdown: string): string {
  const blocks = [...markdown.matchAll(/^```mermaid\r?\n([\s\S]*?)^```/gm)].map(
    (m) => m[1] ?? '',
  )
  const er = blocks.filter((b) => /^\s*erDiagram\b/.test(b))
  if (er.length !== 1) {
    throw new Error(`expected one erDiagram block, found ${er.length}`)
  }
  return er[0] ?? ''
}

/** Entity names: every line of the form `name {`. */
function diagramEntities(block: string): string[] {
  return [...block.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*$/gm)].map(
    (m) => m[1] ?? '',
  )
}

/** Names that appear in relationship lines (`a ||--o{ b : label`). */
function relationshipNames(block: string): string[] {
  return [
    ...block.matchAll(
      /^\s*([A-Za-z_]\w*)\s+[|}o][|o]--[|o][|{o]\s+([A-Za-z_]\w*)\s*:/gm,
    ),
  ].flatMap((m) => [m[1] ?? '', m[2] ?? ''])
}

const schemaTables = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableName(table as PgTable))
  .sort()

describe('docs/DATABASE.md ERD', () => {
  const block = erDiagramBlock(readFileSync(DOC, 'utf8'))
  const entities = diagramEntities(block)

  it('finds the schema tables (sanity check)', () => {
    expect(schemaTables.length).toBeGreaterThan(0)
  })

  it('has every schema table as an entity', () => {
    const missing = schemaTables.filter((t) => !entities.includes(t))
    expect(
      missing,
      `tables missing from the ERD: ${missing.join(', ')}`,
    ).toEqual([])
  })

  it('names no table the schema does not have', () => {
    const named = new Set([...entities, ...relationshipNames(block)])
    const extra = [...named].filter((t) => !schemaTables.includes(t)).sort()
    expect(extra, `ERD names unknown tables: ${extra.join(', ')}`).toEqual([])
  })

  it('declares each entity once', () => {
    const dupes = entities.filter((t, i) => entities.indexOf(t) !== i)
    expect(dupes, `ERD declares tables twice: ${dupes.join(', ')}`).toEqual([])
  })
})

describe('ERD parsing helpers', () => {
  it('reads entities and rejects zero or several erDiagram blocks', () => {
    const md =
      '```mermaid\nerDiagram\n  a ||--o{ b : has\n  a {\n    uuid id PK\n  }\n```\n'
    expect(diagramEntities(erDiagramBlock(md))).toEqual(['a'])
    expect(() => erDiagramBlock('no diagram')).toThrow(/found 0/)
    expect(() => erDiagramBlock(md + md)).toThrow(/found 2/)
    // Other Mermaid diagrams are ignored.
    expect(() =>
      erDiagramBlock('```mermaid\nflowchart LR\n  a --> b\n```\n' + md),
    ).not.toThrow()
  })
})
