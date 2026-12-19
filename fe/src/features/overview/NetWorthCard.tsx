import { useNetWorth } from '@/api/queries.ts'
import type { NetWorth, NetWorthAccount } from '@/api/schemas.ts'
import { Button } from '@/components/ui/button.tsx'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card.tsx'
import { Skeleton } from '@/components/ui/skeleton.tsx'
import {
  formatDate,
  formatMoney,
  isNegativeMoney,
  isZeroMoney,
} from '@/lib/money.ts'
import { ErrorDetail } from './ErrorDetail.tsx'
import { errorMessage } from './errorMessage.ts'

function Row({
  label,
  hint,
  value,
  strong,
  part,
}: {
  label: string
  hint?: string
  value: string
  strong?: boolean
  /** A part of the row above it: indented and lighter. */
  part?: boolean
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-4 py-2 ${part ? 'pl-4' : ''}`}
    >
      <dt className={`text-sm ${part ? 'text-muted-foreground' : ''}`}>
        <span className={strong ? 'font-medium' : undefined}>{label}</span>
        {hint && (
          <span className="block text-xs text-muted-foreground">{hint}</span>
        )}
      </dt>
      <dd className={`money text-right ${strong ? 'font-semibold' : ''}`}>
        {formatMoney(value)}
      </dd>
    </div>
  )
}

/** What the credit card row says under its name: the date, or that there are none. */
function cardHint(data: NetWorth): string {
  if (data.credit_card_as_of === null) return 'No credit cards'
  const asOf = `Current balance as of ${formatDate(data.credit_card_as_of)}`
  return isNegativeMoney(data.credit_card_owed)
    ? `You have a net credit. ${asOf}`
    : asOf
}

/** Due within this many days (or today) gets the "soon" style. */
const DUE_SOON_DAYS = 7

function dueText(account: NetWorthAccount): string {
  if (account.next_due_date === null || account.days_until_due === null) {
    return ''
  }
  const date = formatDate(account.next_due_date)
  const days = account.days_until_due
  if (days === 0) return `Due today, ${date}`
  return `Due ${date} (in ${days} ${days === 1 ? 'day' : 'days'})`
}

/** One credit card: where it is, what is owed, and when the payment is due. */
function CardItem({ account }: { account: NetWorthAccount }) {
  const owed = account.owed ?? '0.00'
  const credit = isNegativeMoney(owed)
  const due = dueText(account)
  const soon =
    account.days_until_due !== null && account.days_until_due <= DUE_SOON_DAYS
  return (
    <li className="flex items-baseline justify-between gap-4 py-2 pl-4 text-sm">
      <div>
        <p className="text-muted-foreground">{account.name}</p>
        <p className="text-xs text-muted-foreground">
          {account.institution}
          {account.last4 ? ` ••${account.last4}` : ''}
        </p>
        {due ? (
          <p
            className={`text-xs ${soon ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}
            data-due-soon={soon ? 'true' : undefined}
          >
            {soon && <span aria-hidden="true">! </span>}
            {due}
          </p>
        ) : (
          // Only a card that owes something and has no day set gets the hint.
          !isZeroMoney(owed) &&
          !credit && (
            <p className="text-xs text-muted-foreground">No due date set</p>
          )
        )}
      </div>
      <p className="money text-right">
        {formatMoney(owed)}
        {credit && <span className="text-xs"> credit</span>}
      </p>
    </li>
  )
}

function Loaded({ data }: { data: NetWorth }) {
  const cards = data.accounts.filter((a) => a.type === 'credit')
  const stale = data.accounts.some((account) => account.stale)
  return (
    <>
      <p className="money text-4xl font-semibold tracking-tight">
        {formatMoney(data.net_worth)}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {data.as_of ? `As of ${formatDate(data.as_of)}` : ''}
      </p>
      {stale && (
        <p className="mt-2 text-xs text-muted-foreground">
          Some account balances are older than the latest one shown.
        </p>
      )}

      <div
        className="mt-6 grid gap-4 sm:grid-cols-2"
        role="group"
        aria-label="Liquid and retirement"
      >
        <div className="rounded-md border p-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Liquid
          </p>
          <p className="money mt-1 text-2xl font-semibold">
            {formatMoney(data.liquid_assets)}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Cash {formatMoney(data.cash)} available now, plus{' '}
            {formatMoney(data.investments_liquid)} in brokerage and crypto.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Brokerage and crypto can be sold, but it takes time and prices move,
            so they are not the same as cash.
          </p>
        </div>
        <div className="rounded-md border p-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Retirement
          </p>
          <p className="money mt-1 text-2xl font-semibold">
            {formatMoney(data.investments_retirement)}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            401(k), IRA, Roth and similar accounts.
          </p>
        </div>
      </div>

      <dl className="mt-6 grid gap-x-12 gap-y-4 md:grid-cols-2">
        <div className="divide-y">
          <h3 className="pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Assets
          </h3>
          <Row
            label="Cash"
            hint="Checking and savings, available now"
            value={data.cash}
          />
          <Row
            label="Investments"
            hint="All investment accounts, in the parts below"
            value={data.investments}
          />
          <Row
            part
            label="Liquid investments"
            hint="Brokerage and crypto: can be sold, not instant cash"
            value={data.investments_liquid}
          />
          <Row
            part
            label="Retirement"
            hint="401(k), IRA, Roth and similar"
            value={data.investments_retirement}
          />
          {!isZeroMoney(data.investments_other) && (
            <Row
              part
              label="Other investments"
              hint="HSA, 529, annuities, and accounts of an unrecognised kind"
              value={data.investments_other}
            />
          )}
          <Row label="Total assets" value={data.total_assets} strong />
        </div>
        <div className="divide-y">
          <h3 className="pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Debt and liquidity
          </h3>
          <Row
            label={
              isNegativeMoney(data.credit_card_owed)
                ? 'Credit card balance (overpaid)'
                : 'Credit card balance owed'
            }
            hint={cardHint(data)}
            value={data.credit_card_owed}
          />
          {cards.length > 0 && (
            <ul aria-label="Credit cards" className="divide-y">
              {cards.map((account) => (
                <CardItem key={account.id} account={account} />
              ))}
            </ul>
          )}
          {!isZeroMoney(data.loan_owed) && (
            <Row
              label="Loans owed"
              hint="Mortgage, car, student and other loans"
              value={data.loan_owed}
            />
          )}
          <Row
            label="Cash after debt"
            hint="Cash minus credit debt"
            value={data.liquid}
            strong
          />
        </div>
      </dl>
    </>
  )
}

export function NetWorthCard() {
  const query = useNetWorth()

  let body
  if (query.isPending) {
    // Placeholder bars only: no digits, so nothing can flash as zero.
    body = (
      <div role="status" aria-label="Loading net worth" aria-busy="true">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="mt-3 h-4 w-32" />
        <div className="mt-6 grid gap-3 md:grid-cols-2">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      </div>
    )
  } else if (query.isError) {
    body = (
      <div role="alert" className="space-y-3">
        <div className="space-y-1">
          <p className="text-sm">{errorMessage(query.error, 'Net worth')}</p>
          <ErrorDetail error={query.error} />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  } else if (query.data.as_of === null) {
    body = (
      <p className="text-sm text-muted-foreground">
        No balances yet. They appear after the first sync.
      </p>
    )
  } else {
    body = <Loaded data={query.data} />
  }

  return (
    <Card aria-labelledby="net-worth-title" role="region">
      <CardHeader>
        <CardTitle id="net-worth-title" className="text-base">
          Net worth
        </CardTitle>
        <CardDescription>
          Everything you own minus what you owe.
        </CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  )
}
