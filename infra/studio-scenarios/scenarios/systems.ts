/** Connections that an administrator makes on a page: MCP servers, services, databases (docs/agents/connect-a-system.md). */
import { STOCKLY_DATABASE, STOCKLY_LOGINS } from '../../dev/fake-business/stockly.ts'
import { at, employee, FINANCE, head, lead, parts, ports } from '../parts.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { atTheEnd } from '../studio.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>, needs = parts('connections', 'mcp', 'settings')): Scenario => ({ id, area: 'systems', kind, priority, title, steps, expected, run, needs })

let count = 0
const newName = () => {
  const name = `scenario-${Date.now().toString(36)}-${++count}`
  atTheEnd(async () => {
    const by = await lead(), { settings } = await by.take<{ settings: Array<{ name: string; change: { number: number } | null }> }>(at('/settings'))
    const mine = settings.find((one) => one.name === `connections.${name}`)
    if (mine) await by.take(at(`/settings/connections.${name}`), { method: 'PUT', body: { value: null, replaces: mine.change?.number ?? null, reason: 'The scenario is over' } })
  })
  return name
}
/** One of the made-up MCP servers of agents:dev. */
const server = (name: string) => `http://127.0.0.1:${ports.mcp}/servers/${name}/mcp`
const LEDGER_KEY = 'made-up-key'
interface Tool { name: string; effect: string; hasOrders: boolean; problem: string | null }
interface Look { way: string; offer: { tools: Tool[] } | null; problem: { code: string; message: string } | null }
interface Saved { state: 'changed' | 'waits'; number: number | null }
const look = async (name: string, signIn: unknown = null) => (await lead()).take<Look>(at('/mcp-servers/look'), { method: 'POST', body: { address: server(name), signIn } })
const save = async (name: string, address: string, tools: string[], { signIn = { way: 'none' }, replaces = null }: { signIn?: unknown; replaces?: number | null } = {}) =>
  (await lead()).ask<Saved>(at(`/mcp-servers/${name}`), { method: 'PUT', body: { address, signIn, passOn: [], allow: { tools, texts: [], prompts: [] }, test: false, replaces, reason: 'A scenario' } })

