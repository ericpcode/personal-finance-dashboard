import { Button } from '@/components/ui/button.tsx'
import { RANGES, type RangeKey } from './ranges.ts'

export function RangeSelector({
  value,
  onChange,
}: {
  value: RangeKey
  onChange: (range: RangeKey) => void
}) {
  return (
    <div
      role="group"
      aria-label="History range"
      className="flex flex-wrap gap-1"
    >
      {RANGES.map((range) => (
        <Button
          key={range.key}
          type="button"
          size="sm"
          variant={value === range.key ? 'secondary' : 'ghost'}
          aria-pressed={value === range.key}
          title={'description' in range ? range.description : undefined}
          onClick={() => onChange(range.key)}
        >
          {range.label}
        </Button>
      ))}
    </div>
  )
}
