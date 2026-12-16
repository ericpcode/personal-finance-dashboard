import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button.tsx'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card.tsx'
import { Skeleton } from '@/components/ui/skeleton.tsx'
import { cn } from '@/lib/utils.ts'
import { ErrorDetail } from './ErrorDetail.tsx'
import { errorMessage } from './errorMessage.ts'

type ShellProps = {
  id: string
  title: string
  description?: string
  action?: ReactNode
  className?: string
  children: ReactNode
}

/** A titled card region. Each overview card is one, so they stand alone. */
export function CardShell({
  id,
  title,
  description,
  action,
  className,
  children,
}: ShellProps) {
  return (
    <Card role="region" aria-labelledby={id} className={className}>
      <CardHeader>
        <CardTitle id={id} className="text-base">
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

/** Placeholder bars only: no digits, so nothing can flash as zero. */
export function CardLoading({
  label,
  height = 160,
}: {
  label: string
  height?: number
}) {
  return (
    <div role="status" aria-label={label} aria-busy="true">
      <Skeleton className="w-full" style={{ height }} />
    </div>
  )
}

export function CardError({
  what,
  error,
  onRetry,
}: {
  what: string
  error: unknown
  onRetry: () => void
}) {
  return (
    <div role="alert" className="space-y-3">
      <div className="space-y-1">
        <p className="text-sm">{errorMessage(error, what)}</p>
        <ErrorDetail error={error} />
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

export function CardEmpty({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <p className={cn('text-sm text-muted-foreground', className)}>{children}</p>
  )
}
