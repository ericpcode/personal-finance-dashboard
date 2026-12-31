import { categoryLabel } from '@/lib/categoryLabel.ts'
import { SlidersHorizontal } from 'lucide-react'
import { useId, useState } from 'react'
import { useAccounts, useCategories } from '@/api/queries.ts'
import type { Category } from '@/api/schemas.ts'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { NativeSelect } from '@/components/ui/native-select.tsx'
import { ErrorDetail } from '@/features/overview/ErrorDetail.tsx'
import { accountLabel } from '@/lib/accountLabel.ts'
import {
  countActiveFilters,
  FLOW_TYPES,
  RANGE_PRESETS,
  SORT_OPTIONS,
  UNCATEGORIZED,
  type Filters,
  type RangePreset,
} from './filters.ts'

type Props = {
  filters: Filters
  onChange: (next: Filters, options?: { replace?: boolean }) => void
  onClear: () => void
  /** A custom range whose start is after its end: nothing is requested. */
  rangeError: boolean
}

/** Top-level categories first, each followed by its children. */
function groupCategories(categories: Category[]) {
  const ids = new Set(categories.map((c) => c.id))
  const tops = categories.filter((c) => !c.parent_id || !ids.has(c.parent_id))
  return tops.map((top) => ({
    top,
    children: categories.filter((c) => c.parent_id === top.id),
  }))
}

