/** Who answers an installation from where it stands, and whether its clock is right (CTL-10, ../check.ts). */
import { describe, expect, test } from 'bun:test'
import { check, clockProblem } from '../check.ts'

const NOW = Date.parse('2027-01-01T10:00:00Z')
const ENV = {
  PLATFORM_OIDC_ISSUER: 'https://login.acme.test/', NEXGILE_CLOUD: 'aws', AWS_REGION: 'eu-central-1', GITHUB_APP_ID: '7', GITHUB_API_URL: 'https://github.acme.test/api/v3',
  PLATFORM_SMTP_URL: 'smtps://cowork:secret@mail.acme.test',
}
const said = { issuer: 'https://login.acme.test/' }
const opened: string[] = []
const ways = (o: { date?: string; login?: unknown; fails?: Record<string, string>; unknown?: string[] } = {}) => ({
  now: () => NOW,
  knows: async (host: string) => !o.unknown?.includes(host),
  opens: async (host: string, port: number) => {
    opened.push(`${host}:${port}`)
    if (o.fails?.[host]) throw new Error(o.fails[host])
  },
  fetch: async (url: string) => {
    const { hostname } = new URL(url)
    if (o.fails?.[hostname]) throw Object.assign(new Error('fetch failed'), { code: o.fails[hostname] })
    return hostname === 'login.acme.test' ? Response.json(o.login ?? said, { headers: { date: new Date(o.date ?? NOW).toUTCString() } }) : new Response('who are you', { status: 403 })
  },
})
const problems = async (...args: Parameters<typeof check>) => Object.fromEntries((await check(...args)).filter((one) => one.problem !== null).map((one) => [one.what, one.problem]))

describe('check', () => {
  test('everybody answers: each of them is named with the place where it was asked, and no password is', async () => {
    const found = await check(ENV, ways())
    expect(found.map((one) => [one.what, one.where, one.problem])).toEqual([
      ['Your sign-in', 'login.acme.test', null], ['The clock', 'this machine', null], ['Your key service', 'kms.eu-central-1.amazonaws.com', null], ['GitHub', 'github.acme.test', null], ['Your mail server', 'mail.acme.test:465', null],
    ])
    expect(JSON.stringify(found)).not.toContain('secret')
  })

  test('who does not answer is named with the reason, and the others are asked all the same', async () => {
    const found = await problems(ENV, ways({ fails: { 'github.acme.test': 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'kms.eu-central-1.amazonaws.com': 'ConnectionRefused', 'mail.acme.test': 'no answer' } }))
    expect(Object.keys(found)).toEqual(['Your key service', 'GitHub', 'Your mail server'])
    expect(found.GitHub).toContain('secrets/company.pem')
    expect(found['Your key service']).toContain('ConnectionRefused')
    expect(found['Your mail server']).toBe('it does not answer')
  })

  test('a page that is not the sign-in, such as the one of a filter, is not taken for it', async () => {
    expect((await problems(ENV, ways({ login: { issuer: 'https://another.test' } })))['Your sign-in']).toBe('somebody else answers there (200)')
  })

  test('without a mail server nobody looks for one; with neither it says what is missing', async () => {
    opened.length = 0
    expect(await problems({ ...ENV, PLATFORM_EMAIL_PROVIDER: 'none' }, ways())).toEqual({})
    expect(opened).toEqual([])
    expect(Object.keys(await problems({ PLATFORM_SMTP_URL: '' }, ways()))).toEqual(['Your sign-in', 'Your mail server'])
  })

  test('a mailbox of Microsoft 365 that takes no password: also the sign-in of its tenant is asked', async () => {
    const mailbox = { ...ENV, PLATFORM_SMTP_URL: 'smtp://agents%40acme.test@smtp.office365.com:587?requireTLS=true', PLATFORM_SMTP_MICROSOFT_TENANT: 'acme.test' }
    const found = await check(mailbox, ways())
    // the made-up world knows no such tenant
    expect(found.slice(-2).map((one) => [one.what, one.where, one.problem])).toEqual([['Your mail server', 'smtp.office365.com:587', null], ['The sign-in of your mailbox', 'login.microsoftonline.com', 'somebody else answers there (403)']])
    expect(await problems(mailbox, { ...ways(), fetch: async (url) => (url === 'https://login.microsoftonline.com/acme.test/v2.0/.well-known/openid-configuration' ? Response.json({}) : ways().fetch(url)) })).toEqual({})
  })

  test('behind a proxy a name that only the proxy knows needs its setting', async () => {
    const through = { ...ENV, HTTPS_PROXY: 'http://proxy.acme.test:3128' }
    const unknown = ['login.acme.test']
    expect((await problems(through, ways({ unknown })))['Your sign-in']).toContain('PLATFORM_PROXY_RESOLVES=1')
    expect(await problems({ ...through, PLATFORM_PROXY_RESOLVES: '1' }, ways({ unknown }))).toEqual({})
    expect(await problems(through, ways())).toEqual({})
  })

  test('the clock may be a minute away from the one of the sign-in, and no more', async () => {
    expect((await problems(ENV, ways({ date: '2027-01-01T09:53:00Z' })))['The clock']).toContain('7 minutes ahead of')
    expect(clockProblem('Fri, 01 Jan 2027 10:01:30 GMT', NOW)).toContain('90 seconds behind')
    expect([clockProblem('Fri, 01 Jan 2027 10:01:00 GMT', NOW), clockProblem(null, NOW), clockProblem('soon', NOW)]).toEqual([null, null, null])
  })
})
