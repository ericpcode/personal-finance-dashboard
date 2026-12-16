import { useSpendingByCategory } from '@/api/queries.ts'
import { ChartDataTable } from '@/components/ChartDataTable.tsx'
import { LazyChart } from '@/components/LazyChart.tsx'
import { useChartPalette } from '@/components/useChartPalette.ts'
import { flipSign, formatMonth, formatMoney } from '@/lib/money.ts'
import { categoriesHeight, categoriesOption } from './categoriesOption.ts'
import { CardEmpty, CardError, CardLoading, CardShell } from './CardStates.tsx'
import { spentView } from './spend.ts'
import { selectTopCategories } from './topCategories.ts'

export function TopCategoriesCard({ className }: { className?: string }) {
  const query = useSpendingByCategory()
  const palette = useChartPalette()

  let body
  let month = ''
  if (query.isPending) {
    body = <CardLoading label="Loading top spending categories" height={256} />
  } else if (query.isError) {
    body = (
      <CardError
        what="Spending by category"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  } else {
    month = formatMonth(query.data.from.slice(0, 7))
    const rows = selectTopCategories(query.data.categories)
    if (rows.length === 0) {
      body = <CardEmpty>No spending recorded this month yet.</CardEmpty>
    } else {
      // The month total comes from the API, not from summing the rows.
      const total = spentView(query.data.total)
      body = (
        <>
          <p className="mb-2 text-sm">
            {total.netRefund ? 'Net refunds' : 'Total spent'}{' '}
            <span className="money font-semibold">{total.text}</span>
          </p>
          <LazyChart
            option={categoriesOption(rows, palette)}
            ariaLabel={`Top spending categories for ${month}. Biggest is ${rows[0].name}, ${formatMoney(flipSign(rows[0].amount))}.`}
            height={categoriesHeight(rows.length)}
          />
          <ChartDataTable
            caption={`Top spending categories, ${month}`}
            headers={['Category', 'Spent', 'Transactions']}
            rows={rows.map((r) => [
              r.name,
              formatMoney(flipSign(r.amount)),
              String(r.transactions),
            ])}
          />
        </>
      )
    }
  }

  return (
    <CardShell
      id="top-categories-title"
      title="Top spending categories"
      description={
        month ? `${month}, top 8 plus other.` : 'This month, top 8 plus other.'
      }
      className={className}
    >
      {body}
    </CardShell>
  )
}
