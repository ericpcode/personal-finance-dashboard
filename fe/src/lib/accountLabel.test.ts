import { describe, expect, it } from 'vitest'
import {
  accountLabel,
  accountParts,
  hasMask,
  startsWithInstitution,
} from './accountLabel.ts'

const label = (
  name: string,
  last4: string | null,
  institution?: string | null,
) => accountLabel({ institution, name, last4 })

describe('accountLabel: the basic form', () => {
  it('is "Institution, Name ••last4"', () => {
    expect(label('Example Checking', '1234', 'Acme Fake Bank')).toBe(
      'Acme Fake Bank, Example Checking ••1234',
    )
  })

  it('leaves out the mask when there is no last4', () => {
    expect(label('Example Checking', null, 'Acme Fake Bank')).toBe(
      'Acme Fake Bank, Example Checking',
    )
    expect(label('Example Checking', '', 'Acme Fake Bank')).toBe(
      'Acme Fake Bank, Example Checking',
    )
  })

  it('leaves out the institution when there is none, without a stray comma', () => {
    expect(label('Example Checking', '1234')).toBe('Example Checking ••1234')
    expect(label('Example Checking', '1234', null)).toBe(
      'Example Checking ••1234',
    )
    expect(label('Example Checking', '1234', '   ')).toBe(
      'Example Checking ••1234',
    )
  })

  it('is just the name when there is neither institution nor last4', () => {
    expect(label('Example Checking', null)).toBe('Example Checking')
  })

  it('trims stray spaces', () => {
    expect(label('  Example Checking ', '1234', ' Acme Fake Bank ')).toBe(
      'Acme Fake Bank, Example Checking ••1234',
    )
  })
})

describe('accountLabel: a name that already contains the mask', () => {
  it.each([
    ['Name **1234'],
    ['Name ...1234'],
    ['Name (1234)'],
    ['Name x1234'],
    ['Name ••1234'],
    ['Name #1234'],
    ['Name 1234'],
    ['1234 Name'],
  ])('does not add it again: %s', (name) => {
    expect(label(name, '1234', 'Acme Fake Bank')).toBe(
      `Acme Fake Bank, ${name}`,
    )
  })

  it('adds the mask when the digits are only part of a longer number', () => {
    expect(label('Card 12345', '1234', 'Acme Fake Bank')).toBe(
      'Acme Fake Bank, Card 12345 ••1234',
    )
    expect(label('Card 51234', '1234', 'Acme Fake Bank')).toBe(
      'Acme Fake Bank, Card 51234 ••1234',
    )
  })

  it('adds the mask when the name has different digits', () => {
    expect(label('Name **9999', '1234', 'Acme Fake Bank')).toBe(
      'Acme Fake Bank, Name **9999 ••1234',
    )
  })

  it('adds the mask to a name without one', () => {
    expect(label('Name', '1234', 'Acme Fake Bank')).toBe(
      'Acme Fake Bank, Name ••1234',
    )
  })

  it('does not look for a mask when there is no last4', () => {
    expect(label('Name **1234', null, 'Acme Fake Bank')).toBe(
      'Acme Fake Bank, Name **1234',
    )
  })

  it('never changes the stored name: the input is not modified', () => {
    const parts = {
      institution: 'Acme Fake Bank',
      name: 'Name **1234',
      last4: '1234',
    }
    accountLabel(parts)
    expect(parts).toEqual({
      institution: 'Acme Fake Bank',
      name: 'Name **1234',
      last4: '1234',
    })
  })
})

