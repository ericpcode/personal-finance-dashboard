import { lazy, Suspense, type ComponentProps } from 'react'
import { Skeleton } from '@/components/ui/skeleton.tsx'

// ECharts is large, so the chart code is its own file, fetched (from this
// origin) only when a chart is first shown, never on the unlock screen.
const Chart = lazy(() =>
  import('./Chart.tsx').then((module) => ({ default: module.Chart })),
)

type Props = ComponentProps<typeof Chart>

export function LazyChart(props: Props) {
  return (
    <Suspense
      fallback={
        <Skeleton
          className="w-full"
          style={{ height: props.height ?? 256 }}
          aria-hidden="true"
        />
      }
    >
      <Chart {...props} />
    </Suspense>
  )
}