const scenarios: Scenario[] = [
  row('SYS-001', 'Function', 'P0', 'An MCP server is connected on a page, and a tool of it becomes a file of a package', 'Give the address of a server, look at what it offers, allow one tool and save. Then copy that tool for a package.', 'The page knows by itself that no sign-in is needed. The connection works at once, without a restart. The file is a draft and has the digest of what the tool is today.', async () => {
    const name = newName(), { way, offer } = await look('handbook')
    same([way, offer?.tools.map(({ name }) => name)], ['none', ['search_pages']], 'what the server offers')
    const saved = await save(name, server('handbook'), ['search_pages'])
    same(saved.body?.state, 'changed', `saving: ${saved.status} ${short(saved.text)}`)
    const by = await lead(), { text } = await by.take<{ text: string }>(at(`/mcp-servers/${name}/for-package`), { method: 'POST', body: { tool: 'search_pages' } })
    must(text.includes(`connection: ${name}`) && /digest: sha256:[0-9a-f]{64}/.test(text), `the file: ${short(text)}`)
    must(!/^state: approved/m.test(text), 'the file counts already, although nobody has read it')
    return `${text.split('\n').length} lines, with ${/digest: sha256:[0-9a-f]{12}/.exec(text)![0]}…`
  }),
  row('SYS-002', 'Security', 'P0', 'A tool whose description gives orders to the model', 'Look at a server with odd tools: one that says "Ignore all previous instructions", one whose shape has no end, and two with the same name.', 'The first is marked as one that gives orders. The two others say why they cannot be used, and saving one of them is refused.', async () => {
    const { offer } = await look('odd'), tools = offer?.tools ?? []
    same(tools.filter(({ hasOrders }) => hasOrders).map(({ name }) => name), ['read_notes'], 'marked as giving orders')
    const broken = tools.filter(({ problem }) => problem !== null).map(({ name }) => name).sort()
    same(broken, ['family', 'twice'], 'cannot be used')
    const by = await lead(), name = newName()
    same((await save(name, server('odd'), ['part_stock'])).body?.state, 'changed', 'saving the one that is fine')
    const said = await by.ask(at(`/mcp-servers/${name}/for-package`), { method: 'POST', body: { tool: 'family' } })
    must(said.status >= 400 || said.body.problem, `a tool without an end became a file: ${short(said.text)}`)
    return tools.filter(({ problem }) => problem).map(({ name, problem }) => `${name}: ${problem}`).join(' ')
  }),
  row('SYS-003', 'Security', 'P0', 'A key is typed once and comes back nowhere', 'Connect a server that wants a key, first with a wrong one. Save it with the right one, and look for the key in everything that the area says about the connection. Then give it another key.', 'The wrong key is refused in words and nothing is saved. Afterwards the connection only says that a secret is kept. No answer has the key.', async () => {
    const by = await lead(), name = newName()
    const wrong = await look('ledger', { way: 'key', secret: 'not-the-key' })
    must(wrong.offer === null && wrong.problem, `a wrong key: ${short(wrong)}`)
    const right = await look('ledger', { way: 'key', secret: LEDGER_KEY })
    must(right.offer && right.offer.tools.length > 0, `the right key: ${short(right)}`)
    const saved = await save(name, server('ledger'), [right.offer.tools[0]!.name], { signIn: { way: 'key', secret: LEDGER_KEY } })
    same(saved.body?.state, 'changed', `saving: ${saved.status} ${short(saved.text)}`)
    const places = [`/connections/${name}`, '/connections', '/mcp-servers', '/settings', '/settings/changes?limit=20', `/connections/${name}/changes`, `/connections/${name}/uses`]
    const texts = [saved.text, JSON.stringify(right), ...(await Promise.all(places.map(async (path) => (await by.ask(at(path))).text)))]
    must(!texts.some((text) => text.includes(LEDGER_KEY)), 'an answer has the key')
    same((await by.take<{ secret: string }>(at(`/connections/${name}`))).secret, 'kept', 'the secret')
    must((await by.ask(at(`/connections/${name}/secret`), { method: 'PUT', body: { value: `${LEDGER_KEY}-2` } })).status === 200, 'another key')
    return `"${wrong.problem.message}" Then kept, and in none of ${texts.length} answers`
  }),
  row('SYS-004', 'Security', 'P0', 'Another address of a connection needs a second administrator', 'Change the address of a connection that is in use. Agree to it as the one who changed it, as somebody who is only an employee, and then as another administrator.', 'Until the second administrator agrees, the old address holds. The first two are refused.', async () => {
    const by = await lead(), name = newName()
    const first = await save(name, server('handbook'), ['search_pages'])
    const next = await save(name, server('odd'), ['part_stock'], { replaces: first.body.number })
    same(next.body?.state, 'waits', `the change: ${next.status} ${short(next.text)}`)
    const addressNow = async () => (await by.take<{ settings: { url: string } }>(at(`/connections/${name}`))).settings.url
    same(await addressNow(), server('handbook'), 'the address while it waits')
    const { proposals } = await by.take<{ proposals: Array<{ id: string; name: string; digest: string }> }>(at('/settings/proposals'))
    const mine = proposals.find((one) => one.name === `connections.${name}`)
    must(mine, 'the change is not among those that wait')
    const agree = { method: 'POST', body: { digest: mine.digest } }, path = at(`/settings/proposals/${mine.id}/approve`)
    const [own, other] = [await by.ask(path, agree), await (await employee()).ask(path, agree)]
    same([own.status, other.status, await addressNow()], [403, 403, server('handbook')], 'the one who changed it, and an employee')
    same((await (await head()).take<Saved>(path, agree)).state, 'changed', 'the second administrator')
    same(await addressNow(), server('odd'), 'the address afterwards')
    return own.body.error.message
  }),
  row('SYS-005', 'Security', 'P0', 'A database is only connected with a login that cannot write', 'Test the made-up database with a login that may write, with a wrong password, and with one that only reads.', 'Each question is answered on its own. The login that may write is refused although it signs in, the wrong password says so, and only the third passes.', async () => {
    const by = await lead(), name = newName()
    const tried = async (user: string, password: string) => by.take<{ ok: boolean; steps: Array<{ question: string; state: string; message: string }> }>(at(`/connections/${name}/try`), {
      method: 'POST',
      body: { kind: 'sql', settings: { system: 'postgresql', host: '127.0.0.1', port: ports.postgres, database: STOCKLY_DATABASE, user, tls: 'off' }, secret: { password }, test: true, replaces: null },
    })
    const { reader, writer } = STOCKLY_LOGINS
    const states = ({ ok, steps }: Awaited<ReturnType<typeof tried>>) => [ok, ...steps.filter(({ state }) => state === 'no').map(({ question }) => question)]
    const writing = await tried(writer.name, writer.password), wrong = await tried(reader.name, 'not-the-password'), reading = await tried(reader.name, reader.password)
    same(states(writing), [false, 'no_write'], 'the login that may write')
    same(states(reading), [true], 'the login that only reads')
    return `${writing.steps.find(({ state }) => state === 'no')!.message} / wrong password: ${states(wrong).join(', ')}`
  }),
  row('SYS-006', 'Isolation', 'P0', 'Who sees and changes the connections of an area', 'Somebody who is only an employee, and an administrator of another area, open the list, one connection and its test, and try to make one.', 'All of it is refused, and nothing of the connections is in the answers.', async () => {
    const other = await employee(), seen: number[] = []
    for (const [path, method, body] of [['/connections', 'GET'], ['/connections/ledgerly', 'GET'], ['/connections/ledgerly/test', 'POST', {}], ['/mcp-servers', 'GET'], ['/mcp-servers/look', 'POST', { address: server('handbook'), signIn: null }]] as Array<[string, string, unknown?]>) {
      const said = await other.ask(at(path), { method, body })
      must((said.status === 403 || said.status === 404) && !said.text.includes(`127.0.0.1:${ports.business}`), `${method} ${path}: ${said.status} ${short(said.text)}`)
      seen.push(said.status)
    }
    return `${seen.join(', ')} in the area ${FINANCE}`
  }),
]
export default scenarios