describe('accountLabel: a name that already starts with the institution', () => {
  it('leaves the institution off', () => {
    expect(label('Example Bank Credit Card', '1234', 'Example Bank')).toBe(
      'Example Bank Credit Card ••1234',
    )
  })

  it('ignores case', () => {
    expect(label('example bank credit card', '1234', 'Example Bank')).toBe(
      'example bank credit card ••1234',
    )
    expect(label('EXAMPLE BANK CREDIT CARD', '1234', 'example bank')).toBe(
      'EXAMPLE BANK CREDIT CARD ••1234',
    )
  })

  it('works when the name is exactly the institution', () => {
    expect(label('Example Bank', '1234', 'Example Bank')).toBe(
      'Example Bank ••1234',
    )
  })

  it('works when punctuation follows the institution', () => {
    expect(label('Example Bank - Savings', null, 'Example Bank')).toBe(
      'Example Bank - Savings',
    )
    expect(label('Example Bank: Card', null, 'Example Bank')).toBe(
      'Example Bank: Card',
    )
  })

  it('keeps the institution when the name only contains it later', () => {
    expect(label('My Example Bank Card', '1234', 'Example Bank')).toBe(
      'Example Bank, My Example Bank Card ••1234',
    )
  })

  it('keeps the institution when it is a prefix of a longer word', () => {
    expect(label('Examplebanking Card', '1234', 'Example')).toBe(
      'Example, Examplebanking Card ••1234',
    )
    expect(label('Examples Card', null, 'Example')).toBe(
      'Example, Examples Card',
    )
    expect(label('Example2 Card', null, 'Example')).toBe(
      'Example, Example2 Card',
    )
  })

  it('keeps the institution when nothing matches', () => {
    expect(label('Credit Card', '1234', 'Example Bank')).toBe(
      'Example Bank, Credit Card ••1234',
    )
  })

  it('treats regex characters in an institution name as plain text', () => {
    expect(label('A.B. Bank Card', null, 'A.B. Bank')).toBe('A.B. Bank Card')
    expect(label('AxBx Bank Card', null, 'A.B. Bank')).toBe(
      'A.B. Bank, AxBx Bank Card',
    )
    expect(label('(Fake) Card', null, '(Fake')).toBe('(Fake) Card')
  })

  it('handles both rules at once', () => {
    expect(label('Example Bank Card **1234', '1234', 'Example Bank')).toBe(
      'Example Bank Card **1234',
    )
  })
})

describe('the two helpers', () => {
  it('startsWithInstitution', () => {
    expect(startsWithInstitution('Robinhood Credit Card', 'Robinhood')).toBe(
      true,
    )
    expect(startsWithInstitution('Robinhoodie', 'Robinhood')).toBe(false)
    expect(startsWithInstitution('Card', '')).toBe(false)
  })
  it('hasMask', () => {
    expect(hasMask('Name **1234', '1234')).toBe(true)
    expect(hasMask('Name 12345', '1234')).toBe(false)
  })
})

describe('accountParts', () => {
  it('splits the label into the name line and the mask line', () => {
    expect(
      accountParts({
        institution: 'Test Bank',
        name: 'Checking',
        last4: '1111',
      }),
    ).toEqual({
      primary: 'Test Bank, Checking',
      mask: '••1111',
    })
  })

  it('leaves the institution off when the name starts with it', () => {
    expect(
      accountParts({ institution: 'Acme', name: 'Acme Card', last4: '2222' }),
    ).toEqual({
      primary: 'Acme Card',
      mask: '••2222',
    })
  })

  it('leaves the mask off with no last four, or when the name has it', () => {
    expect(
      accountParts({ institution: 'Acme', name: 'Card', last4: null }).mask,
    ).toBe('')
    expect(
      accountParts({ institution: 'Acme', name: 'Card 3333', last4: '3333' })
        .mask,
    ).toBe('')
  })

  it('the two lines joined by a space are the same text as accountLabel', () => {
    const cases = [
      { institution: 'Test Bank', name: 'Checking', last4: '1111' },
      { institution: 'Acme', name: 'Acme Card', last4: '2222' },
      { institution: null, name: 'Card', last4: '4444' },
      { institution: 'Acme', name: 'Card 3333', last4: '3333' },
      { institution: undefined, name: 'Only name', last4: null },
    ]
    for (const c of cases) {
      const { primary, mask } = accountParts(c)
      expect([primary, mask].filter(Boolean).join(' ')).toBe(accountLabel(c))
    }
  })
})
