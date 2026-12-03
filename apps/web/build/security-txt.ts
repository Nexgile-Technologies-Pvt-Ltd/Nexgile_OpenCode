/**
 * The web app's `/.well-known/security.txt` (OPS-05 step 5, RFC 9116), as `dist/.well-known/security.txt` and on the
 * development server.
 *
 * - `Contact`: `mailto:` the address of SECURITY.md's "How to Report" section (the owner chose security@nexgile.com,
 *   #481), the same as `code.nexgile.com/.well-known/security.txt` (DSK-08).
 * - `Expires`: 360 days after the build. The build fails when the file would not pass `checkSecurityTxt` (under 30 days
 *   left or more than a year ahead), so a deployed file is renewed by every deploy.
 * - `Policy`: `https://code.nexgile.com/security`, SECURITY.md as that site publishes it. No `Canonical`: the app's
 *   origin differs per environment.
 *
 * The CDN serves this one dot path from the bucket (infra/tofu/modules/cdn-static-site/aws/request.js.tftpl); `web:serve`
 * refuses every dot path, on purpose (scripts/__tests__/cdn-functions.test.ts).
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { checkSecurityTxt, securityContactOf, securityTxtText, SECURITY_POLICY_URL } from '../../../scripts/build/security-txt'

export const SECURITY_TXT_FILE = '.well-known/security.txt'

/** Node (the Vite config) and Bun (tests) both have `import.meta.url`; only Bun has `import.meta.dir`. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

/** The file's text for a build at `now`; throws when SECURITY.md names no address or the file would not pass the check. */
export function webSecurityTxt(now: Date = new Date(), securityMarkdown: string = readFileSync(join(REPO_ROOT, 'SECURITY.md'), 'utf8')): string {
  const contact = securityContactOf(securityMarkdown)
  if (!contact) throw new Error('SECURITY.md "How to Report" names no address: the web app\'s /.well-known/security.txt needs one (OPS-05)')
  const text = securityTxtText({ contact, now, policy: SECURITY_POLICY_URL })
  const problems = checkSecurityTxt(text, now)
  if (problems.length > 0) throw new Error(`${SECURITY_TXT_FILE}: ${problems.join('; ')}`)
  return text
}

export function webSecurityTxtPlugin(): Plugin {
  return {
    name: 'nexgile:web-security-txt',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: SECURITY_TXT_FILE, source: webSecurityTxt() })
    },
    configureServer(server) {
      server.middlewares.use(`/${SECURITY_TXT_FILE}`, (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        const text = webSecurityTxt()
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.setHeader('Cache-Control', 'no-cache')
        res.end(req.method === 'HEAD' ? undefined : text)
      })
    },
  }
}
