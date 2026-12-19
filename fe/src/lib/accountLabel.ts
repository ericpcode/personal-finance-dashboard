/**
 * The one way an account is written on screen: "Institution, Name ••1234".
 *
 * Display only. It never changes stored data, so what the bank (or the owner's
 * nickname) provided stays as it is in the database and the API. It only
 * avoids saying the same thing twice:
 *
 * - If the name already starts with the institution ("Robinhood Credit Card"
 *   under "Robinhood"), the institution is left off. The match ignores case
 *   and must end on a word boundary, so "Robinhoodie" does not match
 *   "Robinhood", and a name that merely contains the institution later does
 *   not either.
 * - If the name already contains the last four digits as a standalone run of
 *   digits ("Name **1234"), the ••1234 mask is not added again.
 * - No last four digits means no mask, and no institution means no prefix.
 */

type AccountLabelParts = {
  /** The institution's name (not an id). */
  institution?: string | null
  /** The account's display name (a nickname, or else the bank's name). */
  name: string
  last4?: string | null
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** True if `name` begins with `institution`, ignoring case, on a word boundary. */
export function startsWithInstitution(
  name: string,
  institution: string,
): boolean {
  const prefix = institution.trim()
  if (!prefix) return false
  return new RegExp(`^${escapeRegExp(prefix)}(?![\\p{L}\\p{N}_])`, 'iu').test(
    name.trim(),
  )
}

/** True if `name` already shows these four digits, as a run of exactly four. */
export function hasMask(name: string, last4: string): boolean {
  return new RegExp(`(?<![0-9])${escapeRegExp(last4)}(?![0-9])`).test(name)
}

/**
 * The same label in two parts for a two-line cell: the institution and name
 * on the first line, the ••1234 mask (or "") on the second.
 */
export function accountParts({ institution, name, last4 }: AccountLabelParts): {
  primary: string
  mask: string
} {
  const trimmedName = name.trim()
  const trimmedInstitution = institution?.trim() ?? ''
  const prefix =
    trimmedInstitution &&
    !startsWithInstitution(trimmedName, trimmedInstitution)
      ? trimmedInstitution
      : ''
  const primary = prefix
    ? trimmedName
      ? `${prefix}, ${trimmedName}`
      : prefix
    : trimmedName
  return {
    primary,
    mask: last4 && !hasMask(trimmedName, last4) ? `••${last4}` : '',
  }
}

export function accountLabel({
  institution,
  name,
  last4,
}: AccountLabelParts): string {
  const trimmedName = name.trim()
  const trimmedInstitution = institution?.trim() ?? ''
  const prefix =
    trimmedInstitution &&
    !startsWithInstitution(trimmedName, trimmedInstitution)
      ? trimmedInstitution
      : ''
  const mask = last4 && !hasMask(trimmedName, last4) ? ` ••${last4}` : ''
  const body = `${trimmedName}${mask}`
  return prefix ? (body ? `${prefix}, ${body}` : prefix) : body
}
