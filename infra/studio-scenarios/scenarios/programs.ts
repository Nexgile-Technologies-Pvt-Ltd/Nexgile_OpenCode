/** Programs of others that ask an agent, and programs that work with Studio (docs/agents/asked-by-others.md, studio-for-programs.md). */
import { bench, invoice, PACKAGE, ref } from '../bench.ts'
import { at, atWorkWith, DESK_URL, lead, parts, until } from '../parts.ts'
import { API, owner, stranger } from '../people.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { atTheEnd, ORG, project, runnable, studio } from '../studio.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>, needs?: Scenario['needs']): Scenario => ({ id, area: 'programs', kind, priority, title, steps, expected, run, ...(needs && { needs }) })

interface Key { id: string; key: string }
const madeKey = async (name: string): Promise<Key> => {
  const by = await lead(), made = await by.take<Key>(at('/access-keys'), { method: 'POST', body: { name: `${name} ${ref()}`, role: 'caller', endsAt: new Date(Date.now() + 3_600_000).toISOString() } })
  atTheEnd(() => by.ask(at(`/access-keys/${made.id}`), { method: 'DELETE' }))
  return made
}
interface Offer { kind: string; package: string; name: string; version: number; on: boolean; card: string | null }
interface Asked { on: boolean; version: number; offers: Offer[] }
const asked = async () => (await lead()).take<Asked>(at('/asked'))
/** Lets this program, and no other, ask for the workflow that reads an invoice. */
async function offered(key: Key): Promise<string> {
  await atWorkWith(bench())
  const by = await lead(), before = await asked()
  if (!before.on) await by.take(at('/asked/switch'), { method: 'POST', body: { on: true, seen: before.version, reason: 'A scenario' } })
  const offer = await until('the workflow among those that can be asked', async () => (await asked()).offers.find((one) => one.package === PACKAGE && one.name === 'look'), 15)
  const { card } = await by.take<{ card: string }>(at('/asked/offers'), { method: 'POST', body: { kind: 'workflow', package: PACKAGE, name: 'look', on: true, callers: [key.id], seen: offer.version, reason: 'A scenario' } })
  atTheEnd(async () => {
    const now = (await asked()).offers.find((one) => one.package === PACKAGE && one.name === 'look')!
    await by.ask(at('/asked/offers'), { method: 'POST', body: { kind: 'workflow', package: PACKAGE, name: 'look', on: false, callers: [], seen: now.version, reason: 'The scenario is over' } })
  })
  // the card names the address of the installation; here it is the Console, which passes everything on
  return `${DESK_URL}${new URL(card).pathname}`
}
const ask = async (address: string, key: string | null, body: unknown) => {
  const response = await fetch(address, { method: 'POST', headers: { 'content-type': 'application/json', 'a2a-version': '1.0', ...(key && { authorization: `Bearer ${key}` }) }, body: JSON.stringify(body) })
  const text = await response.text()
  return { status: response.status, text, body: JSON.parse(text || 'null') as any }
}
const message = (id: string, data: unknown) => ({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: { messageId: id, role: 'ROLE_USER', parts: [{ data }] } } })

const scenarios: Scenario[] = [
  row('PRG-001', 'Security', 'P0', 'An agent of another platform asks for a workflow over A2A', 'Allow one program to ask for the workflow that reads an invoice. Read its card, ask with the key of that program, with the key of another one, with a made-up one and with none. Send the same message once more, and then with other content.', 'Only the allowed program gets the result. The same message is the same task. With other content it is refused.', async () => {
    const [mine, other] = [await madeKey('A partner'), await madeKey('Another partner')]
    const card = await offered(mine), address = card.replace('/.well-known/agent-card.json', '')
    const shown = (await (await fetch(card, { headers: { authorization: `Bearer ${mine.key}`, 'a2a-version': '1.0' } })).json()) as { name: string; signatures?: unknown[] }
    must(shown.name && shown.signatures?.length, `the card: ${short(shown)}`)
    const id = await invoice(), sent = message(ref('a2a'), { ref: ref('case'), invoiceId: id })
    const first = await ask(address, mine.key, sent)
    must(first.body?.result?.task?.status?.state === 'TASK_STATE_COMPLETED', `the allowed program: ${first.status} ${short(first.text)}`)
    const refused = [await ask(address, other.key, sent), await ask(address, `${mine.key.slice(0, -4)}AAAA`, sent), await ask(address, null, sent)]
    for (const said of refused) must(!said.body?.result && !said.text.includes(id), `somebody else got it: ${said.status} ${short(said.text)}`)
    same((await ask(address, mine.key, sent)).body.result.task.id, first.body.result.task.id, 'the same message once more')
    const changed = structuredClone(sent)
    changed.params.message.parts = [{ data: { ref: ref('case'), invoiceId: 'inv-1' } }]
    const again = await ask(address, mine.key, changed)
    must(again.body?.error, `the same number with other content: ${short(again.text)}`)
    return `${shown.name}: done; others ${refused.map(({ status }) => status).join(', ')}; ${again.body.error.message}`
  }, parts('a2a')),
  row('PRG-002', 'Security', 'P0', 'A token of a person works with Studio, as far as it says and not further', 'Make a token that may only read, and one that may also write. Read the projects, make one, ask as a member of another organisation, and use a token that was taken back.', 'The first reads and cannot write. The second writes in the name of its person. Another organisation is not there. A token that was taken back opens nothing.', async () => {
    const by = await owner(), { orgId } = by.org(ORG), base = await studio(by), tokens = `/api/v1/orgs/${orgId}/me/api-tokens`
    const token = async (scopes: string[]) => {
      const { token: value, apiToken: { id } } = await by.take<{ token: string; apiToken: { id: string } }>(tokens, { method: 'POST', body: { name: `Scenario ${ref()}`, scopes, expiresInDays: 1 } })
      atTheEnd(() => by.ask(`${tokens}/${id}`, { method: 'DELETE' }))
      return { id, value }
    }
    const call = (value: string, path: string, body?: unknown) => fetch(`${API}${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${value}`, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const reader = await token(['studio:read']), writer = await token(['studio:read', 'studio:write'])
    const made = await project(runnable()), title = `Scenario by a program ${ref()}`
    same((await call(reader.value, `${base}/projects/${made.id}`)).status, 200, 'reading')
    const denied = await call(reader.value, `${base}/projects`, { title, description: '' })
    same(denied.status, 403, 'writing with a token that only reads')
    const written = await call(writer.value, `${base}/projects`, { title, description: '' }), { id } = (await written.json()) as { id: string }
    same(written.status, 201, 'writing')
    atTheEnd(() => by.ask(`${base}/projects/${id}`, { method: 'DELETE' }))
    const abroad = (await stranger()).org('globex-dev').orgId
    same((await call(writer.value, `/api/v1/orgs/${abroad}/studio/projects`)).status, 404, 'another organisation')
    await by.take(`${tokens}/${reader.id}`, { method: 'DELETE' })
    same((await call(reader.value, `${base}/projects/${made.id}`)).status, 401, 'a token that was taken back')
    return `200, then 403 "${((await denied.json()) as { error: { code: string } }).error.code}", 201, 404 and 401`
  }),
]

export default scenarios
