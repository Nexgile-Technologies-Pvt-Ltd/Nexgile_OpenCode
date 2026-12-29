/** The signed statement in SAML 2.0, with which a program gets a token at SAP SuccessFactors (RFC 7522). */
import { describe, expect, test } from 'bun:test'
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { CallFailure } from '../../../failure.ts'
import { privateKeyIn } from '../../../../secrets/keys.ts'
import { askForTokens, type Client, TokenRefused } from '../../../token-service.ts'
import { signedStatement } from '../saml.ts'
import type { StatementSettings } from '../settings.ts'
import { RSA_OF_THE_RFC } from './rfc-7515.ts'

const { key } = privateKeyIn(JSON.stringify(RSA_OF_THE_RFC))
const NOW = new Date('2027-03-31T09:00:00Z')
const SETTINGS: StatementSettings = { as: 'saml', issuer: 'www.successfactors.com', subject: 'agents', audience: 'www.successfactors.com', seconds: 600, says: { api_key: 'NWQ', use_username: 'true' } }
const RECIPIENT = 'https://api4.example.test/oauth/token'
const made = (settings: Partial<StatementSettings> = {}, id?: string) => signedStatement({ ...SETTINGS, ...settings }, { key, chain: [] }, { recipient: RECIPIENT, now: NOW, system: 'people', ...(id !== undefined && { id }) })
const xmlOf = (statement: string) => Buffer.from(statement, 'base64').toString('utf8')

describe('a signed statement', () => {
  test('is the very text that two other programs have found to be signed rightly', () => {
    // xml-crypto 6.4.0 and lxml 6.1.3 with cryptography read exactly this one on 29 December 2026, with every sign in it that has to be written in another way
    const statement = signedStatement(
      { ...SETTINGS, subject: 'agents & <co> "x"\r\nü', says: { api_key: 'NWQ&<>"\t', use_username: 'true' } },
      { key, chain: [] },
      { recipient: `${RECIPIENT}?a=1&b="2"`, now: NOW, system: 'people', id: '_1' },
    )
    expect(createHash('sha256').update(statement).digest('hex')).toBe('871fce1fad72f8e8253c983467b00984f0ebb3f72f615e1dad73d7355f4c2c2a')
  })

  test('says who, for whom, where and how long, and begins a little before now', () => {
    const xml = xmlOf(made({}, '_1'))
    for (const part of [
      '<saml2:Issuer>www.successfactors.com</saml2:Issuer>', '>agents</saml2:NameID>', `NotOnOrAfter="2027-03-31T09:09:30Z" Recipient="${RECIPIENT}"`,
      '<saml2:Conditions NotBefore="2027-03-31T08:59:30Z" NotOnOrAfter="2027-03-31T09:09:30Z">', '<saml2:Audience>www.successfactors.com</saml2:Audience>',
      '<saml2:Attribute Name="api_key"><saml2:AttributeValue>NWQ</saml2:AttributeValue></saml2:Attribute>',
    ]) expect(xml).toContain(part)
    expect(xml).not.toContain('KeyInfo')
  })

  test('has a number that is never used again, and one other letter breaks the digest and with it the signature', () => {
    const [one, other] = [xmlOf(made()), xmlOf(made())]
    expect(one).not.toBe(other)
    const isRight = (xml: string) => {
      const [signature] = /<ds:Signature .*<\/ds:Signature>/.exec(xml)!
      const digest = createHash('sha256').update(xml.replace(signature, '')).digest('base64')
      const [signed] = /<ds:SignedInfo>.*<\/ds:SignedInfo>/.exec(signature)!
      const text = signed.replace('<ds:SignedInfo>', '<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">')
      return signed.includes(`>${digest}<`) && verify('sha256', Buffer.from(text), createPublicKey(key), Buffer.from(/<ds:SignatureValue>(.*)<\/ds:SignatureValue>/.exec(signature)![1]!, 'base64'))
    }
    expect([one, one.replace('>agents<', '>admin<'), one.replace('NWQ', 'NWX')].map(isRight)).toEqual([true, false, false])
  })

  test('is not made with a key that is too short or of another kind', () => {
    for (const [privateKey, words] of [[generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey, 'too short'], [generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey, 'needs one of RSA']] as const) {
      const make = () => signedStatement(SETTINGS, { key: privateKey, chain: [] }, { recipient: RECIPIENT, now: NOW, system: 'people' })
      expect(make).toThrow(CallFailure)
      expect(make).toThrow(words)
    }
  })
})

describe('the question for a token with it', () => {
  const client: Client = { settings: { token_url: RECIPIENT, client_id: 'NWQ' }, secret: null, system: 'people', proof: { as: 'saml', make: () => 'c3RhdGVtZW50', beside: { company_id: 'acme', new_token: 'true' } } }
  const asking = (answer: Response) => {
    const seen: Array<{ url: string; form: Record<string, string>; headers: Headers }> = []
    const tokens = askForTokens(client, { grant_type: 'client_credentials' }, { now: () => NOW, fetch: async (url, init) => { seen.push({ url: String(url), form: Object.fromEntries(new URLSearchParams(String(init?.body))), headers: new Headers(init?.headers) }); return answer } })
    return { seen, tokens }
  }
  test('has the statement as the grant, the client, and what the system wants beside it', async () => {
    const { seen, tokens } = asking(Response.json({ access_token: 'a-token', token_type: 'Bearer', expires_in: 86_399 }))
    expect((await tokens).access).toBe('a-token')
    expect(seen).toEqual([{ url: RECIPIENT, form: { company_id: 'acme', new_token: 'true', client_id: 'NWQ', grant_type: 'urn:ietf:params:oauth:grant-type:saml2-bearer', assertion: 'c3RhdGVtZW50' }, headers: expect.any(Headers) }])
    expect(seen[0]!.headers.get('authorization')).toBeNull()
  })
  test('a no of the service is about the settings, and nobody is told to sign in again', async () => {
    const { tokens } = asking(Response.json({ errorHttpCode: '401', errorMessage: 'Unable to authenticate the client (Login failed - invalid user)' }, { status: 401 }))
    const refused = await tokens.catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(TokenRefused)
    expect(refused).toMatchObject({ isOver: false, isOfClient: true })
    expect((refused as Error).message).toContain('gives no access (HTTP 401). The client, its key, or what "signed" says')
  })
})
