/**
 * Set or clear the payment due day (1-31) of one credit card account.
 * Run by the owner through scripts/accountDueDay.ts. Every result is a fixed
 * code: no ids, names, amounts or the day itself are ever echoed.
 */
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { accounts } from '../db/schema.js'
import { isValidDueDay } from '../finance/dueDate.js'

export const USAGE = 'Usage: account:due-day <account-uuid> <1-31|clear>'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type DueDayRequest = { accountId: string; day: number | null }

export type DueDayResult =
  'set' | 'cleared' | 'no_such_account' | 'not_a_credit_card'

/** Parse the two arguments; null if they are not a UUID and 1-31 or "clear". */
export function parseDueDayArgs(args: string[]): DueDayRequest | null {
  if (args.length !== 2) return null
  const [accountId, rawDay] = args as [string, string]
  if (!UUID.test(accountId)) return null
  if (rawDay === 'clear') return { accountId, day: null }
  // Plain digits only: no sign, decimal, leading zero, space or exponent.
  if (!/^[1-9][0-9]?$/.test(rawDay)) return null
  const day = Number(rawDay)
  return isValidDueDay(day) ? { accountId, day } : null
}

export async function setDueDay(
  db: Pick<Database, 'select' | 'update'>,
  { accountId, day }: DueDayRequest,
): Promise<DueDayResult> {
  const found = await db
    .select({ type: accounts.type })
    .from(accounts)
    .where(eq(accounts.id, accountId))
  if (found.length === 0) return 'no_such_account'
  if (found[0]?.type !== 'credit') return 'not_a_credit_card'
  await db
    .update(accounts)
    .set({ paymentDueDay: day, updatedAt: new Date() })
    .where(and(eq(accounts.id, accountId), eq(accounts.type, 'credit')))
  return day === null ? 'cleared' : 'set'
}

export function describeResult(result: DueDayResult): string {
  switch (result) {
    case 'set':
      return 'Updated 1 account (due day set)'
    case 'cleared':
      return 'Updated 1 account (due day cleared)'
    case 'no_such_account':
      return 'No account matches that id'
    case 'not_a_credit_card':
      return 'That account is not a credit card'
  }
}
