/** What the services of the clouds call somebody, an entry and a place, and which settings are none (REM-1). */
import { describe, expect, test } from 'bun:test'
import { placeOfOwner, SCOPES } from '../azure-foundry.ts'
import { awsKeyParts, ServiceIdentities } from '../identities.ts'
import { MEMORY_SERVICES } from '../kinds.ts'
import { madeUpOwnMemory } from '../../../testing/made-up-own-memory.ts'
import { nameOfOwner } from '../owners.ts'
import { isMachineSignIn, isSamePlace, memoryServiceSchema } from '../settings.ts'
import { idOfEntry } from '../vertex-memory-bank.ts'
import { fastClock } from './world.ts'

const SPACE = 'nexgile-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000'

describe('the name of an owner', () => {
  const names = ['customer:C-1', 'customer:Zoë O’Neil & Söhne/#?%', 'customer:' + 'x'.repeat(190), 'customer:<b>é</b> 🙂', 'customer:שלום', 'customer: \n\t', 'everybody', 'customer:sha256:abc']
  test('has letters and digits alone, 40 of them, whatever stands in it, and every one has another one', () => {
    for (const about of names) expect(nameOfOwner(SPACE, about)).toMatch(/^[0-9a-f]{40}$/)
    expect(new Set(names.map((about) => nameOfOwner(SPACE, about))).size).toBe(names.length)
  })
  test('is the same each time, also when an umlaut is written in two signs, and another one in another area', () => {
    expect(nameOfOwner(SPACE, 'customer:Zoe\u0308')).toBe(nameOfOwner(SPACE, 'customer:Zoë'))
    expect(nameOfOwner(SPACE, 'customer:C-1')).not.toBe(nameOfOwner(`${SPACE}1`, 'customer:C-1'))
  })
  test('nobody finds out by trying names without the space who it is', () => {
    expect(nameOfOwner(SPACE, 'customer:C-1')).not.toBe(nameOfOwner('', 'customer:C-1'))
  })
  test('10,000 owners share the scopes of Azure evenly', () => {
    const counts = new Array<number>(SCOPES).fill(0)
    for (let at = 0; at < 10_000; at++) counts[placeOfOwner(nameOfOwner(SPACE, `customer:C-${at}`))]!++
    expect(Math.min(...counts)).toBeGreaterThan(10_000 / SCOPES / 1.5)
    expect(Math.max(...counts)).toBeLessThan((10_000 / SCOPES) * 1.5)
  })
})

test('the id of an entry at Google is one that Google takes, also for a very long one', () => {
  expect(idOfEntry('memory-0199AAAA-bbbb-7ccc-8ddd-eeeeffff0000/12')).toBe('m-0199aaaabbbb7ccc8dddeeeeffff0000-12')
  const long = [idOfEntry(`memory-${'a'.repeat(80)}/1`), idOfEntry(`memory-${'a'.repeat(80)}/2`)]
  for (const id of long) expect(id).toMatch(/^[a-z][a-z0-9-]{0,61}[a-z0-9]$/)
  expect(long[0]).not.toBe(long[1])
  expect(() => idOfEntry('something else')).toThrow('is no key of an entry')
})

test('an access key of AWS is its id, a colon and its secret, and a third part for a session', () => {
  expect(awsKeyParts(' MADEUP:se/cr+et ')).toEqual({ accessKeyId: 'MADEUP', secretAccessKey: 'se/cr+et' })
  expect(awsKeyParts('MADEUP:secret:session')).toEqual({ accessKeyId: 'MADEUP', secretAccessKey: 'secret', sessionToken: 'session' })
  for (const wrong of ['', 'MADEUP', 'MADEUP:', ':secret', 'MADEUP:secret:', 'a:b:c:d', 'MADEUP: secret']) expect(awsKeyParts(wrong)).toBeNull()
})

