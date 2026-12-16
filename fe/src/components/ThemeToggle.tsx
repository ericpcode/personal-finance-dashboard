import { Monitor, Moon, Sun } from 'lucide-react'
import { cn } from '@/lib/utils.ts'
import { useTheme, type ThemePreference } from '@/theme/ThemeProvider.tsx'

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

/** Light, dark or follow-the-system, as a radio group (arrow keys move between them). */
export function ThemeToggle() {
  const { preference, setPreference } = useTheme()
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className="inline-flex rounded-md border p-0.5"
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const selected = preference === value
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            title={label}
            tabIndex={selected ? 0 : -1}
            onClick={() => setPreference(value)}
            onKeyDown={(event) => {
              const step =
                event.key === 'ArrowRight' || event.key === 'ArrowDown'
                  ? 1
                  : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                    ? -1
                    : 0
              if (!step) return
              event.preventDefault()
              const index = OPTIONS.findIndex((o) => o.value === value)
              const next =
                OPTIONS[(index + step + OPTIONS.length) % OPTIONS.length]
              setPreference(next.value)
              const group = event.currentTarget.parentElement
              const buttons =
                group?.querySelectorAll<HTMLButtonElement>('button')
              buttons?.[OPTIONS.indexOf(next)]?.focus()
            }}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground',
              'hover:text-foreground',
              selected && 'bg-accent text-accent-foreground',
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}
