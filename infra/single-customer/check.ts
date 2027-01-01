/**
 * `check` of an installation on one machine (CTL-10, docs/cloud/single-customer.md#on-one-machine): asks everybody outside without whom nothing works, from where the platform stands, with its
 * settings, its proxy and its authorities, and says of each in words whether it answers. It also compares the clock of this machine with the one of the sign-in. It changes nothing.
 */
import { lookup } from 'node:dns/promises'
import { connect } from 'node:net'

/** Further apart, and what the sign-in says is not valid yet, or no longer. */
export const CLOCK_SECONDS = 60
const WAIT_MS = 10_000

export interface Checked { what: string; where: string; /** Null: it answers. */ problem: string | null }

interface Ways {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  /** Whether a machine with this name is known here. */
  knows: (host: string) => Promise<boolean>
  /** Opens a connection and closes it; fails when nobody is there. */
  opens: (host: string, port: number) => Promise<void>
  now: () => number
}

const WAYS: Ways = {
  fetch: (url, init) => fetch(url, init),
  knows: (host) => lookup(host).then(() => true, () => false),
  opens: (host, port) => new Promise((done, fail) => {
    const socket = connect({ host, port, timeout: WAIT_MS })
    const end = (error?: Error) => { socket.destroy(); error ? fail(error) : done() }
    socket.once('connect', () => end()).once('timeout', () => end(new Error('no answer'))).once('error', (error) => end(error))
  }),
  now: Date.now,
}

const CERTIFICATE = /certificate|self.signed|unable to (?:get|verify)|CERT_/i

function why(error: unknown): string {
  const said = `${(error as { code?: unknown }).code ?? ''} ${error instanceof Error ? error.message : String(error)}`.trim()
  if (CERTIFICATE.test(said)) return 'its certificate is not trusted here: put the one of your authority into secrets/company.pem and say "docker compose run --rm prepare"'
  const by = /tunnel: (\d{3})/.exec(said)?.[1]
  if (by === '407') return 'your proxy asks for a login, and the platform has none: let this machine through without one'
  if (by !== undefined) return `your proxy does not let it through (${by}): put it on the list of what this machine may reach`
  if (/Timeout|timed? ?out|no answer/i.test(said)) return 'it does not answer'
  return `it cannot be reached (${said.slice(0, 120)})`
}

/** The clock of this machine against the time in an answer, in words; null while they agree. */
export function clockProblem(date: string | null, now: number): string | null {
  const theirs = Date.parse(date ?? '')
  if (Number.isNaN(theirs)) return null
  const apart = Math.round((now - theirs) / 1000)
  if (Math.abs(apart) <= CLOCK_SECONDS) return null
  const much = Math.abs(apart) < 120 ? `${Math.abs(apart)} seconds` : `${Math.round(Math.abs(apart) / 60)} minutes`
  return `the clock of this machine is ${much} ${apart > 0 ? 'ahead of' : 'behind'} the one of your sign-in, and nobody gets in like that: let both take the time from the same server`
}

export async function check(env: Record<string, string | undefined>, given: Partial<Ways> = {}): Promise<Checked[]> {
  const ways = { ...WAYS, ...given }
  const set = (name: string) => env[name]?.trim() || null
  const proxy = set('HTTPS_PROXY')
  const lets = env.PLATFORM_PROXY_RESOLVES === '1'
  const found: Checked[] = []

  /** `isOk`: which answer is the right one. Without it each answer is: somebody is there. */
  const ask = async (what: string, url: string | null, isOk?: (answer: Response) => boolean | Promise<boolean>): Promise<Response | null> => {
    const at = url === null ? null : URL.parse(url)
    if (!at) {
      found.push({ what, where: url ?? '', problem: 'platform.env does not say where it is' })
      return null
    }
    try {
      const answer = await ways.fetch(at.href, { redirect: 'manual', signal: AbortSignal.timeout(WAIT_MS) })
      const isRight = isOk ? await isOk(answer) : true
      // it answers the proxy, and the platform looks a name up itself first
      const isHidden = isRight && proxy !== null && !lets && !(await ways.knows(at.hostname))
      found.push({ what, where: at.host, problem: !isRight ? `somebody else answers there (${answer.status})` : isHidden ? 'only your proxy knows this name: say PLATFORM_PROXY_RESOLVES=1 in platform.env' : null })
      return answer
    } catch (error) {
      found.push({ what, where: at.host, problem: why(error) })
      return null
    }
  }

  const issuer = set('PLATFORM_OIDC_ISSUER')
  const answer = await ask('Your sign-in', issuer && `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`, async (got) => got.ok && ((await got.json().catch(() => null)) as { issuer?: unknown } | null)?.issuer === issuer)
  if (answer) found.push({ what: 'The clock', where: 'this machine', problem: clockProblem(answer.headers.get('date'), ways.now()) })

  if ((env.NEXGILE_CLOUD ?? '').trim() === 'aws') await ask('Your key service', set('PLATFORM_KMS_ENDPOINT') ?? `https://kms.${set('AWS_REGION') ?? 'us-east-1'}.amazonaws.com`)
  if (set('GITHUB_APP_ID')) await ask('GitHub', set('GITHUB_API_URL') ?? 'https://api.github.com')

  if (set('PLATFORM_EMAIL_PROVIDER') !== 'none') {
    const mail = URL.parse(set('PLATFORM_SMTP_URL') ?? '')
    const port = Number(mail?.port || (mail?.protocol === 'smtps:' ? 465 : 587))
    if (!mail?.hostname) found.push({ what: 'Your mail server', where: '', problem: 'platform.env names none: PLATFORM_SMTP_URL, or PLATFORM_EMAIL_PROVIDER=none to go without one' })
    else found.push({ what: 'Your mail server', where: `${mail.hostname}:${port}`, problem: await ways.opens(mail.hostname, port).then(() => null, why) })
    // a mailbox of Microsoft 365 that takes no password
    const tenant = set('PLATFORM_SMTP_MICROSOFT_TENANT')
    if (tenant) await ask('The sign-in of your mailbox', `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/v2.0/.well-known/openid-configuration`, (answer) => answer.ok)
  }
  return found
}
