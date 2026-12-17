/**
 * Writes the nginx line that sends the Content-Security-Policy header, from
 * the same policy the build puts in the <meta> tag (src/security/csp.ts), so
 * the two cannot drift apart. Run by the web image's build:
 *
 *   node scripts/writeCspHeader.ts /out/csp.conf
 */
import { writeFileSync } from 'node:fs'
import { cspNginxSnippet } from '../src/security/csp.ts'

const out = process.argv[2]
if (!out || process.argv.length > 3) {
  console.error('Usage: writeCspHeader.ts <output file>')
  process.exit(2)
}
// Same origin: the web image serves the app and proxies /api itself, so no
// API origin is added to connect-src.
writeFileSync(out, cspNginxSnippet())
