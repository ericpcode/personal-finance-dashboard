import { formatDateTime } from '@/lib/time.ts'

/**
 * An instant shown in APP_TIMEZONE, inside a <time> element whose dateTime
 * attribute keeps the machine-readable ISO value. Never wraps mid-time.
 */
export function AsOfTime({
  value,
  year = true,
}: {
  /** ISO UTC instant from the API. */
  value: string
  year?: boolean
}) {
  return (
    <time dateTime={value} className="whitespace-nowrap">
      {formatDateTime(value, { year })}
    </time>
  )
}
