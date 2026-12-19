import { useAccounts, useHoldings } from '@/api/queries.ts'
import type { AccountsResponse } from '@/api/schemas.ts'
import {
  CardEmpty,
  CardError,
  CardLoading,
  CardShell,
} from '@/features/overview/CardStates.tsx'
import { accountLabel } from '@/lib/accountLabel.ts'
import { formatMoney } from '@/lib/money.ts'
import { HoldingsChart } from './HoldingsChart.tsx'
import { HoldingsGroup } from './HoldingsGroup.tsx'
import { selectTopHoldings, type HoldingsAccount } from './topHoldings.ts'

type ApiAccount = AccountsResponse['accounts'][number]

export function HoldingsPage() {
  const holdings = useHoldings()
  // Only for the last four digits and the balance. If it fails, the page still
  // works with a plainer label and no balance.
  const accounts = useAccounts()
  const byId = new Map<string, ApiAccount>(
    (accounts.data?.accounts ?? []).map((a) => [a.id, a]),
  )

  const labelFor = (a: HoldingsAccount) =>
    accountLabel({
      institution: a.institution,
      name: a.account_name,
      last4: byId.get(a.account_id)?.last4,
    })

  let body
  if (holdings.isPending) {
    body = (
      <>
        <CardShell id="holdings-loading" title="Largest holdings">
          <CardLoading label="Loading holdings" height={256} />
        </CardShell>
      </>
    )
  } else if (holdings.isError) {
    body = (
      <CardShell id="holdings-error" title="Holdings">
        <CardError
          what="Holdings"
          error={holdings.error}
          onRetry={() => void holdings.refetch()}
        />
      </CardShell>
    )
  } else if (holdings.data.accounts.length === 0) {
    body = (
      <CardShell id="holdings-empty" title="Holdings">
        <CardEmpty>
          No holdings yet. They appear after the first investments sync.
        </CardEmpty>
      </CardShell>
    )
  } else {
    const data = holdings.data
    const top = selectTopHoldings(data.accounts, labelFor)
    const anyBalance = data.accounts.some(
      (a) => byId.get(a.account_id)?.balance != null,
    )
    body = (
      <>
        <p className="text-sm">
          Total holdings value{' '}
          <span className="money font-semibold">
            {formatMoney(data.total_market_value)}
          </span>
        </p>
        <p className="text-xs text-muted-foreground">
          Brokerage, crypto, and retirement accounts are all here. They are not
          cash: selling takes time and prices move. Positions with no price are
          left out of the values.
        </p>
        {top.rows.length > 0 && (
          <CardShell id="holdings-chart-title" title="Largest holdings">
            <HoldingsChart top={top} />
          </CardShell>
        )}
        {data.accounts.map((account) => {
          const found = byId.get(account.account_id)
          return (
            <HoldingsGroup
              key={account.account_id}
              account={account}
              label={labelFor(account)}
              balance={
                found?.balance != null
                  ? { amount: found.balance, asOf: found.balance_as_of }
                  : null
              }
            />
          )
        })}
        {anyBalance && (
          <p className="text-xs text-muted-foreground">
            An account’s balance can be higher than its holdings value:
            brokerage cash is part of the balance but not of the holdings.
          </p>
        )}
      </>
    )
  }

  return (
    <section aria-labelledby="holdings-title" className="space-y-4">
      <h1 id="holdings-title" className="text-2xl font-semibold">
        Holdings
      </h1>
      {body}
    </section>
  )
}
