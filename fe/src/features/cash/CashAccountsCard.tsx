import { useCash } from '@/api/queries.ts'
import type { Cash } from '@/api/schemas.ts'
import {
  CardEmpty,
  CardError,
  CardLoading,
  CardShell,
} from '@/features/overview/CardStates.tsx'
import { formatDate, formatMoney } from '@/lib/money.ts'
import { accountTypeLabel } from './cashText.ts'

type CashAccount = Cash['accounts'][number]

function AccountRow({ account }: { account: CashAccount }) {
  const details = [
    account.institution,
    accountTypeLabel(account.type),
    account.last4 ? `••${account.last4}` : null,
  ].filter(Boolean)
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
      <div className="min-w-0">
        <p className="font-medium break-words">{account.name}</p>
        <p className="text-xs text-muted-foreground">{details.join(' · ')}</p>
        <p className="text-xs text-muted-foreground">
          {account.first_transaction_date
            ? `Transactions from ${formatDate(account.first_transaction_date)}`
            : 'No transactions yet'}
        </p>
      </div>
      <div className="ml-auto text-right">
        <p className="money">{formatMoney(account.balance)}</p>
        <p className="text-xs text-muted-foreground">
          Balance as of {formatDate(account.as_of)}
        </p>
        {account.stale && (
          <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
            Older than the latest balance
          </p>
        )}
      </div>
    </li>
  )
}

function Loaded({ data }: { data: Cash }) {
  if (data.accounts.length === 0) {
    return <CardEmpty>No checking or savings accounts yet.</CardEmpty>
  }
  return (
    <>
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Total cash
      </p>
      <p className="money text-3xl font-semibold tracking-tight">
        {formatMoney(data.cash)}
      </p>
      {data.as_of && (
        <p className="mt-1 text-sm text-muted-foreground">
          As of {formatDate(data.as_of)}. Checking and savings, the same total
          as Cash on the Overview.
        </p>
      )}
      <ul aria-label="Cash accounts" className="mt-4 divide-y border-t">
        {data.accounts.map((account) => (
          <AccountRow key={account.id} account={account} />
        ))}
      </ul>
    </>
  )
}

export function CashAccountsCard() {
  const query = useCash()

  let body
  if (query.isPending) {
    body = <CardLoading label="Loading cash accounts" height={160} />
  } else if (query.isError) {
    body = (
      <CardError
        what="Cash accounts"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  } else if (query.data.as_of === null) {
    body = (
      <CardEmpty>No balances yet. They appear after the first sync.</CardEmpty>
    )
  } else {
    body = <Loaded data={query.data} />
  }

  return (
    <CardShell
      id="cash-accounts-title"
      title="Cash accounts"
      description="Checking and savings balances, available now."
    >
      {body}
    </CardShell>
  )
}
