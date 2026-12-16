import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils.ts'

/**
 * A styled native <select>. Native on purpose: fully keyboard and screen
 * reader accessible, works on phones, and needs no popup script or injected
 * styles (so nothing to relax in the Content-Security-Policy).
 */
function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        'h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none transition-[color,box-shadow] md:text-sm dark:bg-input/30',
        'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export { NativeSelect }
