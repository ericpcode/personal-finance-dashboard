import { describe, expect, it } from 'vitest'
import {
  ERROR_STATUS_CODES,
  INVESTMENTS_ALERT_CODES,
  SKIP_PRODUCT_CODES,
} from './errors.js'
import {
  createDiag,
  formatDiagnostics,
  HOLDING_DROP_REASONS,
  seedAccounts,
  statsFor,
  TRADE_DROP_REASONS,
} from './investmentsDiagnostics.js'

const POSITION = { n: 2, of: 3 }

describe('closed lists', () => {
  it('holdings and trades have fixed drop reasons', () => {
    expect(HOLDING_DROP_REASONS).toEqual([
      'no_quantity',
      'account_not_listed',
      'account_skipped',
    ])
    expect(TRADE_DROP_REASONS).toEqual(['no_amount', 'account_skipped'])
  })

  it('statsFor starts every reason at zero', () => {
    const stats = statsFor(createDiag(), 'key', 'investment', 'ira')
    expect(Object.keys(stats.holdingsDropped)).toEqual([
      ...HOLDING_DROP_REASONS,
    ])
    expect(Object.keys(stats.tradesDropped)).toEqual([...TRADE_DROP_REASONS])
    expect(Object.values(stats.holdingsDropped).every((n) => n === 0)).toBe(
      true,
    )
  })
})

describe('statsFor and seedAccounts', () => {
  it('keeps the first position and type for a key', () => {
    const diag = createDiag()
    seedAccounts(diag, [
      { account_id: 'a', type: 'depository', subtype: 'checking' },
      { account_id: 'b', type: 'investment', subtype: 'ira' },
    ])
    statsFor(diag, 'a', 'investment', 'ira')
    expect([...diag.accounts.keys()]).toEqual(['a', 'b'])
    expect(diag.accounts.get('a')?.type).toBe('depository')
    expect(diag.accounts.get('b')?.investmentType).toBe(true)
  })

  it('reduces odd labels to "unknown"', () => {
    const stats = statsFor(createDiag(), 'k', 'Bad Type!', 'x'.repeat(80))
    expect([stats.type, stats.subtype]).toEqual(['unknown', 'unknown'])
    expect(stats.investmentType).toBe(false)
  })
})

describe('formatDiagnostics', () => {
  it('says when investments were not requested', () => {
    expect(formatDiagnostics(createDiag(), POSITION)).toEqual([
      'Investments item 2 of 3: not requested (NOT_IN_PRODUCTS)',
    ])
  })

  function requested() {
    const diag = createDiag()
    diag.requested = true
    return diag
  }

  it('prints a code for a failed or skipped call, and no account lines when both failed', () => {
    const diag = requested()
    seedAccounts(diag, [
      { account_id: 'a', type: 'investment', subtype: 'ira' },
    ])
    diag.holdings = { kind: 'failed', code: 'ADDITIONAL_CONSENT_REQUIRED' }
    diag.trades = { kind: 'skipped', code: 'PRODUCT_NOT_READY' }
    expect(formatDiagnostics(diag, POSITION)).toEqual([
      'Investments item 2 of 3: holdings failed (ADDITIONAL_CONSENT_REQUIRED)',
      'Investments item 2 of 3: trades skipped (PRODUCT_NOT_READY)',
    ])
  })

  it('leaves out the part of a call that did not finish', () => {
    const diag = requested()
    seedAccounts(diag, [
      { account_id: 'a', type: 'investment', subtype: 'ira' },
    ])
    diag.holdings = { kind: 'failed', code: 'INTERNAL_SERVER_ERROR' }
    diag.trades = { kind: 'ok' }
    const lines = formatDiagnostics(diag, POSITION)
    expect(lines).toEqual([
      'Investments item 2 of 3: holdings failed (INTERNAL_SERVER_ERROR)',
      'Investments item 2 of 3, account 1 of 1 (investment/ira): trades not requested',
    ])
  })

  it('numbers accounts by position in the whole list and hides non-investment ones', () => {
    const diag = requested()
    seedAccounts(diag, [
      { account_id: 'c', type: 'credit', subtype: 'credit card' },
      { account_id: 'b', type: 'brokerage', subtype: 'ira' },
    ])
    diag.holdings = { kind: 'ok' }
    diag.securitiesReturned = 0
    const lines = formatDiagnostics(diag, POSITION)
    expect(lines).toEqual([
      'Investments item 2 of 3: securities returned 0',
      'Investments item 2 of 3, account 2 of 2 (brokerage/ira): not in holdings response',
    ])
  })

  it('lists drop reasons with their counts, only the non-zero ones', () => {
    const diag = requested()
    const s = statsFor(diag, 'a', 'investment', 'roth')
    s.listedByHoldings = true
    s.holdingsReturned = 7
    s.holdingsMapped = 4
    s.holdingsDropped.no_quantity = 2
    s.holdingsDropped.account_skipped = 1
    s.securities = 5
    diag.holdings = { kind: 'ok' }
    diag.securitiesReturned = 9
    expect(formatDiagnostics(diag, POSITION)[1]).toBe(
      'Investments item 2 of 3, account 1 of 1 (investment/roth): holdings returned 7, mapped 4, dropped 3 (no_quantity 2, account_skipped 1); securities 5',
    )
  })

  it('every line is made of fixed words, numbers, and enum labels only', () => {
    const diag = requested()
    seedAccounts(diag, [
      { account_id: 'secret-id-123', type: 'investment', subtype: 'ira' },
    ])
    statsFor(
      diag,
      'another-secret-id',
      'Name With Spaces!',
      null,
    ).listedByHoldings = true
    diag.holdings = { kind: 'ok' }
    diag.trades = { kind: 'ok' }
    diag.securitiesReturned = 3
    const text = formatDiagnostics(diag, POSITION).join('\n')
    expect(text).not.toMatch(/secret|Spaces/)
    expect(text).toMatch(/\(unknown\/unknown\)/)
  })
})

describe('INVESTMENTS_ALERT_CODES', () => {
  it('is ADDITIONAL_CONSENT_REQUIRED plus the persistent item errors', () => {
    expect([...INVESTMENTS_ALERT_CODES].sort()).toEqual(
      ['ADDITIONAL_CONSENT_REQUIRED', ...ERROR_STATUS_CODES].sort(),
    )
  })

  it('never includes the normal skip codes', () => {
    for (const code of SKIP_PRODUCT_CODES) {
      expect(INVESTMENTS_ALERT_CODES.has(code)).toBe(false)
    }
  })
})
