/** A mailbox of Microsoft 365, which takes no password: the token of the application, and what happens without one. The sign-in and the mail server are made up, and answer as Microsoft's pages say. */
import { afterEach, describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importX509, jwtVerify } from 'jose'
import { selfSignedClient } from '../../../../../../infra/dev/certificates.ts'
import { SafeFetchError, type safeFetch } from '../../../http/safe-fetch.ts'
import { microsoftMailTokens, type MicrosoftProof } from '../microsoft.ts'
import { EmailTransientError, type EmailMessage } from '../provider.ts'
import { createSmtpProvider, smtpError } from '../providers/smtp.ts'
import { startFakeSmtp } from './fake-smtp.ts'

const MINUTE = 60_000
const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!()
})

/** Microsoft's sign-in: what it was asked, and a new token each time. `no`: its number for why not. */
function signIn(o: { no?: number; status?: number; fails?: SafeFetchError } = {}) {
  const asked: Array<{ address: string; out: string; form: Record<string, string> }> = []
  const given: string[] = []
  const send = (async (address, { out, body }) => {
    asked.push({ address: String(address), out, form: Object.fromEntries(new URLSearchParams(body as string)) })
    if (o.fails) throw o.fails
    if (o.no === undefined && o.status === undefined) given.push(`token-${given.length + 1}`)
    const said = o.no === undefined && o.status === undefined ? { access_token: given.at(-1), expires_in: 3599 } : { error: 'invalid_client', error_codes: [o.no] }
    return { status: o.status ?? (o.no === undefined ? 200 : 401), headers: new Headers(), body: new Uint8Array(), text: () => JSON.stringify(said), json: () => said }
  }) as typeof safeFetch
  return Object.assign(o, { asked, given, send })
}
const application = (proof: MicrosoftProof = { secret: 'made-up-secret' }) => ({ tenant: 'acme.example', clientId: 'mail-app', proof })
const errorOf = (work: Promise<unknown>): Promise<Error> => work.then(() => { throw new Error('It worked') }, (err: Error) => err)

describe('the token', () => {
  test('is asked for once for an hour, for the mail servers alone, and again five minutes before its end', async () => {
    let now = Date.parse('2027-02-01T08:00:00Z')
    const microsoft = signIn()
    const token = microsoftMailTokens(application(), { now: () => now, send: microsoft.send })
    expect(await Promise.all([token(null), token(null)])).toEqual(['token-1', 'token-1'])
    expect(microsoft.asked).toEqual([{
      address: 'https://login.microsoftonline.com/acme.example/oauth2/v2.0/token', out: 'mail',
      form: { grant_type: 'client_credentials', client_id: 'mail-app', scope: 'https://outlook.office365.com/.default', client_secret: 'made-up-secret' },
    }])
    now += 54 * MINUTE
    expect(await token(null)).toBe('token-1')
    now += 2 * MINUTE
    expect(await token(null)).toBe('token-2')
    // one that was refused is not given again, although it should still hold
    expect(await token('token-2')).toBe('token-3')
    expect(await token('token-2')).toBe('token-3')
  })

  test('with a certificate in place of a secret, a word that only its owner can sign, for this address alone', async () => {
    const own = selfSignedClient()
    const microsoft = signIn()
    await microsoftMailTokens(application({ certificate: `${own.certificate}\n${own.key}` }), { send: microsoft.send })(null)
    const { client_assertion: word, client_assertion_type: kind, client_secret: secret } = microsoft.asked[0]!.form
    expect(kind).toBe('urn:ietf:params:oauth:client-assertion-type:jwt-bearer')
    expect(secret).toBeUndefined()
    const { payload } = await jwtVerify(word!, await importX509(new X509Certificate(own.certificate).toString(), 'PS256'), { audience: microsoft.asked[0]!.address })
    expect(payload).toMatchObject({ iss: 'mail-app', sub: 'mail-app' })
  })

  test('with the token of a pod, which is read again each time, because the cluster renews it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mail-token-'))
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
    const tokenFile = join(folder, 'token')
    const microsoft = signIn()
    const token = microsoftMailTokens(application({ tokenFile }), { send: microsoft.send })
    expect((await errorOf(token(null))).message).toBe('No sign-in to the mailbox at Microsoft 365: the file of PLATFORM_SMTP_MICROSOFT_TOKEN_FILE cannot be read.')
    for (const word of ['first', 'second']) {
      writeFileSync(tokenFile, `${word}\n`)
      await token(microsoft.given.at(-1) ?? null)
    }
    expect(microsoft.asked.map(({ form }) => form.client_assertion)).toEqual(['first', 'second'])
  })

  test.each<[what: string, o: Parameters<typeof signIn>[0], proof: MicrosoftProof, says: string]>([
    ['the secret has ended', { no: 7000222 }, { secret: 'made-up-secret' }, "The app's secret has expired. (AADSTS7000222)"],
    ['the secret is wrong', { no: 7000215 }, { secret: 'made-up-secret' }, "Microsoft refused the app's credential. (AADSTS7000215)"],
    ['Microsoft is away', { status: 503 }, { secret: 'made-up-secret' }, 'Microsoft could not answer the sign-in.'],
    ['nobody is reached', { fails: new SafeFetchError('dns_failed', 'no such host') }, { secret: 'made-up-secret' }, 'login.microsoftonline.com cannot be reached (dns_failed).'],
    ['email is closed here', { fails: new SafeFetchError('closed', 'closed') }, { secret: 'made-up-secret' }, 'this installation lets no email out.'],
    ['no certificate', {}, { certificate: 'made-up' }, 'The certificate cannot be read. Give it as text that starts with -----BEGIN CERTIFICATE-----.'],
  ])('%s: the words say so, without the secret, and the next try asks again', async (_, o, proof, says) => {
    const microsoft = signIn(o)
    const token = microsoftMailTokens(application(proof), { send: microsoft.send })
    const error = await errorOf(token(null))
    expect(error).toBeInstanceOf(EmailTransientError)
    expect(error.message).toBe(`No sign-in to the mailbox at Microsoft 365: ${says}`)
    await errorOf(token(null))
    expect(microsoft.asked).toHaveLength('certificate' in proof ? 0 : 2)
  })
})

