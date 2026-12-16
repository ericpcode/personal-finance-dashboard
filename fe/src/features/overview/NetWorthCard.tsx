import { isApiError } from '@/api/errors.ts'
import { useNetWorth } from '@/api/queries.ts'
import type { NetWorth } from '@/api/schemas.ts'
import { Button } from '@/components/ui/button.tsx'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card.tsx'
import { Skeleton } from '@/components/ui/skeleton.tsx'
import { formatDate, formatMoney } from '@/lib/money.ts'

function errorText(error: unknown): string {
  if (isApiError(error)) {
    if (error.kind === 'network') return 'Could not reach the server.'
    if (error.kind === 'invalid_response') {
      return 'The server sent data in an unexpected format.'
    }
  }
  return 'Net worth could not be loaded.'
}

function Row({
  label,
  hint,
  value,
  strong,
}: {
  label: string
  hint?: string
  value: string
  strong?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-sm">
        <span className={strong ? 'font-medium' : undefined}>{label}</span>
        {hint && (
          <span className="block text-xs text-muted-foreground">{hint}</span>
        )}
      </dt>
      <dd className={`money text-right ${strong ? 'font-semibold' : ''}`}>
        {formatMoney(value)}
      </dd>
    </div>
  )
}

function Loaded({ data }: { data: NetWorth }) {
  const stale = data.accounts.some((account) => account.stale)
  return (
    <>
      <p className="money text-4xl font-semibold tracking-tight">
        {formatMoney(data.net_worth)}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {data.as_of ? `As of ${formatDate(data.as_of)}` : ''}
      </p>
      {stale && (
        <p className="mt-2 text-xs text-muted-foreground">
          Some account balances are older than the latest one shown.
        </p>
      )}

      <dl className="mt-6 grid gap-x-12 gap-y-4 md:grid-cols-2">
        <div className="divide-y">
          <h3 className="pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Assets
          </h3>
          <Row label="Cash" hint="Checking and savings" value={data.cash} />
          <Row
            label="Investments"
            hint="Not liquid: brokerage, retirement, crypto"
            value={data.investments}
          />
          <Row label="Total assets" value={data.total_assets} strong />
        </div>
        <div className="divide-y">
          <h3 className="pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Debt and liquidity
          </h3>
          <Row
            label="Credit debt"
            hint="Credit cards and loans"
            value={data.credit_debt}
          />
          <Row
            label="Liquid"
            hint="Cash minus credit debt"
            value={data.liquid}
            strong
          />
        </div>
      </dl>
    </>
  )
}

export function NetWorthCard() {
  const query = useNetWorth()

  let body
  if (query.isPending) {
    // Placeholder bars only: no digits, so nothing can flash as zero.
    body = (
      <div role="status" aria-label="Loading net worth" aria-busy="true">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="mt-3 h-4 w-32" />
        <div className="mt-6 grid gap-3 md:grid-cols-2">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      </div>
    )
  } else if (query.isError) {
    body = (
      <div role="alert" className="space-y-3">
        <p className="text-sm">{errorText(query.error)}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  } else if (query.data.as_of === null) {
    body = (
      <p className="text-sm text-muted-foreground">
        No balances yet. They appear after the first sync.
      </p>
    )
  } else {
    body = <Loaded data={query.data} />
  }

  return (
    <Card aria-labelledby="net-worth-title" role="region">
      <CardHeader>
        <CardTitle id="net-worth-title" className="text-base">
          Net worth
        </CardTitle>
        <CardDescription>
          Everything you own minus what you owe.
        </CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  )
}
