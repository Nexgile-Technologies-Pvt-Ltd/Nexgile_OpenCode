/**
 * The token with which the platform signs in to a mailbox of Microsoft 365, whose mail servers take no password (switched off by default from the end of January
 * 2027, https://techcommunity.microsoft.com/blog/exchange/exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835): as an application with the
 * right `SMTP.SendAsApp`, which the mailbox lets in. Read on 1 January 2027:
 * https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth
 */
import { readFile } from 'node:fs/promises'
import { safeFetch, SafeFetchError, type SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem, MICROSOFT_LOGIN_HOST } from '../../knowledge/connections/kinds.ts'
import { assertionOf, signInProblem } from '../../knowledge/connections/session.ts'
import { EmailTransientError } from './provider.ts'

const SCOPE = 'https://outlook.office365.com/.default'
/** A token lasts about an hour. It is asked for again so long before its end. */
const EARLY_MS = 5 * 60_000
const ASSERTION = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'

/** What the application shows: its secret, a certificate with its key (PEM), or the file of the token that a cluster gives to a pod and renews. */
export type MicrosoftProof = { secret: string } | { certificate: string } | { tokenFile: string }
export interface MicrosoftMailSettings {
  tenant: string
  clientId: string
  proof: MicrosoftProof
}

/** A fault of the settings and not of one email: it waits until somebody has repaired it. */
const failed = (why: string): EmailTransientError => new EmailTransientError(`No sign-in to the mailbox at Microsoft 365: ${why}`)

function whyNot(err: unknown): string {
  if (err instanceof ConnectionProblem) return err.message
  if (err instanceof SafeFetchError) return err.reason === 'closed' ? 'this installation lets no email out.' : `${MICROSOFT_LOGIN_HOST} cannot be reached (${err.reason}).`
  return 'the file of PLATFORM_SMTP_MICROSOFT_TOKEN_FILE cannot be read.'
}

/** Gives the token that holds now. `refused`: the mail server did not take this one, so a new one is asked for. */
export function microsoftMailTokens({ tenant, clientId, proof }: MicrosoftMailSettings, { now = Date.now, send = safeFetch }: { now?: () => number; send?: typeof safeFetch } = {}): (refused: string | null) => Promise<string> {
  const address = `https://${MICROSOFT_LOGIN_HOST}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`
  let kept: { token: string; until: number } | null = null
  let pending: Promise<string> | null = null

  const shown = async (): Promise<Record<string, string>> => {
    if ('secret' in proof) return { client_secret: proof.secret }
    const word = 'tokenFile' in proof ? (await readFile(proof.tokenFile, 'utf8')).trim() : await assertionOf({ certificate: proof.certificate, privateKey: proof.certificate }, clientId, address, now())
    return { client_assertion_type: ASSERTION, client_assertion: word }
  }
  const ask = async (): Promise<string> => {
    let res: SafeResponse
    try {
      const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, scope: SCOPE, ...(await shown()) }).toString()
      res = await send(address, { out: 'mail', method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body })
    } catch (err) {
      throw failed(whyNot(err))
    }
    const said = answerOf(res)
    if (res.status !== 200) throw failed(`${signInProblem(res).message}${said.codes.length > 0 ? ` (AADSTS${said.codes[0]})` : ''}`)
    if (said.token === null) throw failed('the answer of Microsoft has no token in it.')
    kept = { token: said.token, until: now() + said.seconds * 1000 - EARLY_MS }
    return said.token
  }
  return (refused) => {
    if (kept && kept.token !== refused && kept.until > now()) return Promise.resolve(kept.token)
    return (pending ??= ask().finally(() => { pending = null }))
  }
}

function answerOf(res: SafeResponse): { token: string | null; seconds: number; codes: number[] } {
  let value: Record<string, unknown> = {}
  try {
    value = (res.json() ?? {}) as Record<string, unknown>
  } catch {
    // a page of a proxy, for example
  }
  const { access_token: token, expires_in: seconds, error_codes: codes } = value
  return { token: typeof token === 'string' && token !== '' ? token : null, seconds: Number(seconds) || 0, codes: Array.isArray(codes) ? codes.filter((code): code is number => Number.isInteger(code)) : [] }
}
