/**
 * PRQ-7: the socket in a session's folder that `git-sign-nexgile` (`infra/runner/bin/`) asks for the signature of a commit, one JSON
 * line in and one back (`github/line-socket.ts`):
 *
 * - `{ "repository": "<id>", "commit": "<the text of the commit, in base64>" }` answers `{ "signature": "…" }`, or
 *   `{ "error": "<reason>", "message": "…" }` with the sentence that Git prints when it makes no commit.
 *
 * Who asks is not in the request: it is the session whose folder this is. What may be signed is the platform's to say, which reads the
 * text itself. Each request is one `git.sign` line without the text.
 */
import { SIGNED_COMMIT_MAX } from '@nexgile/platform-client/internal'
import { z } from 'zod'
import { startLineSocket, type LineSocket, type SocketAnswer } from '../github/line-socket.ts'
import { logEvent } from '../log.ts'
import { SigningRefusal, signingRefusal } from './signing.ts'

export const SIGN_READ_MS = 10_000
const MAX_CONNECTIONS = 32
/** The text in base64, and what is around it. */
export const MAX_LINE = Math.ceil(SIGNED_COMMIT_MAX / 3) * 4 + 200

const Request = z.strictObject({ repository: z.uuid(), commit: z.base64().min(1) })
export type SignatureAsked = z.infer<typeof Request>

/** `sign` throws a `SigningRefusal`. */
export function startSigningSocket({ path, sign }: { path: string; sign: (asked: SignatureAsked) => Promise<string> }): Promise<LineSocket> {
  const log = (fields: { result: string; repository_id?: string; duration_ms?: number }): void => logEvent('git.sign', fields, fields.result === 'ok' ? 'info' : 'warn')
  const refusal = ({ reason, message }: SigningRefusal): SocketAnswer => ({ error: reason, message })

  async function answer(line: string): Promise<SocketAnswer> {
    const began = performance.now()
    let asked: SignatureAsked
    try {
      asked = Request.parse(JSON.parse(line))
    } catch {
      log({ result: 'bad_request' })
      return refusal(signingRefusal('not_a_commit'))
    }
    const done = (result: string): void => log({ result, repository_id: asked.repository, duration_ms: Math.round(performance.now() - began) })
    try {
      const signature = await sign(asked)
      done('ok')
      return { signature }
    } catch (error) {
      const why = error instanceof SigningRefusal ? error : signingRefusal('away')
      done(why.reason)
      return refusal(why)
    }
  }

  return startLineSocket({ path, name: 'The signing socket', maxBytes: MAX_LINE, readMs: SIGN_READ_MS, maxConnections: MAX_CONNECTIONS, answer, refused: (reason) => log({ result: reason }) })
}
