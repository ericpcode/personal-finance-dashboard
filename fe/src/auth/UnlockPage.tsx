import { useState, type FormEvent } from 'react'
import { allowEmptyToken } from '@/api/config.ts'
import { verifyToken } from '@/api/client.ts'
import { isApiError } from '@/api/errors.ts'
import { Button } from '@/components/ui/button.tsx'
import { errorDetail } from '@/features/overview/errorMessage.ts'
import { Checkbox } from '@/components/ui/checkbox.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { useAuth } from './AuthProvider.tsx'

function failureMessage(error: unknown, empty: boolean): string {
  if (isApiError(error)) {
    if (error.kind === 'unauthorized') {
      if (empty) {
        return 'The server did not accept an empty token. Enter your access token.'
      }
      return 'That token was not accepted. Check it and try again.'
    }
    if (error.kind === 'network' || error.kind === 'timeout') {
      return 'Could not reach the server, so the token could not be checked. Try again in a moment.'
    }
    // The server answered but could not check the token. Say why (from fixed
    // text per reason), and give the reference to find it in the backend log.
    if (
      error.kind === 'server' ||
      error.kind === 'unavailable' ||
      error.kind === 'not_found' ||
      error.kind === 'bad_request'
    ) {
      const { cause, ref } = errorDetail(error)
      return `The token could not be checked. ${cause ?? ''}${ref ? ` Reference ${ref}.` : ''}`.replace(
        /\s+/g,
        ' ',
      )
    }
  }
  return 'Something went wrong while checking the token.'
}

export function UnlockPage() {
  const { unlock, startDemo, notice } = useAuth()
  const [token, setToken] = useState('')
  const [remember, setRemember] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const candidate = token.trim()
    if (!candidate && !allowEmptyToken()) {
      setError('Enter your access token.')
      return
    }
    setChecking(true)
    setError(null)
    try {
      await verifyToken(candidate)
      unlock(candidate, remember && candidate !== '')
    } catch (caught) {
      setError(failureMessage(caught, candidate === ''))
      setChecking(false)
    }
  }

  const message = error ?? notice

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6 rounded-xl border bg-card p-6 text-card-foreground shadow-sm">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Personal Finance Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Enter your access token to unlock. It is checked with the server and
            never leaves this browser except to call the API.
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="token">Access token</Label>
            <Input
              id="token"
              type="password"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              aria-invalid={message ? true : undefined}
              aria-describedby={message ? 'unlock-message' : undefined}
            />
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="remember"
              checked={remember}
              onCheckedChange={(value) => setRemember(value === true)}
            />
            <Label htmlFor="remember" className="font-normal">
              Remember on this device
            </Label>
          </div>
          {allowEmptyToken() && (
            <p className="text-xs text-muted-foreground">
              Development build: you can leave the token empty if the local
              server allows it.
            </p>
          )}
          {remember && (
            <p className="text-xs text-muted-foreground">
              The token will stay in this browser until you lock the app. Only
              use this on a device you trust.
            </p>
          )}

          {message && (
            <p
              id="unlock-message"
              role="alert"
              className="text-sm text-destructive"
            >
              {message}
            </p>
          )}

          <Button type="submit" className="w-full" disabled={checking}>
            {checking ? 'Checking…' : 'Unlock'}
          </Button>
        </form>

        <div className="border-t pt-4">
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={startDemo}
          >
            Try demo data
          </Button>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Fake accounts and amounts. No server needed.
          </p>
        </div>
      </div>
    </main>
  )
}
