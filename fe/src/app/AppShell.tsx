import { Lock } from 'lucide-react'
import { NavLink, Outlet } from 'react-router'
import { useAuth } from '@/auth/AuthProvider.tsx'
import { ThemeToggle } from '@/components/ThemeToggle.tsx'
import { Button } from '@/components/ui/button.tsx'
import { cn } from '@/lib/utils.ts'
import { CHAT_ITEM, NAV_ITEMS } from './nav.ts'

const itemClass =
  'flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap'

/**
 * Sidebar on wide screens, a header plus scrollable top nav on narrow ones.
 * One set of controls in the DOM, repositioned with CSS, so assistive tech
 * never sees duplicates.
 */
export function AppShell() {
  const { isDemo, demoOnly, lock } = useAuth()
  const ChatIcon = CHAT_ITEM.icon

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      <aside className="grid grid-cols-[1fr_auto] items-center gap-2 border-b bg-sidebar p-3 md:sticky md:top-0 md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col md:items-stretch md:gap-4 md:border-r md:border-b-0 md:p-4">
        <p className="text-base font-semibold md:px-3">Finance</p>

        <nav
          aria-label="Main"
          className="col-span-2 row-start-2 flex min-w-0 gap-1 overflow-x-auto md:flex-col md:overflow-visible"
        >
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  itemClass,
                  isActive
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )
              }
            >
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
          <span
            aria-disabled="true"
            className={cn(
              itemClass,
              'cursor-not-allowed text-muted-foreground/70',
            )}
          >
            <ChatIcon className="size-4" aria-hidden="true" />
            {CHAT_ITEM.label}
            <span className="rounded bg-muted px-1.5 py-0.5 text-xs">
              coming later
            </span>
          </span>
        </nav>

        <div className="col-start-2 row-start-1 flex items-center gap-2 md:order-last md:mt-auto md:flex-col md:items-stretch">
          <ThemeToggle />
          {!(isDemo && demoOnly) && (
            <Button type="button" variant="outline" size="sm" onClick={lock}>
              <Lock aria-hidden="true" />
              {isDemo ? 'Exit demo' : 'Lock'}
            </Button>
          )}
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {isDemo && (
          <div
            role="status"
            className="border-b bg-accent px-4 py-2 text-center text-sm font-medium text-accent-foreground"
          >
            Demo data: fake accounts and amounts, nothing here is real.
          </div>
        )}
        <main id="main" tabIndex={-1} className="mx-auto max-w-5xl p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
