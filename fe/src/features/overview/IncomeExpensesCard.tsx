import { useMonthlySummary } from '@/api/queries.ts'
import { ChartDataTable } from '@/components/ChartDataTable.tsx'
import { LazyChart } from '@/components/LazyChart.tsx'
import { useChartPalette } from '@/components/useChartPalette.ts'
import { formatMonth, formatMoney } from '@/lib/money.ts'
import { CardEmpty, CardError, CardLoading, CardShell } from './CardStates.tsx'
import { incomeExpensesOption } from './incomeExpensesOption.ts'
import { trimLeadingEmptyMonths } from './months.ts'
import { spentView } from './spend.ts'

export function IncomeExpensesCard() {
  const query = useMonthlySummary()
  const palette = useChartPalette()

  let body
  if (query.isPending) {
    body = <CardLoading label="Loading income and expenses" height={256} />
  } else if (query.isError) {
    body = (
      <CardError
        what="Income and expenses"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  } else {
    const months = trimLeadingEmptyMonths(query.data.months)
    if (months.length === 0) {
      body = <CardEmpty>No income or spending recorded yet.</CardEmpty>
    } else {
      const first = months[0]
      const last = months[months.length - 1]
      body = (
        <>
          <LazyChart
            option={incomeExpensesOption(months, palette)}
            ariaLabel={`Income and spending by month, ${formatMonth(first.month)} to ${formatMonth(last.month)}. Striped bars are spending.`}
            height={256}
          />
          <ChartDataTable
            caption="Income and spending by month"
            headers={['Month', 'Income', 'Spent', 'Net']}
            rows={months.map((m) => {
              const spent = spentView(m.expenses)
              return [
                formatMonth(m.month),
                formatMoney(m.income),
                spent.netRefund ? `${spent.text} (net refund)` : spent.text,
                formatMoney(m.net),
              ]
            })}
          />
        </>
      )
    }
  }

  return (
    <CardShell
      id="income-expenses-title"
      title="Income vs spending"
      description="By month, up to the last 12."
    >
      {body}
    </CardShell>
  )
}
