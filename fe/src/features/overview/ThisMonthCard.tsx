import type { MonthlySummary } from '@/api/schemas.ts'
import { useMonthlySummary } from '@/api/queries.ts'
import { formatMonth, formatMoney } from '@/lib/money.ts'
import { addMonths, monthInZone } from '@/lib/time.ts'
import { CardEmpty, CardError, CardLoading, CardShell } from './CardStates.tsx'
import { hasMonthActivity } from './months.ts'
import { spentView } from './spend.ts'

type Month = MonthlySummary['months'][number]

function SpentCell({ month }: { month: Month | undefined }) {
  if (!month) return <>—</>
  const spent = spentView(month.expenses)
  return (
    <>
      {spent.text}
      {spent.netRefund && (
        <span className="block text-xs font-normal text-muted-foreground">
          net refund
        </span>
      )}
    </>
  )
}

export function ThisMonthCard() {
  const query = useMonthlySummary()
  const thisKey = monthInZone(new Date())
  const lastKey = addMonths(thisKey, -1)

  let body
  if (query.isPending) {
    body = <CardLoading label="Loading this month" />
  } else if (query.isError) {
    body = (
      <CardError
        what="This month"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  } else {
    const thisMonth = query.data.months.find((m) => m.month === thisKey)
    const lastMonth = query.data.months.find((m) => m.month === lastKey)
    if (
      !(thisMonth && hasMonthActivity(thisMonth)) &&
      !(lastMonth && hasMonthActivity(lastMonth))
    ) {
      body = (
        <CardEmpty>
          No income or spending recorded this month or last month yet.
        </CardEmpty>
      )
    } else {
      body = (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th scope="col" className="pb-2 font-medium">
                <span className="sr-only">Measure</span>
              </th>
              <th scope="col" className="pb-2 text-right font-medium">
                This month
                <span className="block font-normal">
                  {formatMonth(thisKey)}
                </span>
              </th>
              <th scope="col" className="pb-2 text-right font-medium">
                Last month
                <span className="block font-normal">
                  {formatMonth(lastKey)}
                </span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            <tr>
              <th scope="row" className="py-2 text-left font-normal">
                Income
              </th>
              <td className="money py-2 text-right">
                {thisMonth ? formatMoney(thisMonth.income) : '—'}
              </td>
              <td className="money py-2 text-right">
                {lastMonth ? formatMoney(lastMonth.income) : '—'}
              </td>
            </tr>
            <tr>
              <th scope="row" className="py-2 text-left font-normal">
                Spent
              </th>
              <td className="money py-2 text-right">
                <SpentCell month={thisMonth} />
              </td>
              <td className="money py-2 text-right">
                <SpentCell month={lastMonth} />
              </td>
            </tr>
            <tr className="font-semibold">
              <th scope="row" className="py-2 text-left font-semibold">
                Net
              </th>
              <td className="money py-2 text-right">
                {thisMonth ? formatMoney(thisMonth.net) : '—'}
              </td>
              <td className="money py-2 text-right">
                {lastMonth ? formatMoney(lastMonth.net) : '—'}
              </td>
            </tr>
          </tbody>
        </table>
      )
    }
  }

  return (
    <CardShell
      id="this-month-title"
      title="This month"
      description="Income, spending, and what is left, against last month."
    >
      {body}
    </CardShell>
  )
}
