/** Where a card can lie by what somebody has typed, and a skill of a card as a file that a package takes as it stands (OPN-3, #2059). */
import { describe, expect, test } from 'bun:test'
import { type AgentCard, CARD_PATH, readCard, skillKey } from '@nexgile/agent-spec/a2a'
import { ActionSchema, ReadSchema } from '@nexgile/agent-spec/schema'
import { skillsSeen } from '@nexgile/agent-runtime/connectors/a2a'
import { parse } from 'yaml'
import { fileOfSkill } from '../mcp-package-file.ts'
import { placesOfCard } from '../other-agents-page.ts'

const HOST = 'https://freight.example.com'
const [NEW, OLD] = ['/.well-known/agent-card.json', '/.well-known/agent.json']

describe('where the card can lie', () => {
  test('a host alone, with and without the encrypted line in front', () => {
    expect(CARD_PATH).toBe(NEW)
    for (const typed of ['freight.example.com', ' freight.example.com/ ', HOST, `${HOST}/`, `${HOST}/#top`]) expect(placesOfCard(typed)).toEqual([HOST + NEW, HOST + OLD])
    expect(placesOfCard('localhost:4154')).toEqual([`https://localhost:4154${NEW}`, `https://localhost:4154${OLD}`])
    expect(placesOfCard('http://127.0.0.1:4154')).toEqual([`http://127.0.0.1:4154${NEW}`, `http://127.0.0.1:4154${OLD}`])
  })
  test('the card itself, then the usual places of its host', () => {
    expect(placesOfCard(`${HOST}/agents/parcel.json`)).toEqual([`${HOST}/agents/parcel.json`, HOST + NEW, HOST + OLD])
    expect(placesOfCard(HOST + NEW)).toEqual([HOST + NEW, HOST + OLD])
    // a word in the address is part of it
    expect(placesOfCard(`${HOST}/card.json?for=acme`)![0]).toBe(`${HOST}/card.json?for=acme`)
  })
  test('of a host with several agents, the place below the one that is meant', () => {
    expect(placesOfCard(`${HOST}/a2a/freight/`)).toEqual([`${HOST}/a2a/freight/`, `${HOST}/a2a/freight${NEW}`, HOST + NEW, HOST + OLD])
  })
  test('what is no address', () => {
    for (const typed of ['', '   ', 'two words', 'mailto:a@b.example', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://freight.example.com', 'https://', '//']) expect([typed, placesOfCard(typed)]).toEqual([typed, null])
  })
})

const cardWith = (skill: object): AgentCard => {
  const read = readCard({
    name: 'Freight agent', description: 'Says where a shipment is.', version: '3.1', protocolVersion: '1.0', capabilities: {}, defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'],
    supportedInterfaces: [{ url: `${HOST}/a2a`, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }], skills: [{ id: 'find', name: 'Find', description: 'Finds it.', tags: ['freight'], ...skill }],
  })
  if (!read.ok) throw new Error(JSON.stringify(read))
  return read.card
}
async function fileOf(skill: { id: string; name?: string; description?: string; examples?: string[] }, way: 'reads' | 'changes' | null = 'reads') {
  const seen = (await skillsSeen(cardWith(skill))).find(({ definition }) => definition.name === skillKey(skill.id))!
  const { text, problem } = fileOfSkill('freight', skill.id, seen, way, '2027-01-04')
  const [, kind, id] = /^# ontology\/(reads|actions)\/([\w-]+)\.yaml\n/.exec(text)!
  const entry = parse(text) as Record<string, any>
  expect((kind === 'reads' ? ReadSchema : ActionSchema).safeParse(entry).error?.issues ?? []).toEqual([])
  expect(entry).toMatchObject({ id, state: 'draft', owner: 'role:write-who-answers' })
  return { text, problem, entry, kind }
}

describe('a skill as a file of a package', () => {
  test('one that only reads is a read that the agent itself may be asked back about', async () => {
    const { entry, kind, problem } = await fileOf({ id: 'find-shipment' })
    expect([kind, problem]).toEqual(['reads', null])
    expect(entry.connection).toBe('freight')
    expect(entry.call).toEqual({ skill: 'find-shipment', digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/), message: '${input.question}', asks_back: 'agent' })
  })
  test('one that changes something is an action, and a person answers what it asks back', async () => {
    const { entry, kind } = await fileOf({ id: 'change-day' }, 'changes')
    expect(kind).toBe('actions')
    expect(entry.call).toMatchObject({ skill: 'change-day', message: '${input.order}', asks_back: 'person' })
  })
  test('one that nobody has allowed says so, and is still a file', async () => {
    expect((await fileOf({ id: 'find-shipment' }, null)).problem).toContain('has not allowed')
  })
  test('an id that no package can name is told as that', async () => {
    for (const id of ['- a\n- b', 'a\tb', 'a'.repeat(201), 'a\u0000b']) expect([id, (await skillsSeen(cardWith({ id })))[0]!.problem]).toEqual([id, expect.stringContaining('No package can name this skill')])
  })
  test('names with quotes, signs of YAML and other letters come back as they are', async () => {
    for (const id of ['rotate-secret', 'say "hello"', "it's: {a}", '# no comment', '貨物を探す', '- a', '${input.x}', 'constructor', 'con', 'a'.repeat(200)]) {
      const { entry, text } = await fileOf({ id, name: id, description: `${id}\n---\nstate: approved`, examples: [`${id} ?`] })
      expect(entry.call.skill).toBe(id)
      expect(entry.state).toBe('draft')
      // one document, and nothing of the card is a line of its own in it
      expect(text.split('\n').filter((line) => line === '---' || line === 'state: approved')).toEqual([])
    }
  })
})
