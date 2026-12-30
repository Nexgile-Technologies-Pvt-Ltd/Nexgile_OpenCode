/** Azure without a key (MDL-1): every way to sign in, against made-up identities and a resource that know who has which right (`testing/azure-identity.ts`). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { yardlyKeys } from '../../../../../infra/dev/fake-business.ts'
import type { ModelAnswer } from '../../contracts/index.ts'
import { localSecrets, type SecretSource } from '../../secrets/index.ts'
import { type MadeUpAzure, type MadeUpClient, type MadeUpIdentity, startAzure } from '../../testing/azure-identity.ts'
import { type MadeUpVendors, startVendors } from '../../testing/vendors.ts'
import { azureCloud, azureTokens } from '../azure.ts'
import { readModelSettings } from '../index.ts'
import { makeClient, PRICES, quickClock, request, REFUND_TOOL } from './setup.ts'

type Loose = Record<string, unknown>
type Failed = Extract<ModelAnswer, { kind: 'failed' }>

const RESOURCE = 'https://contoso-eu.openai.azure.com'
const { client: certificate } = yardlyKeys()
const ROLE = 'Cognitive Services OpenAI User'
const LOAN_AGENTS: MadeUpIdentity = { clientId: 'id-loan-agents', name: 'loan-agents', tenant: 'tenant-1', roles: [ROLE] }
const COFFEE: MadeUpIdentity = { clientId: 'id-coffee', name: 'coffee-machine', tenant: 'tenant-1', roles: [] }

let vendors: MadeUpVendors
let azure: MadeUpAzure
let folder: string
let clock: ReturnType<typeof quickClock>
beforeAll(async () => {
  vendors = await startVendors()
  folder = await mkdtemp(join(tmpdir(), 'azure-'))
  await Promise.all([Bun.write(join(folder, 'pod-token'), 'made-up-pod-token\n'), Bun.write(join(folder, 'client.pem'), `${certificate.certificate}\n${certificate.key}`)])
})
afterAll(async () => {
  await vendors.close()
  await rm(folder, { recursive: true, force: true })
})
beforeEach(async () => {
  clock = quickClock(Date.now())
  azure = await startAzure({ tenant: 'tenant-1', audiences: ['https://cognitiveservices.azure.com', 'https://ai.azure.com'], roles: [ROLE, 'Cognitive Services User'], takesKeys: false }, () => clock.now())
  azure.identities.push(LOAN_AGENTS)
  const client = (id: string, more: Partial<MadeUpClient>): MadeUpClient => ({ ...LOAN_AGENTS, clientId: id, name: `${id}-app`, ...more })
  azure.clients.push(client('with-secret', { secret: 'made-up-client-secret' }), client('with-certificate', { certificate: certificate.certificate }), client('with-pod', { podToken: 'made-up-pod-token' }), client('of-another', { tenant: 'tenant-2', secret: 'made-up-client-secret' }))
  vendors.reset()
  vendors.otherwise = ({ headers }) => {
    const no = azure.refuses(headers.authorization, headers['api-key'] !== undefined)
    return no ? { kind: 'error', ...no } : { kind: 'text' }
  }
})
afterEach(() => azure.close())

/** The addresses of Azure lead to the made-up ones. */
const asked: string[] = []
const fetchHere = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  asked.push(url.host)
  const isSignIn = url.host.startsWith('login.') || url.host === '169.254.169.254' || url.origin === azure.service.url
  return fetch(`${isSignIn ? azure.service.url : vendors.address}${url.pathname}${url.search}`, init)
}
const NO_SECRETS: SecretSource = { read: (place) => Promise.reject(new Error(`somebody read ${JSON.stringify(place)}`)) }

