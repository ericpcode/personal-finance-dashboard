/**
 * Display text for a category name. Display only: the stored name, the id and
 * the value sent to the API never change.
 *
 * Plaid categories are stored as raw codes in capitals
 * ("PERSONAL_CARE_HAIR_AND_BEAUTY"). Those become "Personal care · Hair and
 * beauty". A name that is already readable ("Dining", "Food and Drink")
 * passes through unchanged (only trimmed).
 *
 * A transaction row carries just the name, not its parent, so the split
 * between the primary category and the detail uses this closed list of
 * Plaid's primary categories (longest match wins). A code that starts with
 * none of them falls back to Title Case of the whole code.
 *
 * Plaid often repeats the primary's own words in the detail
 * (TRANSFER_OUT_TRANSFER_OUT_FROM_APPS, TRANSFER_IN_OTHER_TRANSFER_IN). Two
 * closed rules drop that echo, applied to the detail until neither fits:
 *   1. it starts with the primary's whole phrase: drop that phrase;
 *   2. it ends with the primary's whole phrase: drop that phrase.
 * Only the whole phrase counts ("TRANSFER_IN_ACCOUNT_TRANSFER" keeps
 * "Account transfer": "transfer" alone is not "transfer in"), and a rule is
 * skipped if it would leave nothing, so the text is never lost.
 */

const PLAID_PRIMARIES = [
  'INCOME',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'LOAN_PAYMENTS',
  'BANK_FEES',
  'ENTERTAINMENT',
  'FOOD_AND_DRINK',
  'GENERAL_MERCHANDISE',
  'HOME_IMPROVEMENT',
  'MEDICAL',
  'PERSONAL_CARE',
  'GENERAL_SERVICES',
  'GOVERNMENT_AND_NON_PROFIT',
  'TRANSPORTATION',
  'TRAVEL',
  'RENT_AND_UTILITIES',
] as const

/** Capitals, digits and underscores, with a letter: the shape of a raw code. */
const RAW_CODE = /^[A-Z0-9_]*[A-Z][A-Z0-9_]*$/

const words = (code: string) => code.split('_').filter(Boolean)

/** "HAIR_AND_BEAUTY" -> "Hair and beauty". */
function sentenceCase(code: string): string {
  const text = words(code).join(' ').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** "SOME_UNKNOWN_CODE" -> "Some Unknown Code". */
function titleCase(code: string): string {
  return words(code)
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ')
}

/** The detail's words with the primary's own phrase removed at either end. */
function withoutEcho(primary: string, detail: string[]): string[] {
  const phrase = words(primary)
  const startsWith = (w: string[]) => phrase.every((word, i) => w[i] === word)
  const endsWith = (w: string[]) =>
    phrase.every((word, i) => w[w.length - phrase.length + i] === word)
  let rest = detail
  for (;;) {
    // Each rule needs words left over, so nothing is ever dropped to empty.
    if (rest.length > phrase.length && startsWith(rest)) {
      rest = rest.slice(phrase.length)
    } else if (rest.length > phrase.length && endsWith(rest)) {
      rest = rest.slice(0, rest.length - phrase.length)
    } else {
      return rest
    }
  }
}

export function categoryLabel(name: string | null | undefined): string {
  const text = (name ?? '').trim()
  if (!text || !RAW_CODE.test(text)) return text

  const primary = PLAID_PRIMARIES.filter(
    (p) => text === p || text.startsWith(`${p}_`),
  ).reduce<string | null>(
    (best, p) => (best === null || p.length > best.length ? p : best),
    null,
  )
  if (primary === null) return titleCase(text)
  const detail = withoutEcho(primary, words(text.slice(primary.length + 1)))
  return detail.length === 0
    ? sentenceCase(primary)
    : `${sentenceCase(primary)} · ${sentenceCase(detail.join('_'))}`
}