export function TransactionsFilters({
  filters,
  onChange,
  onClear,
  rangeError,
}: Props) {
  const baseId = useId()
  const [open, setOpen] = useState(false)
  const accounts = useAccounts()
  const categories = useCategories()
  const active = countActiveFilters(filters)
  const sortLabel = filters.sort
    ? SORT_OPTIONS.find((o) => o.value === filters.sort)?.label
    : undefined

  const onRange = (value: string) => {
    if (!value) {
      onChange({ ...filters, range: undefined, from: undefined, to: undefined })
    } else if (value === 'custom') {
      onChange({ ...filters, range: 'custom' })
    } else {
      onChange({
        ...filters,
        range: value as RangePreset,
        from: undefined,
        to: undefined,
      })
    }
  }

  const accountList = accounts.data?.accounts ?? []
  const groups = groupCategories(categories.data?.categories ?? [])
  const knownCategory =
    filters.category === UNCATEGORIZED ||
    (categories.data?.categories ?? []).some((c) => c.id === filters.category)

  return (
    <section aria-label="Filters" className="space-y-3">
      {/* On phones the filters (and the sort) fold away behind this button. */}
      <div className="flex items-center gap-3 md:hidden">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-controls={`${baseId}-panel`}
          onClick={() => setOpen((value) => !value)}
        >
          <SlidersHorizontal aria-hidden="true" />
          Filters{active > 0 ? ` (${active})` : ''}
        </Button>
        {/* The sort is not a filter, so it is not counted; say it instead. */}
        {sortLabel && (
          <p className="text-xs text-muted-foreground">Sort: {sortLabel}</p>
        )}
      </div>

      <div
        id={`${baseId}-panel`}
        className={`${open ? 'grid' : 'hidden'} gap-3 sm:grid-cols-2 md:grid lg:grid-cols-4`}
      >
        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-range`}>Dates</Label>
          <NativeSelect
            id={`${baseId}-range`}
            value={filters.range ?? ''}
            onChange={(e) => onRange(e.target.value)}
          >
            <option value="">All dates</option>
            {RANGE_PRESETS.map((preset) => (
              <option key={preset.value} value={preset.value}>
                {preset.label}
              </option>
            ))}
          </NativeSelect>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-account`}>Account</Label>
          <NativeSelect
            id={`${baseId}-account`}
            value={filters.account ?? ''}
            onChange={(e) =>
              onChange({ ...filters, account: e.target.value || undefined })
            }
          >
            <option value="">All accounts</option>
            {accountList.map((account) => (
              <option key={account.id} value={account.id}>
                {accountLabel({
                  institution: account.institution,
                  name: account.name,
                  last4: account.last4,
                })}
              </option>
            ))}
            {filters.account &&
              !accountList.some((a) => a.id === filters.account) && (
                <option value={filters.account}>Selected account</option>
              )}
          </NativeSelect>
          {accounts.isError && (
            <>
              <p role="alert" className="text-xs text-muted-foreground">
                Accounts could not be loaded.{' '}
                <button
                  type="button"
                  className="underline"
                  onClick={() => void accounts.refetch()}
                >
                  Retry
                </button>
              </p>
              <ErrorDetail error={accounts.error} />
            </>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-category`}>Category</Label>
          <NativeSelect
            id={`${baseId}-category`}
            value={filters.category ?? ''}
            aria-describedby={
              filters.category === UNCATEGORIZED
                ? `${baseId}-uncategorized-hint`
                : undefined
            }
            onChange={(e) =>
              // One field: choosing a category replaces "Uncategorized", and
              // the other way round, because the API rejects both together.
              onChange({ ...filters, category: e.target.value || undefined })
            }
          >
            <option value="">All categories</option>
            <option value={UNCATEGORIZED}>Uncategorized</option>
            {groups.map(({ top, children }) =>
              children.length === 0 ? (
                <option key={top.id} value={top.id}>
                  {categoryLabel(top.name)}
                </option>
              ) : (
                <optgroup key={top.id} label={categoryLabel(top.name)}>
                  <option value={top.id}>All {categoryLabel(top.name)}</option>
                  {children.map((child) => (
                    <option key={child.id} value={child.id}>
                      {categoryLabel(child.name)}
                    </option>
                  ))}
                </optgroup>
              ),
            )}
            {filters.category && !knownCategory && (
              <option value={filters.category}>Selected category</option>
            )}
          </NativeSelect>
          {filters.category === UNCATEGORIZED && (
            <p
              id={`${baseId}-uncategorized-hint`}
              className="text-xs text-muted-foreground"
            >
              Uncategorized leaves out transfers.
            </p>
          )}
          {categories.isError && (
            <>
              <p role="alert" className="text-xs text-muted-foreground">
                Categories could not be loaded.{' '}
                <button
                  type="button"
                  className="underline"
                  onClick={() => void categories.refetch()}
                >
                  Retry
                </button>
              </p>
              <ErrorDetail error={categories.error} />
            </>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${baseId}-flow`}>Type</Label>
          <NativeSelect
            id={`${baseId}-flow`}
            value={filters.flow ?? ''}
            onChange={(e) =>
              onChange({
                ...filters,
                flow: (e.target.value || undefined) as Filters['flow'],
              })
            }
          >
            <option value="">All types</option>
            {FLOW_TYPES.map((flow) => (
              <option key={flow.value} value={flow.value}>
                {flow.label}
              </option>
            ))}
          </NativeSelect>
        </div>

        {filters.range === 'custom' && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-from`}>From</Label>
              <Input
                id={`${baseId}-from`}
                type="date"
                value={filters.from ?? ''}
                aria-invalid={rangeError || undefined}
                aria-describedby={
                  rangeError ? `${baseId}-range-error` : undefined
                }
                onChange={(e) =>
                  onChange(
                    { ...filters, from: e.target.value || undefined },
                    { replace: true },
                  )
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-to`}>To</Label>
              <Input
                id={`${baseId}-to`}
                type="date"
                value={filters.to ?? ''}
                aria-invalid={rangeError || undefined}
                aria-describedby={
                  rangeError ? `${baseId}-range-error` : undefined
                }
                onChange={(e) =>
                  onChange(
                    { ...filters, to: e.target.value || undefined },
                    { replace: true },
                  )
                }
              />
            </div>
          </>
        )}

        {/*
          Phones only: from md up the Date and Amount column headers sort, and
          the headers cover every choice, so one control is visible at a time.
          Both write the same URL parameter.
        */}
        <div className="space-y-1.5 md:hidden">
          <Label htmlFor={`${baseId}-sort`}>Sort</Label>
          <NativeSelect
            id={`${baseId}-sort`}
            value={filters.sort ?? 'newest'}
            onChange={(e) =>
              onChange({
                ...filters,
                sort:
                  e.target.value === 'newest'
                    ? undefined
                    : (e.target.value as Filters['sort']),
              })
            }
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        </div>

        <div className="flex items-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={active === 0}
            onClick={onClear}
          >
            Clear filters
          </Button>
        </div>
      </div>

      {rangeError && (
        <p
          id={`${baseId}-range-error`}
          role="alert"
          className="text-sm text-destructive"
        >
          The start date is after the end date, so nothing was requested.
        </p>
      )}
    </section>
  )
}