function clientFor(connection: Loose, { model = 'gpt-5.5-eu', secrets = NO_SECRETS, env = {}, ...more }: { model?: string; secrets?: SecretSource; env?: Record<string, string>; hasNewWays?: () => boolean } = {}) {
  const reading = readModelSettings({ connections: { 'azure-eu': { kind: 'azure-openai', address: RESOURCE, ...connection } }, areas: { finance: { main: { connection: 'azure-eu', model, prices: PRICES } } } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  asked.length = 0
  return makeClient(vendors, reading.settings, { ...more, clock, secrets, network: { fetch: fetchHere, secrets: [] }, azure: azureTokens({ fetch: fetchHere, own: secrets, now: () => clock.now(), env }) })
}
const said = async (connection: Loose, more: Parameters<typeof clientFor>[1] = {}): Promise<string> => {
  const answer = await clientFor(connection, more).client.call(request())
  return answer.kind === 'answer' ? answer.message.text : `${answer.code}: ${answer.message}`
}
const after = (seconds: number) => clock.waitUntil(new Date(clock.now().getTime() + seconds * 1000))
const HELLO = 'Hello from the vendor.'
const own = localSecrets({ CLIENT_SECRET: 'made-up-client-secret' })
const ofClient = (clientId: string, more: Loose, tenant = 'tenant-1') => ({ access: { tenant, clientId, ...more } })

describe('a model without a key', () => {
  test('the identity of the machine: no secret is read, and the token is for this service alone', async () => {
    expect(await said({ access: 'machine' })).toBe(HELLO)
    expect(asked).toEqual(['169.254.169.254', 'contoso-eu.openai.azure.com'])
    expect(azure.service.asked).toEqual([{ method: 'GET', path: '/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https%3A%2F%2Fcognitiveservices.azure.com', headers: expect.objectContaining({ metadata: 'true' }), body: '' }])
    const [seen] = vendors.seen
    expect(seen!.headers.authorization).toBe(`Bearer ${azure.given[0]}`)
    expect(seen!.headers['api-key']).toBeUndefined()
    expect(seen!.body.model).toBe('gpt-5.5-eu')
  })

  test.each([
    ['a client with a secret', () => ofClient('with-secret', { secret: { env: 'CLIENT_SECRET' } })],
    ['a client with a certificate', () => ofClient('with-certificate', { certificate: { file: join(folder, 'client.pem') } })],
    ['the account of a pod', () => ofClient('with-pod', { tokenFile: join(folder, 'pod-token') })],
    ['one of several identities', () => ({ access: { identity: 'id-loan-agents' } })],
  ])('%s', async (_, connection) => {
    azure.identities.push(COFFEE)
    expect(await said(connection(), { secrets: own })).toBe(HELLO)
    expect(azure.given).toHaveLength(1)
  })

  test('the identity of an app or a container, which stands in its environment and does not say how long a token holds', async () => {
    const { client } = clientFor({ access: 'machine' }, { env: azure.appEnv })
    for (let at = 0; at < 3; at++) expect((await client.call(request())).kind).toBe('answer')
    expect(azure.service.asked.map(({ path }) => path)).toEqual(['/msi/token?api-version=2019-08-01&resource=https%3A%2F%2Fcognitiveservices.azure.com'])
    await after(3_500)
    expect((await client.call(request())).kind).toBe('answer')
    await after(200)
    expect((await client.call(request())).kind).toBe('answer')
  })

  test('the models of other makers and Claude in Azure, with tools', async () => {
    for (const [api, path] of [['chat', '/openai/v1/chat/completions'], ['messages', '/anthropic/v1/messages'], ['responses', '/openai/v1/responses']] as const) {
      vendors.reset()
      vendors.plan({ kind: 'tool', name: 'get-invoice', input: '{"invoiceId":"INV-1"}' })
      const answer = await clientFor({ access: 'machine', api, address: 'https://contoso-eu.services.ai.azure.com' }).client.call(request({ tools: [REFUND_TOOL] }))
      expect([api, answer.kind === 'answer' && answer.message.toolCalls[0]!.input]).toEqual([api, { invoiceId: 'INV-1' }])
      expect(vendors.seen.map((one) => one.path.split('?')[0])).toEqual([path])
      expect(vendors.seen[0]!.headers['x-api-key']).toBeUndefined()
      expect(vendors.refused).toEqual([])
    }
    expect(azure.service.asked.every(({ path }) => path.endsWith('resource=https%3A%2F%2Fai.azure.com'))).toBe(true)
  })

  test.each([
    ['https://contoso-eu.openai.azure.com', 'login.microsoftonline.com', 'https://cognitiveservices.azure.com'],
    ['https://contoso-eu.openai.azure.com/openai/v1', 'login.microsoftonline.com', 'https://cognitiveservices.azure.com'],
    ['https://contoso-eu.services.ai.azure.com', 'login.microsoftonline.com', 'https://ai.azure.com'],
    ['https://contoso-va.openai.azure.us', 'login.microsoftonline.us', 'https://cognitiveservices.azure.us'],
    ['https://contoso-bj.openai.azure.cn/', 'login.partner.microsoftonline.cn', 'https://cognitiveservices.azure.cn'],
    // a name that only looks like the one of another cloud, and a private door of the company
    ['https://openai.azure.us.example.test', 'login.microsoftonline.com', 'https://cognitiveservices.azure.com'],
    ['https://models.contoso.example', 'login.microsoftonline.com', 'https://cognitiveservices.azure.com'],
  ])('the cloud of %s', async (address, host, audience) => {
    await said({ address, ...ofClient('with-secret', { secret: { env: 'CLIENT_SECRET' } }) }, { secrets: own })
    expect(asked[0]).toBe(host)
    expect(new URLSearchParams(azure.service.asked[0]!.body).get('scope')).toBe(`${audience}/.default`)
  })

  test('another place to sign in and another service, when the settings name them', () => {
    expect(azureCloud({ address: 'https://models.contoso.example', signInAddress: 'https://login.microsoftonline.us', audience: 'api://models' })).toEqual({ signInAddress: 'https://login.microsoftonline.us', audience: 'api://models' })
  })
})

describe('the token', () => {
  test('1,000 requests over two hours, while the identity service is away for a minute each time: none fails, and a token is asked for a few times', async () => {
    const { client } = clientFor({ access: 'machine' })
    let failed = 0
    for (let at = 0; at < 1_000; at++) {
      // it is away in the minute in which a new token is due
      const second = at * 7.2
      const isAway = (second > 3_290 && second < 3_350) || (second > 6_590 && second < 6_650)
      azure.service.fault = isAway ? { status: second < 5_000 ? 429 : 503 } : 'none'
      const answer = await client.call(request())
      if (answer.kind !== 'answer' || answer.tries.length !== 1) failed++
      // the new one is asked for beside the call
      await Bun.sleep(0)
      await after(7.2)
    }
    expect(failed).toBe(0)
    expect(azure.given.length).toBe(3)
    expect(azure.service.asked.length).toBeLessThan(12)
  }, 60_000)

  test('is asked for once, however many calls begin at the same moment', async () => {
    const { client } = clientFor({ access: 'machine' })
    const answers = await Promise.all(Array.from({ length: 50 }, () => client.call(request())))
    expect(answers.filter(({ kind }) => kind === 'answer')).toHaveLength(50)
    expect(azure.service.asked).toHaveLength(1)
    await after(3_301)
    await Promise.all(Array.from({ length: 50 }, () => client.call(request())))
    expect(azure.service.asked).toHaveLength(2)
  })

  test('nobody gives one for a moment: the call is tried again as when the model itself is away', async () => {
    azure.faults.push({ status: 429 }, { status: 503 })
    const answer = await clientFor({ access: 'machine' }).client.call(request())
    expect(answer).toMatchObject({ kind: 'answer', tries: [{ failure: 'server_error' }, { failure: 'server_error' }, { failure: null }] })
    azure.service.fault = { status: 500 }
    const away = (await clientFor({ access: 'machine' }).client.call(request())) as Failed
    expect([away.code, away.message]).toEqual(['server_error', 'The model "gpt-5.5-eu" of the connection "azure-eu" cannot be asked now: The identity service of the machine has a problem (HTTP 500).'])
  })

  test('was taken back before its end: another one at once, and the call goes on', async () => {
    const { client } = clientFor({ access: 'machine' })
    expect((await client.call(request())).kind).toBe('answer')
    azure.revoke()
    expect(await client.call(request())).toMatchObject({ kind: 'answer', tries: [{ failure: null }] })
    expect(azure.given).toHaveLength(2)
  })

  test('a resource that refuses every one does not make us ask for one with each call', async () => {
    azure.identities[0] = { ...LOAN_AGENTS, roles: [] }
    const { client } = clientFor({ access: 'machine' })
    for (let at = 0; at < 10; at++) expect(await client.call(request())).toMatchObject({ kind: 'failed', code: 'not_allowed' })
    expect(azure.service.asked).toHaveLength(2)
    // somebody gives the right, and nothing has to begin again
    azure.identities[0] = LOAN_AGENTS
    await after(61)
    expect((await client.call(request())).kind).toBe('answer')
  })

  test('stands in no message, also when the resource writes it back', async () => {
    vendors.otherwise = ({ headers }) => ({ kind: 'error', status: 401, message: `No: ${headers.authorization} and ${encodeURIComponent(String(headers.authorization))}` })
    const { client, notices } = clientFor(ofClient('with-secret', { secret: { env: 'CLIENT_SECRET' } }), { secrets: own })
    const answer = await client.call(request())
    const all = JSON.stringify([answer, notices])
    expect(all).toContain('[secret]')
    for (const secret of [...azure.given, 'made-up-client-secret']) for (const part of [secret, secret.split('.')[1] ?? secret]) expect(all).not.toContain(part)
  })
})

describe('what is missing is said in one sentence', () => {
  const sentences: Array<[string, () => Promise<string>, string]> = [
    ['the role, with the name of the identity', async () => { azure.identities[0] = { ...LOAN_AGENTS, roles: ['Reader'] }; return said({ access: 'machine' }) }, 'not_allowed: The identity "loan-agents" lacks the role "Cognitive Services OpenAI User" on the resource "contoso-eu", so the model "gpt-5.5-eu" of the connection "azure-eu" does not answer: give it that role in Azure, which holds after up to 5 minutes.'],
    ['another tenant', () => said(ofClient('of-another', { secret: { env: 'CLIENT_SECRET' } }, 'tenant-2'), { secrets: own }), 'not_allowed: The identity "of-another-app" is of the tenant "tenant-2" and the resource "contoso-eu" is not, so the model "gpt-5.5-eu" of the connection "azure-eu" does not answer: take an identity of the tenant that the resource belongs to.'],
    ['a resource that takes no key', () => said({ key: { env: 'KEY' } }, { secrets: localSecrets({ KEY: 'made-up-key' }) }), 'not_allowed: The resource "contoso-eu" takes no key, so the model "gpt-5.5-eu" of the connection "azure-eu" does not answer: write "access" to the connection in place of "key", such as "access: machine" for the identity of this machine.'],
    ['two identities and none is named', async () => { azure.identities.push(COFFEE); return said({ access: 'machine' }) }, 'not_allowed: The model "gpt-5.5-eu" of the connection "azure-eu" cannot be asked: Azure does not let the Runtime in (HTTP 400, invalid_request). This machine has no identity, or it has several: then name one by its client id, as in access: { identity: … }. Look at "models.connections.azure-eu.access" in the settings, or at how it signs in, on the page Models of the Console.'],
    ['an identity that the machine does not have', () => said({ access: { identity: 'id-nobody' } }), 'not_allowed: The model "gpt-5.5-eu" of the connection "azure-eu" cannot be asked: Azure does not let the Runtime in (HTTP 400, invalid_request). This machine has no identity with the client id "id-nobody". Look at "models.connections.azure-eu.access" in the settings, or at how it signs in, on the page Models of the Console.'],
    ['a wrong secret', () => said(ofClient('with-secret', { secret: { env: 'KEY' } }), { secrets: localSecrets({ KEY: 'another' }) }), 'not_allowed: The model "gpt-5.5-eu" of the connection "azure-eu" cannot be asked: Azure does not let the Runtime in (HTTP 401, AADSTS7000215). The secret of the client is wrong. Azure shows its value only once, and the id beside it is not the secret. Look at "models.connections.azure-eu.access" in the settings, or at how it signs in, on the page Models of the Console.'],
    ['a client that is not there', () => said(ofClient('nobody', { secret: { env: 'CLIENT_SECRET' } }), { secrets: own }), 'not_allowed: The model "gpt-5.5-eu" of the connection "azure-eu" cannot be asked: Azure does not let the Runtime in (HTTP 400, AADSTS700016). There is no client with this id in the tenant. Look at "models.connections.azure-eu.access" in the settings, or at how it signs in, on the page Models of the Console.'],
    ['a tenant that is not there', () => said(ofClient('with-secret', { secret: { env: 'CLIENT_SECRET' } }, 'nowhere'), { secrets: own }), 'not_allowed: The model "gpt-5.5-eu" of the connection "azure-eu" cannot be asked: Azure does not let the Runtime in (HTTP 400, AADSTS90002). There is no such tenant in this cloud of Azure. Look at "models.connections.azure-eu.access" in the settings, or at how it signs in, on the page Models of the Console.'],
    ['a secret that is not there', () => said(ofClient('with-secret', { secret: { env: 'NOTHING' } }), { secrets: own }), 'not_allowed: The model "gpt-5.5-eu" of the connection "azure-eu" cannot be asked: The Runtime has nothing to sign in to Azure with. The variable NOTHING is empty or not set.'],
    ['a token for another service', async () => said({ access: 'machine', audience: 'https://vault.azure.net' }), 'not_allowed: The resource "contoso-eu" does not take the sign-in of the identity "loan-agents" at login.microsoftonline.com for https://vault.azure.net, so the model "gpt-5.5-eu" of the connection "azure-eu" does not answer: look at "address", "signInAddress" and "audience" of the connection. The answer was: Azure OpenAI API error (401): {"message":"Access denied due to invalid subscription key or wrong API endpoint.'],
  ]
  test.each(sentences)('%s', async (_, work, sentence) => {
    expect(await work()).toStartWith(sentence)
  })

  const answers: Array<[string, { status: number; code: string; message: string }, Loose, string]> = [
    ['the name of the deployment', { status: 404, code: 'DeploymentNotFound', message: 'The API deployment for this resource does not exist. If you created the deployment within the last 5 minutes, please wait a moment and try again.' }, {}, 'model_gone: The resource "contoso-eu" has no deployment with the name "gpt-5.5-eu", so the connection "azure-eu" cannot use it: "model" is the name that the deployment has in Azure, and a new one answers after up to 5 minutes.'],
    ['the address of the resource itself', { status: 400, code: 'BadRequest', message: 'Please provide a custom subdomain for token authentication, otherwise API key is required.' }, { address: 'https://westeurope.api.cognitive.microsoft.com' }, 'not_allowed: The connection "azure-eu" has the address of a region, where Azure takes no sign-in without a key: write the address of the resource itself, such as https://my-resource.openai.azure.com.'],
    ['a door in the network', { status: 403, code: '403', message: 'Access denied due to Virtual Network/Firewall rules.' }, {}, 'not_allowed: The network rules of the resource "contoso-eu" do not let this machine in, so the model "gpt-5.5-eu" of the connection "azure-eu" does not answer: allow its address there, or give the resource a private endpoint.'],
    ['the other way to a model', { status: 400, code: 'OperationNotSupported', message: 'The responses operation does not work with the specified model, gpt-5.5-eu. Please choose different model and try again.' }, {}, 'bad_request: What is behind the model "gpt-5.5-eu" of the connection "azure-eu" does not answer the way "responses": write "api: chat" to a connection for it, or "api: messages" for Claude.'],
    ['the role for the models of other makers', { status: 401, code: 'PermissionDenied', message: 'The principal `1` lacks the required data action `Microsoft.CognitiveServices/accounts/MaaS/chat/completions/action` to perform `POST` operation.' }, { address: 'https://contoso-eu.services.ai.azure.com', api: 'chat' }, 'not_allowed: The identity "loan-agents" lacks the role "Cognitive Services User" on the resource "contoso-eu", so the model "gpt-5.5-eu" of the connection "azure-eu" does not answer: give it that role in Azure, which holds after up to 5 minutes.'],
  ]
  test.each(answers)('%s', async (_, answer, connection, sentence) => {
    vendors.otherwise = () => ({ kind: 'error', ...answer })
    expect(await said({ access: 'machine', ...connection })).toBe(sentence)
  })

  test('a certificate that has ended is not sent', async () => {
    clock = quickClock(Date.parse('2090-01-01T00:00:00Z'))
    expect(await said(ofClient('with-certificate', { certificate: { file: join(folder, 'client.pem') } }), { secrets: own })).toContain('The certificate of the client has ended on ')
    expect(azure.service.asked).toEqual([])
  })
})

describe('the settings', () => {
  const problems = (connection: Loose): string[] => {
    const reading = readModelSettings({ connections: { a: { kind: 'azure-openai', address: RESOURCE, ...connection } }, areas: {} })
    return reading.ok ? [] : reading.problems.map(({ field, message }) => `${field.replace('models.connections.a.', '')}: ${message}`)
  }
  const key = { env: 'KEY' }
  test.each([
    [{}, ['key: is missing: write "key", or "access" for a sign-in without a key, such as access: machine']],
    [{ key, access: 'machine' }, ['access: stands beside "key". Take one of the two']],
    [{ key, audience: 'https://ai.azure.com', signInAddress: 'https://login.microsoftonline.us' }, ['signInAddress: is for a connection with "access"', 'audience: is for a connection with "access"']],
    [{ access: 'machine', address: 'http://contoso.example' }, ['address: has to begin with https://, because a token goes there']],
    [{ key, api: 'chat', apiVersion: '2025-04-01-preview' }, ['apiVersion: is for the way "responses". With "chat" leave it out']],
    [{ access: { tenant: 't', clientId: 'c' } }, ['access: use machine, { identity: … } for one of several identities of the machine, or { tenant: …, clientId: … } with a secret, a certificate or a tokenFile']],
    [{ access: { tenant: 't', clientId: 'c', secret: 'typed-secret' } }, ['access: use machine, { identity: … } for one of several identities of the machine, or { tenant: …, clientId: … } with a secret, a certificate or a tokenFile']],
    [{ key, apiVersion: '2025-04-01-preview' }, []],
    [{ access: { tenant: 't', clientId: 'c', certificate: { file: '/c.pem' }, password: key }, api: 'messages' }, []],
  ] as Array<[Loose, string[]]>)('%j', (connection, expected) => expect(problems(connection)).toEqual(expected))

  test('in an area without the part "models", nothing is asked, and the sentence says how to switch it on', async () => {
    const { client, notices } = clientFor({ access: 'machine' }, { hasNewWays: () => false })
    const answer = (await client.call(request())) as Failed
    expect([answer.code, answer.message]).toEqual(['not_set_up', 'The model "gpt-5.5-eu" of the connection "azure-eu" is not set up. The answer was: It has a sign-in without a key, a new part of the models that is off in this area. An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside "Several models for each role". Whoever runs the Runtime can do the same with "features: [models]" in its settings file.'])
    expect(notices).toHaveLength(1)
    expect([...azure.service.asked, ...vendors.seen]).toEqual([])
  })
})
