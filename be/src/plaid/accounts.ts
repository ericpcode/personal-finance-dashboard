/**
 * Account upserts shared by the accounts step (sync.ts) and the investments
 * steps (investments.ts), so every path uses the same type/subtype mapping.
 */
import { eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.js'
import { accounts } from '../db/schema.js'
import { lastFour, mapAccountType } from './mapping.js'

/** The fields of a Plaid account (AccountBase or InvestmentAccount) we use. */
export interface PlaidAccountLike {
  account_id: string
  name: string
  mask?: string | null
  type: string
  subtype?: string | null
}

/**
 * Insert or update an account under the item's institution, matched by
 * plaid_account_id. Unchanged rows are left alone so a re-run changes
 * nothing. The caller must have checked the institution is a Plaid one.
 */
export async function upsertPlaidAccount(
  db: Pick<Database, 'insert'>,
  institutionId: string,
  a: PlaidAccountLike,
): Promise<void> {
  await db
    .insert(accounts)
    .values({
      institutionId,
      plaidAccountId: a.account_id,
      name: a.name,
      type: mapAccountType(a.type, a.subtype),
      last4: lastFour(a.mask),
    })
    .onConflictDoUpdate({
      target: accounts.plaidAccountId,
      set: {
        name: sql`excluded.name`,
        type: sql`excluded.type`,
        last4: sql`excluded.last4`,
        isActive: true,
        updatedAt: new Date(),
      },
      setWhere: sql`${accounts.name} is distinct from excluded.name
        or ${accounts.type} is distinct from excluded.type
        or ${accounts.last4} is distinct from excluded.last4
        or ${accounts.isActive} is distinct from true`,
    })
}

/**
 * What kind of account this was, for output. Only the Plaid type and subtype
 * are ever printed, never the key, which is the Plaid account ID and exists
 * only so callers can count each account once.
 */
export interface AccountKind {
  key: string
  type: string
  subtype: string
}

/** Plaid enum values only; anything odd prints as "unknown". */
function safeLabel(value: string | null | undefined): string {
  return value && /^[a-z0-9][a-z0-9 _-]{0,39}$/i.test(value)
    ? value.toLowerCase()
    : 'unknown'
}

export function accountKind(
  key: string,
  type: string | null | undefined,
  subtype: string | null | undefined,
): AccountKind {
  return { key, type: safeLabel(type), subtype: safeLabel(subtype) }
}

/** "investment/brokerage, other/unknown" for a list of kinds. */
export function describeKinds(kinds: AccountKind[]): string {
  return kinds.map((k) => `${k.type}/${k.subtype}`).join(', ')
}

export interface ResolvedAccounts {
  /** plaid_account_id -> our accounts.id, for every usable response account */
  resolved: Map<string, string>
  created: AccountKind[]
  skipped: AccountKind[]
}

/**
 * Find or create our account for each account an investments response lists.
 * Known accounts (in `known`) are used as is. Others are looked up by
 * plaid_account_id; if there's no row, one is created from the response under
 * the item's institution, with the same mapping as /accounts/get. An account
 * that can't be used (it belongs to another institution, or the insert
 * fails) is skipped on its own without affecting the rest.
 */
export async function resolveResponseAccounts(args: {
  db: Database
  institutionId: string
  institutionSource: 'plaid' | 'manual'
  responseAccounts: PlaidAccountLike[]
  known: Map<string, string>
}): Promise<ResolvedAccounts> {
  const { db, institutionId, institutionSource, responseAccounts, known } = args
  const out: ResolvedAccounts = {
    resolved: new Map(),
    created: [],
    skipped: [],
  }

  for (const a of responseAccounts) {
    const knownId = known.get(a.account_id)
    if (knownId) {
      out.resolved.set(a.account_id, knownId)
      continue
    }
    const kind = accountKind(a.account_id, a.type, a.subtype)
    try {
      const [existing] = await db
        .select({ id: accounts.id, institutionId: accounts.institutionId })
        .from(accounts)
        .where(eq(accounts.plaidAccountId, a.account_id))
      if (existing) {
        // Another institution's account is not ours to use.
        if (existing.institutionId === institutionId) {
          out.resolved.set(a.account_id, existing.id)
        } else {
          out.skipped.push(kind)
        }
        continue
      }
      // plaid_account_id belongs only under Plaid institutions.
      if (institutionSource !== 'plaid') {
        out.skipped.push(kind)
        continue
      }
      await upsertPlaidAccount(db, institutionId, a)
      const [created] = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.plaidAccountId, a.account_id))
      if (!created) throw new Error('account not found after insert')
      out.resolved.set(a.account_id, created.id)
      out.created.push(kind)
    } catch {
      // Driver errors can echo values: report the account by kind only.
      out.skipped.push(kind)
    }
  }
  return out
}