describe('an email', () => {
  const email: EmailMessage = { to: 'person@example.test', from: 'Nexgile <no-reply@example.test>', subject: 'A code', text: '123456', html: '<p>123456</p>', headers: {}, idempotencyKey: '0195d8a4-6c1e-7a00-8000-0000000000f1' }
  const send = (provider: ReturnType<typeof createSmtpProvider>) => provider.send(email, AbortSignal.timeout(5000))
  const world = (o: Parameters<typeof signIn>[0] & { takes?: (token: string) => boolean } = {}) => {
    const microsoft = signIn(o)
    const server = startFakeSmtp({ takes: o.takes ?? ((token) => token === microsoft.given.at(-1)) })
    const provider = createSmtpProvider({ url: `smtp://agents%40example.test@127.0.0.1:${server.port}`, requireTls: false, token: microsoftMailTokens(application(), { send: microsoft.send }) })
    cleanups.push(() => server.stop(), () => void provider.close?.())
    return { microsoft, server, provider }
  }

  test('goes out with the token as the mailbox, and the next one with the same token', async () => {
    const { server, provider } = world()
    await send(provider)
    await send(provider)
    expect(server.messages).toHaveLength(2)
    expect(server.logins).toEqual([{ user: 'agents@example.test', token: 'token-1' }, { user: 'agents@example.test', token: 'token-1' }])
  })

  test('goes out with a new token when the first one was taken back', async () => {
    const { microsoft, server, provider } = world()
    await send(provider)
    microsoft.given.push('token-of-nobody')
    await send(provider)
    expect(server.messages).toHaveLength(2)
    expect(server.logins.map(({ token }) => token)).toEqual(['token-1', 'token-1', 'token-3'])
  })

  test('waits while the mailbox does not let the application in, and while there is no token: nobody gives it up', async () => {
    const refused = world({ takes: () => false })
    const error = await errorOf(send(refused.provider))
    expect(error).toBeInstanceOf(EmailTransientError)
    expect(error.message).toContain('SMTP 535')
    expect(refused.microsoft.asked).toHaveLength(2)

    const without = world({ no: 7000222 })
    expect(await errorOf(send(without.provider))).toMatchObject({ name: 'EmailTransientError', message: "No sign-in to the mailbox at Microsoft 365: The app's secret has expired. (AADSTS7000222)" })
    expect(without.server.logins).toEqual([])
  })

  test('waits also with a password, on the day on which passwords are switched off', async () => {
    const server = startFakeSmtp({ takes: () => true })
    const provider = createSmtpProvider({ url: `smtp://agents%40example.test:made-up@127.0.0.1:${server.port}`, requireTls: false })
    cleanups.push(() => server.stop(), () => void provider.close?.())
    const error = await errorOf(send(provider))
    expect(error).toBeInstanceOf(EmailTransientError)
    expect(error.message).toContain('5.7.139')
    expect(server.logins).toEqual([{ user: 'agents@example.test', password: 'made-up' }])
  })

  test.each([
    ['the login is wanted', '530 5.7.57 Client not authenticated to send mail'],
    ['the login is too weak', '534 5.7.9 Please use another way to sign in'],
    ['not in the name of this sender', '550 5.7.60 SMTP; Client does not have permissions to send as this sender'],
    ['not in the name of this sender, said after the text', '554 5.2.252 SendAsDenied; agents@example.test not allowed to send as no-reply@example.test'],
  ])('waits for a fault of the settings: %s', (_, response) => {
    expect(smtpError({ response, responseCode: Number(response.slice(0, 3)) })).toBeInstanceOf(EmailTransientError)
  })
})
