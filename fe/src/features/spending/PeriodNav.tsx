import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { Label } from '@/components/ui/label.tsx'
import { NativeSelect } from '@/components/ui/native-select.tsx'
import { formatMonthShort } from '@/lib/money.ts'
import {
  monthInYear,
  monthsOfYear,
  nextPeriod,
  previousPeriod,
  yearChoices,
  type Period,
} from './spendingMonth.ts'

type Props = {
  period: Period
  currentMonth: string
  onChange: (period: Period) => void
}

/**
 * Year and month dropdowns, with Previous and Next. The month dropdown's first
 * choice is "Whole year"; in that mode the arrows step by year, otherwise by
 * month. Nothing past the current month, and nothing earlier than the last 24
 * months (so the first year may be partial).
 */
export function PeriodNav({ period, currentMonth, onChange }: Props) {
  const baseId = useId()
  const year = period.kind === 'year' ? period.year : period.month.slice(0, 4)
  const unit = period.kind === 'year' ? 'year' : 'month'
  const previous = previousPeriod(period, currentMonth)
  const next = nextPeriod(period, currentMonth)

  const onYear = (value: string) =>
    onChange(
      period.kind === 'year'
        ? { kind: 'year', year: value }
        : {
            kind: 'month',
            month: monthInYear(period.month, value, currentMonth),
          },
    )
  const onMonth = (value: string) =>
    onChange(
      value === '' ? { kind: 'year', year } : { kind: 'month', month: value },
    )

  return (
    <div role="group" aria-label="Period" className="flex items-end gap-2">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Previous ${unit}`}
        disabled={previous === null}
        onClick={() => previous && onChange(previous)}
      >
        <ChevronLeft aria-hidden="true" />
      </Button>
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:max-w-md">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${baseId}-year`}>Year</Label>
          <NativeSelect
            id={`${baseId}-year`}
            value={year}
            onChange={(e) => onYear(e.target.value)}
          >
            {yearChoices(currentMonth).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${baseId}-month`}>Month</Label>
          <NativeSelect
            id={`${baseId}-month`}
            value={period.kind === 'month' ? period.month : ''}
            onChange={(e) => onMonth(e.target.value)}
          >
            <option value="">Whole year</option>
            {monthsOfYear(year, currentMonth).map((m) => (
              <option key={m} value={m}>
                {formatMonthShort(m)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Next ${unit}`}
        disabled={next === null}
        onClick={() => next && onChange(next)}
      >
        <ChevronRight aria-hidden="true" />
      </Button>
    </div>
  )
}
