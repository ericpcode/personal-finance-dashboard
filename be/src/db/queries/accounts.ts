import { sql } from 'drizzle-orm'
import {
  bucketForAccountType,
  type NetWorthBucket,
} from '../../finance/netWorth.js'
import { accountDisplayName } from './accountName.js'
import { type Db, rows } from './run.js'

type AccountRow = {
  id: string
  /** The display name: the nickname if set, else the bank's name. */
  name: string
  /** The bank-provided name, as the sync stored it. */
  bank_name: string
  type: string
  institution: string
  last4: string | null
  is_active: boolean
  balance: string | null
  balance_as_of: string | null
}

export interface AccountItem extends Omit<AccountRow, 'type'> {
  type: string
  /** Where the account counts in net worth. */
  bucket: NetWorthBucket
}

/**
 * Accounts with their latest balance snapshot (null if there is none yet).
 * Inactive accounts are left out unless asked for. `name` is the display
 * name (nickname if set) and `bank_name` the original. Only last4 is ever
 * returned, never a full account number.
 */
export async function listAccounts(
  db: Db,
  options: { includeInactive: boolean },
): Promise<AccountItem[]> {
  const result = await rows<AccountRow>(
    db,
    sql`
      select a.id, ${accountDisplayName} as name, a.name as bank_name,
             a.type::text as type, i.name as institution,
             a.last4, a.is_active,
             s.balance::text as balance, s.date::text as balance_as_of
      from accounts a
      join institutions i on i.id = a.institution_id
      left join lateral (
        select balance, date from balance_snapshots
        where account_id = a.id
        order by date desc
        limit 1
      ) s on true
      where (${options.includeInactive}::boolean or a.is_active)
      order by i.name, ${accountDisplayName}, a.name, a.id`,
  )
  return result.map((r) => ({ ...r, bucket: bucketForAccountType(r.type) }))
}