describe('the settings', () => {
  const YES = { textsLeaveTheNetwork: true } as const
  const read = (kind: keyof typeof MEMORY_SERVICES, value: object) => {
    const got = memoryServiceSchema(MEMORY_SERVICES[kind]).safeParse(value)
    return got.success ? got.data : got.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`)
  }
  const AWS = { region: 'eu-central-1', memory: 'agents-Ab12Cd34Ef' }

  test('of Amazon: a region and a memory, and the role of the machine when nobody says otherwise', () => {
    const settings = read('agentcore', { place: AWS, ...YES })
    expect(settings).toEqual({ place: AWS, signIn: 'machine', ...YES })
    if (Array.isArray(settings)) throw new Error('no settings')
    expect([MEMORY_SERVICES.agentcore.addressOf(settings), isMachineSignIn(settings)]).toEqual(['https://bedrock-agentcore.eu-central-1.amazonaws.com', true])
    expect(read('agentcore', { place: AWS, signIn: 'key', ...YES })).toMatchObject({ key: 'stored' })
    expect(read('agentcore', { place: { ...AWS, memory: 'arn:aws:bedrock-agentcore:eu-central-1:123456789012:memory/agents-Ab12Cd34Ef' }, signIn: 'key', key: { vault: 'secret/data/aws#key' }, ...YES })).toMatchObject({ key: { vault: 'secret/data/aws#key' } })
  })
  test('what is missing, has another form or belongs to another way of signing in is named', () => {
    expect(read('agentcore', { place: { region: 'Frankfurt' }, ...YES })).toEqual(['place.region use the name of an AWS region, such as eu-central-1', 'place.memory is missing: use the id of the memory, such as agents-Ab12Cd34Ef, or its ARN'])
    expect(read('agentcore', { place: { region: 'eu-central-1' }, ...YES })).toEqual(['place.memory is missing: use the id of the memory, such as agents-Ab12Cd34Ef, or its ARN'])
    expect(read('agentcore', { place: AWS, key: 'stored', ...YES })).toEqual(['key is not needed: the Runtime signs in as what it is in the cloud'])
    expect(read('agentcore', { place: AWS, signIn: 'workload', ...YES })).toEqual([expect.stringMatching(/^signIn /)])
    expect(read('agentcore', { place: { ...AWS, project: 'x' }, ...YES })).toEqual([expect.stringMatching(/^place /)])
    expect(read('agentcore', { place: AWS })).toEqual([expect.stringMatching(/^textsLeaveTheNetwork has to be true/)])
    expect(read('agentcore', { address: 'http://10.0.0.1', place: AWS, ...YES })).toEqual([expect.stringMatching(/^address use an address such as/)])
  })
  test('of Azure: the address of the project, and who the client is when there is a secret', () => {
    const address = 'https://acme.services.ai.azure.com/api/projects/agents'
    const client = '00000000-0000-4000-8000-000000000001'
    expect(read('azurefoundry', { address, place: { store: 'agents' }, ...YES })).toEqual({ address, place: { store: 'agents' }, signIn: 'machine', ...YES })
    expect(read('azurefoundry', { address, place: { store: 'agents', client }, signIn: 'workload', ...YES })).toMatchObject({ signIn: 'workload' })
    expect(read('azurefoundry', { place: { store: 'agents' }, ...YES })).toEqual([expect.stringMatching(/^address /)])
    expect(read('azurefoundry', { address, place: { store: 'agents' }, signIn: 'key', ...YES })).toEqual([expect.stringMatching(/^place\.tenant is missing/), expect.stringMatching(/^place\.client is missing/)])
    expect(read('azurefoundry', { address, place: { store: 'agents', tenant: 'acme.example' }, ...YES })).toEqual(['place.tenant is nothing that this way of signing in needs'])
    // what the pod signs in with goes to Microsoft, and to no address that somebody has typed
    expect(read('azurefoundry', { address, place: { store: 'agents' }, signIn: 'workload', signInAddress: 'https://login.example.test', ...YES })).toEqual([expect.stringMatching(/^signInAddress /)])
  })
  test('of Google: a project, a region and an instance of Agent Engine', () => {
    const place = { project: 'acme-agents', region: 'europe-west4', engine: '1234567890123456789' }
    const settings = read('vertex', { place, ...YES })
    if (Array.isArray(settings)) throw new Error(settings.join())
    expect(MEMORY_SERVICES.vertex.addressOf(settings)).toBe('https://europe-west4-aiplatform.googleapis.com')
    expect(read('vertex', { place: { ...place, project: 'Acme Agents', region: '../..' }, ...YES })).toEqual([expect.stringMatching(/^place\.project /), expect.stringMatching(/^place\.region /)])
  })
  test('another region or another memory is another place, and another key or another way of signing in is not', () => {
    const kind = MEMORY_SERVICES.agentcore
    const settings = { place: AWS, signIn: 'machine', ...YES } as const
    expect(isSamePlace(kind, settings, { ...settings, signIn: 'key', key: 'stored' })).toBe(true)
    expect(isSamePlace(kind, settings, { ...settings, place: { ...AWS, region: 'eu-west-1' } })).toBe(false)
    expect(isSamePlace(kind, settings, { ...settings, place: { ...AWS, memory: 'others-Ab12Cd34Ef' } })).toBe(false)
  })
})

test('a service of a company\'s own: a trial whose time is up in the middle takes away what it has written', async () => {
  const made = madeUpOwnMemory()
  await made.service.open()
  try {
    const ends = new AbortController()
    let [asked, most] = [0, 0]
    const fetch: typeof made.fetch = async (...given) => {
      if (++asked === 60) ends.abort()
      const answer = await made.fetch(...given)
      most = Math.max(most, made.kept.size)
      return answer
    }
    const settings = memoryServiceSchema(MEMORY_SERVICES.own).parse(made.setting())
    const clock = fastClock({ from: Date.now(), times: 20 })
    const trial = await MEMORY_SERVICES.own.trial({ settings, key: async () => made.key, fetch, identities: new ServiceIdentities({ fetch, clock }) }, { waitMs: 2_000, clock, signal: ends.signal, mayLearn: true })
    expect(trial).toMatchObject({ ok: false, problem: 'away', message: 'It did not answer in time.' })
    expect([most > 1, made.shown()]).toEqual([true, []])
  } finally {
    await made.service.close()
  }
}, 30_000)
