import { Navigate, Route, Routes } from 'react-router'
import { HoldingsPage } from '@/features/holdings/HoldingsPage.tsx'
import { AppShell } from '@/app/AppShell.tsx'
import { CashPage } from '@/features/cash/CashPage.tsx'
import { UnlockPage } from '@/auth/UnlockPage.tsx'
import { useAuth } from '@/auth/AuthProvider.tsx'
import { OverviewPage } from '@/features/overview/OverviewPage.tsx'
import { SpendingPage } from '@/features/spending/SpendingPage.tsx'
import { TransactionsPage } from '@/features/transactions/TransactionsPage.tsx'

function App() {
  const { unlocked } = useAuth()
  if (!unlocked) return <UnlockPage />

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<OverviewPage />} />
        <Route path="cash" element={<CashPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="spending" element={<SpendingPage />} />
        <Route path="holdings" element={<HoldingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default App
