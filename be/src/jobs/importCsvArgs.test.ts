import { describe, expect, it } from 'vitest'
import { parseArgs } from './importCsvArgs.js'

const ID = '00000000-0000-4000-8000-000000000001'

describe('parseArgs', () => {
  it('reads a file and an account id; dry run by default', () => {
    expect(parseArgs(['file.csv', ID])).toEqual({
      file: 'file.csv',
      accountId: ID,
      apply: false,
      backfillCategories: false,
      cutoff: undefined,
    })
  })

  it('reads --backfill-categories, with or without --apply', () => {
    expect(
      parseArgs(['f.csv', ID, '--backfill-categories'])?.backfillCategories,
    ).toBe(true)
    expect(
      parseArgs(['--apply', 'f.csv', ID, '--backfill-categories']),
    ).toMatchObject({ apply: true, backfillCategories: true })
  })

  it('reads --apply and --cutoff in any order', () => {
    expect(
      parseArgs(['--apply', 'f.csv', ID, '--cutoff', '2026-04-10']),
    ).toEqual({
      file: 'f.csv',
      accountId: ID,
      apply: true,
      backfillCategories: false,
      cutoff: '2026-04-10',
    })
    expect(parseArgs(['f.csv', '--cutoff', '2026-04-10', ID])?.cutoff).toBe(
      '2026-04-10',
    )
  })

  it.each([
    [[]],
    [['f.csv']],
    [['f.csv', 'not-a-uuid']],
    [['f.csv', ID, 'extra']],
    [['f.csv', ID, '--apply', '--apply']],
    [['f.csv', ID, '--cutoff']],
    [['f.csv', ID, '--cutoff', '2026-02-30']],
    [['f.csv', ID, '--cutoff', '04/10/2026']],
    [['f.csv', ID, '--cutoff', '2026-04-10', '--cutoff', '2026-04-09']],
    [['f.csv', ID, '--force']],
    [['f.csv', ID, '--backfill-categories', '--backfill-categories']],
    [['f.csv', ID, '--backfill-categories=1']],
    [['f.csv', ID, '--apply=true']],
    [['', ID]],
  ])('refuses %j', (argv) => {
    expect(parseArgs(argv as string[])).toBeNull()
  })
})
