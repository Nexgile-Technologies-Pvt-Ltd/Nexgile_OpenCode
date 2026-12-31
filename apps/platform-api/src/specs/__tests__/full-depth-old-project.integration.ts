/**
 * WLK-5 (#2287): a project from before `specs.full_depth`, with work in the middle, when the switch goes on, off and on again: a long run cut along
 * folders that writes, pages that wait to be made, suggestions, an open chat, pages without criteria, a feature with a spec of the same name, and the
 * addresses that people kept. Not a row of it changes without a person, every address answers as before, and the work goes on to its end.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { RecoveryArea } from '@nexgile/platform-client'
import type { Project } from '../connections/__tests__/world.ts'
import { MINUTE, runWorld, type RunWorld, type Turn } from '../recovery/__tests__/run-world.ts'

setDefaultTimeout(120_000)

const file = (word: string) => ({ [`src/${word}.ts`]: `export function ${word}() {\n  const minutes = 14\n  return minutes\n}\n`, 'README.md': `# ${word}\n` })
/** The page that the run proposes for each repository: its title, the letters of its numbers, and what it says. */
const PAGES: Record<string, [string, string, string]> = {
  orders: ['Order goods', 'ORD', 'An order waits for 14 minutes.'],
  stock: ['Count the stock', 'STK', 'The stock is counted every 14 minutes.'],
  ledger: ['Book an invoice', 'LED', 'An invoice is booked within 14 minutes.'],
  mail: ['Send a mail', 'MAI', 'A mail leaves after 14 minutes.'],
  prices: ['Change a price', 'PRI', 'A price holds for 14 minutes.'],
}
const REPOSITORIES = Object.fromEntries(Object.keys(PAGES).map((word) => [word, file(word)]))

/** As people wrote before: rules of one line, some with a number, some without, and a page that says nothing yet. */
const BASKET = '# Basket\n\n## Overview\n\nWhat a customer wants to buy.\n\n## Requirements\n\n- REQ-BAS-001: A basket is kept for 14 days.\n- REQ-BAS-002: A guest has a basket too.\n\n## Behaviour and rules\n\n- An empty basket cannot be ordered.\n'
const RETURNS = '# Returns\n\n## Overview\n\nWhat comes back.\n\n## Requirements\n\nNobody wrote them down.\n'
const SPEC = '# Requirements\n\n### Requirement 1: Keep the basket\n\n**User Story:** As a customer, I want to find my basket again, so that I need not begin anew.\n\n#### Acceptance Criteria\n\n1. WHEN a customer comes back within 14 days, THE shop SHALL show the basket.\n'

let w: RunWorld
let { x, P, agent } = {} as RunWorld

beforeAll(async () => {
  w = await runWorld('old', REPOSITORIES)
  ;({ x, P, agent } = w)
}, 120_000)
afterAll(async () => {
  goOn.resolve()
  await w?.stop()
}, 60_000)

// ---- what is stored ----

/** These say who was here and what is to be done next, and are no part of the project. */
const NOT_THE_PROJECT = new Set(['jobs', 'user_sessions', 'api_rate_limits', 'mcp_grants', 'mcp_tokens'])
type Rows = Map<string, string>

/** Every row of the organisation, word for word, by its table and its key. */
async function stored(): Promise<Rows> {
  const tables = (await x.w.t.admin`
    select t.table_name as name, array(
      select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = ('public.' || quote_ident(t.table_name))::regclass and i.indisprimary order by a.attnum) as key
    from information_schema.tables t join information_schema.columns c on c.table_schema = t.table_schema and c.table_name = t.table_name and c.column_name = 'org_id'
    where t.table_schema = 'public' and t.table_type = 'BASE TABLE' order by 1`) as Array<{ name: string; key: string[] }>
  expect(tables.length).toBeGreaterThan(100)
  const rows: Rows = new Map()
  for (const { name, key } of tables) {
    if (NOT_THE_PROJECT.has(name)) continue
    for (const { row } of (await x.w.t.admin.unsafe(`select to_jsonb(r) as row from "${name}" r where org_id = $1`, [x.A])) as Array<{ row: Record<string, unknown> }>) {
      const text = JSON.stringify(row)
      rows.set(`${name} ${key.length > 0 ? key.map((k) => String(row[k])).join(' ') : text}`, text)
    }
  }
  return rows
}

/** What was there before and is gone or says something else; the tables of the rows that came. */
function different(before: Rows, after: Rows): { lost: string[]; changed: string[]; came: string[] } {
  const lost: string[] = []
  const changed: string[] = []
  for (const [key, text] of before) {
    const now = after.get(key)
    if (now === undefined) lost.push(key)
    else if (now !== text) {
      const [was, is] = [JSON.parse(text), JSON.parse(now)] as [Record<string, unknown>, Record<string, unknown>]
      changed.push(`${key.split(' ')[0]}: ${Object.keys(is).filter((k) => JSON.stringify(is[k]) !== JSON.stringify(was[k])).join(', ')}`)
    }
  }
  return { lost, changed, came: [...new Set([...after.keys()].filter((key) => !before.has(key)).map((key) => key.split(' ')[0]!))].sort() }
}

