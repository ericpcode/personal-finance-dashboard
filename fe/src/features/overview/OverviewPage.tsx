import { AllocationCard } from './AllocationCard.tsx'
import { IncomeExpensesCard } from './IncomeExpensesCard.tsx'
import { NetWorthCard } from './NetWorthCard.tsx'
import { ThisMonthCard } from './ThisMonthCard.tsx'
import { TopCategoriesCard } from './TopCategoriesCard.tsx'

/**
 * Each card fetches and fails on its own, so one broken endpoint never blanks
 * the page. (This month and Income vs spending share one request, so they
 * load and fail together.)
 */
export function OverviewPage() {
  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">Overview</h1>
      <NetWorthCard />
      <AllocationCard />
      {/* Net worth history is parked, not deleted: see NetWorthHistoryCard. */}
      <div className="grid gap-6 md:grid-cols-2">
        <ThisMonthCard />
        <IncomeExpensesCard />
        <TopCategoriesCard className="md:col-start-2 md:row-start-1 md:row-span-2" />
      </div>
    </section>
  )
}
