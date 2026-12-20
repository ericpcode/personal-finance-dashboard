import { useMonthlySummary } from '@/api/queries.ts'
import { ChartDataTable } from '@/components/ChartDataTable.tsx'
import { LazyChart } from '@/components/LazyChart.tsx'
import { useChartPalette } from '@/components/useChartPalette.ts'
import {
  CardEmpty,
  CardError,
  CardLoading,
  CardShell,
} from '@/features/overview/CardStates.tsx'
import { trimLeadingEmptyMonths } from '@/features/overview/months.ts'
import { spentView } from '@/features/overview/spend.ts'
import { formatMonth, formatMoney } from '@/lib/money.ts'
import { cashFlowOption } from './cashFlowOption.ts'

/**
 * Money in and out per month. Same request (and query key) as the Overview's
 * income vs spending card: /summary/monthly for the last 12 months, which
 * leaves out transfers and pending transactions.
 */
export function CashFlowCard() {
  const query = useMonthlySummary()
  const palette = useChartPalette()

  let body
  if (query.isPending) {
    body = <CardLoading label="Loading monthly cash flow" height={256} />
  } else if (query.isError) {
    body = (
      <CardError
        what="Monthly cash flow"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  } else {
    const months = trimLeadingEmptyMonths(query.data.months)
    if (months.length === 0) {
      body = <CardEmpty>No money in or out recorded yet.</CardEmpty>
    } else {
      const first = months[0]
      const last = months[months.length - 1]
      body = (
        <>
          <LazyChart
            option={cashFlowOption(months, palette)}
            ariaLabel={`Money in and out by month, ${formatMonth(first.month)} to ${formatMonth(last.month)}. Striped bars are money out; the dashed line is the net.`}
            height={256}
          />
          <ChartDataTable
            caption="Money in, money out and net by month"
            headers={['Month', 'Money in', 'Money out', 'Net']}
            rows={months.map((m) => {
              const out = spentView(m.expenses)
              return [
                formatMonth(m.month),
                formatMoney(m.income),
                out.netRefund ? `${out.text} (net refund)` : out.text,
                formatMoney(m.net),
              ]
            })}
          />
          <p className="mt-3 text-xs text-muted-foreground">
            Transfers between your own accounts and pending transactions are
            left out. Months before an account was connected are incomplete:
            they only include the accounts connected then (see each cash
            account&apos;s first transaction date above).
          </p>
        </>
      )
    }
  }

  return (
    <CardShell
      id="cash-flow-title"
      title="Monthly cash flow"
      description="Money in vs money out, up to the last 12 months."
    >
      {body}
    </CardShell>
  )
}