// ---- the old project ----

interface OldProject {
  p: Project
  basket: string
  returns: string
  spec: Awaited<ReturnType<RunWorld['x']['spec']>>
  suggestion: string
  chat: string
  run: string
  item: string
  /** The addresses that somebody kept, with what they answered. */
  kept: string[]
}

const works = (r: { isError: boolean; text: string }) => {
  if (r.isError) throw new Error(r.text)
}
const page = (title: string, code: string, rule: string, word: string) => ({
  type: 'feature', title, summary: 'From the code', markdown: `## Overview\n\n${title}, as the code does it.\n\n## Requirements\n\n- REQ-${code}-001: ${rule}\n`,
  evidence: [{ rule: `REQ-${code}-001`, repository: `octo-org/${word}`, path: `src/${word}.ts`, lineFrom: 2, quote: 'const minutes = 14' }],
})
const areasOf = async (o: Pick<OldProject, 'p' | 'run'>): Promise<RecoveryArea[]> => (await x.ok(P.viewer, 'GET', `${w.at(o.p)}/${o.run}/areas?limit=200`)).items
const stateOf = async (o: Pick<OldProject, 'p' | 'run'>) => (await areasOf(o)).map((a) => a.state)

/** The answers about the areas after the first end when the test says so. */
let goOn = Promise.withResolvers<void>()

