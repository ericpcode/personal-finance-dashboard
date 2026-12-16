import { errorDetail } from './errorMessage.ts'

/**
 * The cause and the server's reference for a failed request, in small muted
 * text under the main message. The reference is an 8-character random id with
 * no data in it: quote it to find the matching line in the backend log.
 */
export function ErrorDetail({ error }: { error: unknown }) {
  const { cause, ref } = errorDetail(error)
  if (!cause && !ref) return null
  return (
    <p className="text-xs text-muted-foreground">
      {cause}
      {cause && ref ? ' ' : null}
      {ref && (
        <>
          Reference <span className="font-mono select-all">{ref}</span>
        </>
      )}
    </p>
  )
}
