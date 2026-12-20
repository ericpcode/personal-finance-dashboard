import { BillsCard } from './BillsCard.tsx'
import { CashAccountsCard } from './CashAccountsCard.tsx'
import { CashFlowCard } from './CashFlowCard.tsx'

/**
 * Cash on hand, money in and out, and card balances against cash. Each card
 * loads and fails on its own; the accounts and bills cards share one request
 * (/cash), and the flow card shares the Overview's /summary/monthly request.
 */
export function CashPage() {
  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">Cash</h1>
      <CashAccountsCard />
      <CashFlowCard />
      <BillsCard />
    </section>
  )
}
