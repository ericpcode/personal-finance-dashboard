import { useCash } from '@/api/queries.ts'
import type { Cash, CashBill } from '@/api/schemas.ts'
import {
  CardEmpty,
  CardError,
  CardLoading,
  CardShell,
} from '@/features/overview/CardStates.tsx'
import { formatMoney, isNegativeMoney } from '@/lib/money.ts'
import { DUE_SOON_DAYS, dueText } from './cashText.ts'

function Figure({
  label,
  value,
  strong,
  note,
}: {
  label: string
  value: string
  strong?: boolean
  note?: string
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-sm">
        <span className={strong ? 'font-medium' : undefined}>{label}</span>
        {note && (
          <span className="block text-xs text-muted-foreground">{note}</span>
        )}
      </dt>
      <dd className={`money text-right ${strong ? 'font-semibold' : ''}`}>
        {formatMoney(value)}
      </dd>
    </div>
  )
}

function BillRow({ bill }: { bill: CashBill }) {
  const soon =
    bill.days_until_due !== null && bill.days_until_due <= DUE_SOON_DAYS
  const short = isNegativeMoney(bill.cash_after)
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
      <div className="min-w-0">
        <p className="font-medium break-words">{bill.name}</p>
        <p className="text-xs text-muted-foreground">
          {bill.institution}
          {bill.last4 ? ` ••${bill.last4}` : ''}
        </p>
        <p
          className={`text-xs ${soon ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}
          data-due-soon={soon ? 'true' : undefined}
        >
          {soon && <span aria-hidden="true">! </span>}
          {dueText(bill)}
        </p>
      </div>
      <dl className="ml-auto text-right">
        <div>
          <dt className="inline text-xs text-muted-foreground">
            Balance owed{' '}
          </dt>
          <dd className="money inline">{formatMoney(bill.owed)}</dd>
        </div>
        <div className="text-xs text-muted-foreground">
          <dt className="inline">Cash left after: </dt>
          <dd className="money inline">
            {formatMoney(bill.cash_after)}
            {short && <span className="font-semibold"> (short)</span>}
          </dd>
        </div>
      </dl>
    </li>
  )
}

function Loaded({ data }: { data: Cash }) {
  const shortAfterAll = isNegativeMoney(data.cash_after_cards)
  return (
    <>
      <dl className="divide-y">
        <Figure label="Cash on hand" value={data.cash} />
        <Figure
          label="Total balance owed on cards"
          note="Cards that owe a balance; overpaid cards are left out"
          value={data.cards_owed_total}
        />
        <Figure
          label="Cash after paying all card balances"
          note={
            shortAfterAll
              ? 'The card balances are more than the cash on hand'
              : undefined
          }
          value={data.cash_after_cards}
          strong
        />
      </dl>

      {data.bills.length === 0 ? (
        <CardEmpty className="mt-4">
          No credit card balances owed right now.
        </CardEmpty>
      ) : (
        <>
          <h3 className="mt-6 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Paying each card in due-date order
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            An illustration only: every card paid in full, in due-date order,
            from today&apos;s cash, with no income assumed.
          </p>
          <ol
            aria-label="Cards that owe a balance, in due-date order"
            className="mt-2 divide-y border-t"
          >
            {data.bills.map((bill) => (
              <BillRow key={bill.id} bill={bill} />
            ))}
          </ol>
        </>
      )}

      <p className="mt-4 text-xs text-muted-foreground">
        Amounts are current balances, including recent charges that are not yet
        due, so the statement amount due may be lower. Cards with an overpaid
        (credit) balance are left out of the owed total.
      </p>
    </>
  )
}

export function BillsCard() {
  const query = useCash()

  let body
  if (query.isPending) {
    body = <CardLoading label="Loading card balances" height={200} />
  } else if (query.isError) {
    body = (
      <CardError
        what="Card balances"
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
      id="bills-title"
      title="Upcoming card bills vs cash"
      description="Credit card balances owed, by due date, against cash on hand."
    >
      {body}
    </CardShell>
  )
}
