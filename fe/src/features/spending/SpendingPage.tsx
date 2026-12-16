import { ArrowLeft } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { useSpendingPeriod } from '@/api/queries.ts'
import { Button } from '@/components/ui/button.tsx'
import {
  CardEmpty,
  CardError,
  CardLoading,
  CardShell,
} from '@/features/overview/CardStates.tsx'
import { spentView } from '@/features/overview/spend.ts'
import { cn } from '@/lib/utils.ts'
import { flipSign, formatMoney, formatMonth } from '@/lib/money.ts'
import { monthInZone } from '@/lib/time.ts'
import { CategoryBars } from './CategoryBars.tsx'
import { CategoryList } from './CategoryList.tsx'
import { transactionsLink } from './links.ts'
import { PeriodNav } from './PeriodNav.tsx'
import {
  countNetRefundRows,
  parentsWithChildren,
  selectChildRows,
  selectSpendingRows,
} from './rows.ts'
import {
  periodRange,
  periodSearch,
  rangeLabel,
  resolvePeriod,
  type Period,
} from './spendingMonth.ts'
import { Link } from 'react-router'
import { ErrorDetail } from '@/features/overview/ErrorDetail.tsx'

// Category ids are opaque tokens from the API.
const ID = /^[A-Za-z0-9_-]{1,64}$/

export function SpendingPage() {
  const [params, setParams] = useSearchParams()
  const currentMonth = monthInZone(new Date())
  const period = resolvePeriod(
    params.get('month'),
    params.get('year'),
    currentMonth,
  )
  const rawCategory = params.get('category')
  const category = rawCategory && ID.test(rawCategory) ? rawCategory : null

  // A month is asked for by name; a whole year by its first and last day.
  const range = periodRange(period)
  const request = period.kind === 'month' ? { month: period.month } : range
  const top = useSpendingPeriod(request, 'top')
  const detailed = useSpendingPeriod(request, 'detailed')

  const setPeriod = (next: Period) =>
    // A new period starts at the top level again.
    setParams(periodSearch(next))
  const drill = (id: string | null) => {
    const next = periodSearch(period)
    if (id) next.set('category', id)
    setParams(next)
  }

  let body
  let description = rangeLabel(range.from, range.to, formatMonth)
  if (top.isPending) {
    body = <CardLoading label="Loading spending by category" height={256} />
  } else if (top.isError) {
    body = (
      <CardError
        what="Spending by category"
        error={top.error}
        onRetry={() => void top.refetch()}
      />
    )
  } else {
    // Everything below comes from the loaded data's own dates, so a link never
    // pairs the old rows with the new dates while a new period loads.
    const shown = { from: top.data.from, to: top.data.to }
    const shownLabel = rangeLabel(shown.from, shown.to, formatMonth)
    description = shownLabel
    const rows = selectSpendingRows(top.data.categories)
    const hidden = countNetRefundRows(top.data.categories)
    const parent = category ? rows.find((r) => r.id === category) : undefined

    if (rows.length === 0) {
      body = (
        <CardEmpty>
          No spending recorded for this{' '}
          {period.kind === 'year' ? 'year' : 'month'}.
        </CardEmpty>
      )
    } else if (parent) {
      description = `${shownLabel} · ${parent.name}`
      const children = detailed.data
        ? selectChildRows(detailed.data.categories, parent.id!, parent.name)
        : []
      const parentSpent = spentView(parent.amount)
      body = (
        <div className="space-y-4">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => drill(null)}
          >
            <ArrowLeft aria-hidden="true" />
            All categories
          </Button>
          <p className="text-sm">
            {parent.name}{' '}
            <span className="money font-semibold">{parentSpent.text}</span>
            {' · '}
            <Link
              className="underline"
              to={transactionsLink(shown, parent.id)}
              aria-label={`View all ${parent.name} transactions`}
            >
              View all transactions
            </Link>
          </p>
          {detailed.isPending ? (
            <CardLoading label="Loading subcategories" height={160} />
          ) : detailed.isError ? (
            <CardError
              what="Subcategories"
              error={detailed.error}
              onRetry={() => void detailed.refetch()}
            />
          ) : children.length === 0 ? (
            <CardEmpty>No subcategory spending in this category.</CardEmpty>
          ) : (
            <>
              <CategoryBars
                rows={children}
                caption={`${parent.name} spending by subcategory, ${shownLabel}`}
                ariaLabel={`${parent.name} subcategories for ${shownLabel}. Biggest is ${children[0].name}, ${formatMoney(flipSign(children[0].amount))}.`}
              />
              <CategoryList range={shown} rows={children} />
            </>
          )}
        </div>
      )
    } else {
      // The month total comes from the API, not from adding the rows.
      const total = spentView(top.data.total)
      const drillable = detailed.data
        ? parentsWithChildren(detailed.data.categories)
        : new Set<string>()
      body = (
        <div className="space-y-4">
          <p className="text-sm">
            {total.netRefund ? 'Net refunds' : 'Total spent'}{' '}
            <span className="money font-semibold">{total.text}</span>
          </p>
          <CategoryBars
            rows={rows}
            caption={`Spending by category, ${shownLabel}`}
            ariaLabel={`Spending by category for ${shownLabel}. Biggest is ${rows[0].name}, ${formatMoney(flipSign(rows[0].amount))}.`}
          />
          <CategoryList
            range={shown}
            rows={rows}
            drillable={drillable}
            onDrill={drill}
          />
          {detailed.isError && (
            <>
              <p role="alert" className="text-sm text-muted-foreground">
                Subcategories could not be loaded.{' '}
                <button
                  type="button"
                  className="underline"
                  onClick={() => void detailed.refetch()}
                >
                  Try again
                </button>
              </p>
              <ErrorDetail error={detailed.error} />
            </>
          )}
          {hidden > 0 && (
            <p className="text-xs text-muted-foreground">
              {hidden} {hidden === 1 ? 'category is' : 'categories are'} not
              listed because refunds exceeded spending, so the rows may not add
              up to the total.
            </p>
          )}
        </div>
      )
    }
  }

  return (
    <section aria-labelledby="spending-title" className="space-y-4">
      <h1 id="spending-title" className="text-2xl font-semibold">
        Spending
      </h1>
      <PeriodNav
        period={period}
        currentMonth={currentMonth}
        onChange={setPeriod}
      />
      <div
        aria-busy={top.isPlaceholderData}
        className={cn(top.isPlaceholderData && 'opacity-60 transition-opacity')}
      >
        <CardShell
          id="spending-categories-title"
          title="Spending by category"
          description={description}
        >
          {body}
        </CardShell>
      </div>
      <p className="text-xs text-muted-foreground">
        Completed expenses only: pending items and transfers are left out, so a
        category's transaction list may show a few more rows.
      </p>
    </section>
  )
}