async function oldProject(): Promise<OldProject> {
  await w.fresh()
  await x.fullDepth(false)
  goOn = Promise.withResolvers<void>()
  const p = await x.project()
  await x.connect(p, ...Object.keys(REPOSITORIES))
  const basket = (await x.document(p, { kind: 'feature', name: 'basket', title: 'Basket' })).id
  await x.write(basket, BASKET)
  const returns = (await x.document(p, { kind: 'feature', name: 'returns', title: 'Returns' })).id
  await x.write(returns, RETURNS)
  const spec = await x.spec(p, 'Basket', { requirements: SPEC, design: '# Design\n\nA table of baskets.\n', features: [basket] })
  const item = (await x.item(p, 'Keep the basket', { specId: spec.id })).id
  await x.ok(P.commenter, 'POST', `/documents/${basket}/comment-threads`, { anchor: { type: 'document' }, body: 'Is it 14 days for guests too?' })
  const suggestion = (await x.ok(P.commenter, 'POST', `/documents/${basket}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'kept for 14 days' } }, text: 'kept for 30 days', note: 'As the shop says' })).id as string

  let answered = 0
  agent.answers = async (t: Turn) => {
    if (t.kind !== 'area') return 'Nothing more.'
    if (t.req.prompt.includes('And how long is a wish list kept?')) return 'For a year.'
    // the open chat, then the areas of the run
    if (t.req.prompt.includes('How long is a basket kept?')) {
      works(await t.callWithRules('propose_document', { type: 'feature', title: 'Wish list', summary: 'What you asked for', markdown: '## Overview\n\nWhat a customer wants later.\n\n## Requirements\n\n- REQ-WSH-001: A wish list is kept for a year.\n', states: [{ rule: 'REQ-WSH-001', state: 'concluded', reason: 'You said so.' }] }))
      return 'For 14 days. I propose a page for the wish list.'
    }
    const repository = Object.keys(PAGES).find((name) => t.req.repositories?.[0]?.endsWith(`/${name}`)) ?? /octo-org\/(\w+)/.exec(t.req.prompt)![1]!
    if (++answered > 1) await goOn.promise
    const [title, code, rule] = PAGES[repository]!
    works(await t.callWithRules('propose_document', page(title, code, rule, repository)))
    return 'All of it is written.'
  }
  const { chat } = await x.ok(P.editor, 'POST', `/spec-projects/${p.id}/agent-chats`, {})
  await x.ok(P.editor, 'POST', `/agent-chats/${chat.id}/messages`, { text: 'How long is a basket kept?' })
  await until(async () => (await messagesOf(chat.id)).some((m) => m.role === 'agent' && m.status === 'done'))

  const run = await w.started(p)
  const o = { p, basket, returns, spec, suggestion, chat: chat.id as string, run, item, kept: [] as string[] }
  await w.work(p, run, { until: async () => answered >= 2 && new Set(await stateOf(o)).size === 3 })
  expect([...new Set(await stateOf(o))].sort()).toEqual(['done', 'running', 'waiting'])
  o.kept = [
    `/spec-projects/${p.id}`, `/spec-projects/${p.id}/documents`, `/spec-projects/${p.id}/specs`, `/spec-projects/${p.id}/work-items`, `/spec-projects/${p.id}/recovery-runs`, `/documents/${basket}`, `/documents/${returns}`,
    `/documents/${spec.requirements}`, `/documents/${basket}/comment-threads`, `/documents/${basket}/suggestions?status=pending`, `/agent-chats/${chat.id}`, `${w.at(p)}/${run}`, `${w.at(p)}/${run}/areas?limit=200`,
  ]
  return o
}
const messagesOf = async (chat: string) => (await x.ok(P.editor, 'GET', `/agent-chats/${chat}`)).messages as Array<{ id: string; role: string; status: string; proposals?: Array<{ id: string; name?: string; applied?: unknown }> }>
const titlesOf = async (p: Project) => ((await x.w.t.admin`select title from spec_documents where project_id = ${p.id} and kind = 'feature' and deleted_at is null`) as Array<{ title: string }>).map((d) => d.title)
async function until(holds: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await holds()) return
    await Bun.sleep(25)
  }
  throw new Error('It never held')
}

describe('a project from before, with work in the middle', () => {
  let o: OldProject
  test('turning it on changes nothing of it, and every address answers as before', async () => {
    o = await oldProject()
    const before = await stored()
    const said = await Promise.all(o.kept.map((path) => x.ok(P.editor, 'GET', path)))
    await x.fullDepth(true)
    const now = await Promise.all(o.kept.map((path) => x.ok(P.editor, 'GET', path)))
    expect(different(before, await stored())).toEqual({ lost: [], changed: [], came: [] })
    for (const [i, path] of o.kept.entries()) expect([path, now[i]]).toMatchObject([path, said[i]])
  })

  test('the run goes on along its folders to its end, and what the agent does now is a proposal as before', async () => {
    goOn.resolve()
    await w.work(o.p, o.run)
    expect(await w.runOf(o.p, o.run)).toMatchObject({ state: 'done', areas: { done: 5, running: 0, waiting: 0, failed: 0 }, pages: { waiting: 0, running: 0, failed: 0 } })
    expect((await w.runOf(o.p, o.run)).way).toBeUndefined()
    expect(agent.problems).toEqual([])
    expect((await titlesOf(o.p)).sort()).toEqual(['Basket', 'Returns'])
  })

  test('what waited is taken over by a person: the pages of the run, that of the chat with its text, and the suggestion', async () => {
    const chats = (await x.w.t.admin`select distinct c.id from spec_agent_chats c where c.project_id = ${o.p.id} order by 1`) as Array<{ id: string }>
    const waits = (await Promise.all(chats.map(async (c) => (await messagesOf(c.id)).flatMap((m) => (m.proposals ?? []).map((q) => ({ chat: c.id, message: m.id, proposal: q.id })))))).flat()
        for (const q of waits) await x.ok(P.editor, 'POST', `/agent-chats/${q.chat}/messages/${q.message}/apply`, { proposalId: q.proposal })
    expect((await titlesOf(o.p)).sort()).toEqual(['Basket', 'Book an invoice', 'Change a price', 'Count the stock', 'Order goods', 'Returns', 'Send a mail', 'Wish list'])
    const wish = (await x.w.t.admin`select id, markdown from spec_documents where project_id = ${o.p.id} and title = 'Wish list'`) as Array<{ id: string; markdown: string }>
    expect(wish[0]!.markdown).toContain('A wish list is kept for a year.')
    await x.ok(P.editor, 'POST', `/suggestions/${o.suggestion}/accept`, {})
    await until(async () => ((await x.ok(P.viewer, 'GET', `/documents/${o.basket}`)).markdown as string).includes('kept for 30 days'))
    // a question more in the chat that was open
    const { length } = await messagesOf(o.chat)
    await x.ok(P.editor, 'POST', `/agent-chats/${o.chat}/messages`, { text: 'And how long is a wish list kept?' })
    await until(async () => (await messagesOf(o.chat)).slice(length).some((m) => m.role === 'agent' && m.status === 'done'))
    expect(agent.problems).toEqual([])
  })

  test('off again every page is readable with its text, and on again it goes on', async () => {
    const read = () => Promise.all([...o.kept, ...['Wish list', 'Order goods', 'Count the stock'].map((title) => `/documents/${idOf.get(title)!}`)].map((path) => x.ok(P.viewer, 'GET', path)))
    const idOf = new Map(((await x.w.t.admin`select id, title from spec_documents where project_id = ${o.p.id} and kind = 'feature'`) as Array<{ id: string; title: string }>).map((d) => [d.title, d.id]))
    // the chat is one person's own
    o.kept = o.kept.filter((path) => !path.startsWith('/agent-chats/'))
    const before = await stored()
    const on = await read()
    await x.fullDepth(false)
    const off = await read()
    for (const [i, body] of off.entries()) expect(body).toMatchObject({ ...(on[i].markdown === undefined ? {} : { markdown: on[i].markdown, title: on[i].title }) })
    await x.fullDepth(true)
    expect(await read()).toEqual(on)
    expect(different(before, await stored())).toEqual({ lost: [], changed: [], came: [] })
  })
})
