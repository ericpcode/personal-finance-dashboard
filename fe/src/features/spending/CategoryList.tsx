import { Link } from 'react-router'
import { Button } from '@/components/ui/button.tsx'
import { flipSign, formatMoney } from '@/lib/money.ts'
import { transactionsLink } from './links.ts'
import type { SpendingRow } from './rows.ts'

type Props = {
  /** The dates the rows cover (a month or a year). */
  range: { from: string; to: string }
  rows: SpendingRow[]
  /** Top-level ids that have subcategories (drill-down is offered for these). */
  drillable?: Set<string>
  onDrill?: (id: string) => void
}

/**
 * The way into the data: the bars are a picture, so each category also gets
 * real links and buttons here. A parent's own spending ("no subcategory") has
 * no link, because a category filter would also match its subcategories and
 * the counts would not agree.
 */
export function CategoryList({ range, rows, drillable, onDrill }: Props) {
  return (
    <ul className="divide-y rounded-md border" aria-label="Categories">
      {rows.map((row) => (
        <li
          key={row.id ?? 'uncategorized'}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm"
        >
          <div className="min-w-0">
            <p className="font-medium [overflow-wrap:anywhere]">{row.name}</p>
            <p className="text-xs text-muted-foreground">
              <span className="money">{formatMoney(flipSign(row.amount))}</span>
              {' · '}
              {row.transactions}{' '}
              {row.transactions === 1 ? 'transaction' : 'transactions'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {row.id && drillable?.has(row.id) && onDrill && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Subcategories of ${row.name}`}
                onClick={() => onDrill(row.id!)}
              >
                Subcategories
              </Button>
            )}
            {!row.direct && (
              <Button asChild variant="outline" size="sm">
                <Link
                  to={transactionsLink(range, row.id)}
                  aria-label={`View ${row.name} transactions`}
                >
                  View transactions
                </Link>
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
