import { Navigate, Route, Routes } from 'react-router'
import { AppShell } from '@/app/AppShell.tsx'
import { StubPage } from '@/app/StubPage.tsx'
import { UnlockPage } from '@/auth/UnlockPage.tsx'
import { useAuth } from '@/auth/AuthProvider.tsx'
import { OverviewPage } from '@/features/overview/OverviewPage.tsx'

function App() {
  const { unlocked } = useAuth()
  if (!unlocked) return <UnlockPage />

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<OverviewPage />} />
        <Route
          path="transactions"
          element={<StubPage title="Transactions" />}
        />
        <Route path="spending" element={<StubPage title="Spending" />} />
        <Route path="holdings" element={<StubPage title="Holdings" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default App
