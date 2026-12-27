/** The list of all agents (docs/agents/agents-list.md): what stands in it, what is found, who sees it, and how long it takes. */
import { filesOfReady, type ReadyId } from '@nexgile/agent-spec/app-store'
import type { StudioAgentList } from '@nexgile/platform-client'
import { editor, nobody, owner, refusal, stranger, viewer, type Person } from '../people.ts'
import { must, same, short, type Scenario } from '../scenario.ts'
import { textsOf } from '../shelf.ts'
import { at, fixture, project, save, studio, type TextFile } from '../studio.ts'

const ready = async (id: ReadyId): Promise<TextFile[]> => textsOf(await filesOfReady(id))
async function list(query: Record<string, string> = {}, who?: Person): Promise<StudioAgentList> {
  const by = who ?? await viewer()
  for (let turn = 0; turn < 60; turn++) {
    const said = await by.take<StudioAgentList>(`${await studio()}/agents?${new URLSearchParams(query)}`)
    if (said.waiting === 0) return said
  }
  throw new Error('the list was never whole')
}
/** All pages of the list. */
async function whole(query: Record<string, string> = {}) {
  const all: StudioAgentList['agents'] = []
  for (let after: number | null = 0; after !== null;) {
    const said: StudioAgentList = await list({ ...query, after: String(after) })
    all.push(...said.agents)
    after = said.next
  }
  return all
}
const agent = (id: string, title: string, more = 'mode: read\ntools: []\n'): TextFile => ({ path: `agents/${id}.yaml`, content: `id: ${id}\ntitle: ${JSON.stringify(title)}\nrole: You work here.\ninstructions: Do it.\nmodel: main\n${more}` })
/** A word that nothing else in the organisation has, because others work there at the same time. */
const only = () => `w${crypto.randomUUID().slice(0, 8)}`

const scenarios: Scenario[] = [
  {
    id: 'AGT-001', area: 'agents', kind: 'Function', priority: 'P0', title: 'Every agent of a project stands in the list, with what it may do',
    steps: 'Make a project with a team of agents and one with an agent that books. Look into the list.', expected: 'Each file in agents/ is one row with its title, its project, its model and its tools. The one with an action can change something.',
    async run() {
      const word = only()
      const team = await ready('supervisor')
      const made = await project([...team, agent('booker', 'Books', 'mode: act\ntools: [read:get-invoice, action:book-refund]\n')], `Team ${word}`)
      const rows = await whole({ search: word })
      same(rows.map(({ id }) => id).sort(), ['booker', ...team.flatMap(({ path }) => /^agents\/(.+)\.yaml$/.exec(path)?.[1] ?? [])].sort(), 'the agents')
      must(rows.every((row) => row.project.id === made.id && row.stage === 'draft' && row.model !== null), `a row is not right: ${short(rows)}`)
      same(rows.filter(({ does }) => does === 'acts').map(({ id }) => id), ['booker'], 'those that can change something')
      return `${rows.length} agents, one can change something`
    },
  },
  {
    id: 'AGT-002', area: 'agents', kind: 'Function', priority: 'P0', title: 'Found by the words that a person would use',
    steps: 'Look for a word of the name, of the description, of a tool, of the project, in capital letters, without an accent, in another order, and for signs of a database and of a pattern.', expected: 'Each finds the agent. The signs find nothing and are no error.',
    async run() {
      const word = only()
      await project([agent('reader', `Prüft Élodie ${word}`, 'description: Looks at the photo of a roof.\nmode: read\ntools: [read:get-damage-report]\n')], `Dächer ${word}`)
      for (const search of ['pruft', 'ELODIE', 'roof', 'damage report', 'get-damage-report', 'dacher', 'roof photo prüft']) same((await list({ search: `${search} ${word}` })).total, 1, `"${search}"`)
      for (const search of ['%', '_', "' or 1=1 --", '(', '.*', '\\', 'nothing']) same((await list({ search: `${search}${word}` })).total, 0, `"${search}"`)
      return '7 ways find it, 7 find nothing'
    },
  },
  {
    id: 'AGT-003', area: 'agents', kind: 'Isolation', priority: 'P0', title: 'Another organisation sees none of them',
    steps: 'The owner of Globex asks for the list of Acme. Somebody without a session asks too. A viewer of Acme asks.', expected: '404 for Globex, 401 without a session, and the viewer sees the list.',
    async run() {
      const word = only()
      await project([agent('secret', `Secret ${word}`)])
      const address = `${await studio()}/agents?search=${word}`
      const said = [refusal(await (await stranger()).ask(address), 404, 'Globex'), refusal(await nobody().ask(address), 401, 'nobody')]
      same((await list({ search: word }, await viewer())).total, 1, 'what the viewer sees')
      return said.join(', ')
    },
  },
  {
    id: 'AGT-004', area: 'agents', kind: 'Data integrity', priority: 'P0', title: 'What somebody saves stands in the list at once',
    steps: 'Rename an agent, add one, take one out, give the project another name, delete the project and bring it back. Look after each step.', expected: 'The list says the same as the project each time.',
    async run() {
      const word = only()
      const by = await editor()
      const made = await project([agent('one', `One ${word}`), agent('two', `Two ${word}`)], 'Scenario: agents', by)
      const titles = async () => (await list({ search: word })).agents.map(({ title }) => title!.replace(` ${word}`, ''))
      const saved = await save(by, made.id, 1, [agent('one', `Better ${word}`), agent('three', `Three ${word}`)], { deleted: ['agents/two.yaml'] })
      must(saved.status < 300, `saving answered ${saved.status} ${short(saved.text)}`)
      same(await titles(), ['Better', 'Three'], 'after saving')
      await by.take(await at(made.id), { method: 'PATCH', body: { title: `Named ${word}` } })
      same((await list({ search: `named ${word}` })).agents[0]?.project.title, `Named ${word}`, 'the name of the project')
      must((await by.ask(await at(made.id), { method: 'DELETE' })).status < 300, 'deleting did not work')
      same(await titles(), [], 'after deleting')
      must((await by.ask(await at(made.id, '/bring-back'), { method: 'POST' })).status < 300, 'bringing back did not work')
      same(await titles(), ['Better', 'Three'], 'after bringing it back')
      return 'the same as the project after each step'
    },
  },
  {
    id: 'AGT-005', area: 'agents', kind: 'Boundary', priority: 'P1', title: 'A package with fifty agents, page by page',
    steps: 'Make two projects with 50 and 30 agents. Go through the pages.', expected: 'Each of the 80 stands there once, in the order of the numbers in their names, 50 on a page.',
    async run() {
      const word = only()
      await Promise.all([[0, 50], [50, 30]].map(([from = 0, count = 0]) => project(Array.from({ length: count }, (_, n) => agent(`a${from + n}`, `${word} ${from + n}`)), `Many ${from}`)))
      const first = await list({ search: word })
      same([first.agents.length, first.total, first.next], [50, 80, 50], 'the first page')
      same((await whole({ search: word })).map(({ title }) => title), Array.from({ length: 80 }, (_, n) => `${word} ${n}`), 'all pages')
      same((await list({ search: word, after: '5000' })).agents, [], 'a page after the last one')
      return '80 agents on two pages'
    },
  },
  {
    id: 'AGT-006', area: 'agents', kind: 'Negative', priority: 'P2', title: 'A question that is none',
    steps: 'Ask with a filter that is none, a page below zero, 201 letters and an unknown word in the address.', expected: '400 each time, with a code.',
    async run() {
      const by = await owner()
      const said: string[] = []
      for (const query of ['does=everything', 'stage=nowhere', 'after=-1', 'after=ten', `search=${'x'.repeat(201)}`, 'owner=me']) said.push(refusal(await by.ask(`${await studio()}/agents?${query}`), 400, query.slice(0, 20)))
      return `${said.length} refusals`
    },
  },
  {
    id: 'AGT-007', area: 'agents', kind: 'Usability', priority: 'P1', title: 'A draft that is half written stands there too',
    steps: 'Make a project whose agent has no title, no model, tools that do not exist and an unknown field.', expected: 'It is in the list by the name of its file, and the others are not hidden.',
    async run() {
      const word = only()
      await project([{ path: 'agents/half.yaml', content: 'id: half\ntools: [read:nowhere, wrong]\nsomething: else\n' }, agent('good', 'Good'), ...fixture('smallest').filter(({ path }) => !path.startsWith('agents/'))], `Half ${word}`)
      const { agents } = await list({ search: word })
      same(agents.map(({ id, title, isBroken }) => [id, title, isBroken]), [['good', 'Good', false], ['half', null, false]], 'the rows')
      return 'both stand there'
    },
  },
  {
    id: 'AGT-008', area: 'agents', kind: 'Performance', priority: 'P1', title: 'A hundred projects with six hundred agents',
    steps: 'Make 100 projects with 6 agents each. Open the list twenty times, with words and without.', expected: '19 of 20 answers come within a second.',
    async run() {
      const word = only()
      const numbers = Array.from({ length: 100 }, (_, n) => n)
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let n = numbers.pop(); n !== undefined; n = numbers.pop()) await project(Array.from({ length: 6 }, (_, a) => agent(`a${a}`, `Agent ${n} ${a}`)), `${word} ${n}`)
      }))
      same((await list({ search: word })).total, 600, 'the agents')
      const by = await viewer()
      const times: number[] = []
      for (let turn = 0; turn < 20; turn++) {
        const answer = await by.ask(`${await studio()}/agents${turn % 2 ? `?search=${word}` : ''}`)
        must(answer.status === 200, `the list answered ${answer.status}`)
        times.push(answer.ms)
      }
      times.sort((a, b) => a - b)
      must(times[18]! < 1_000, `19 of 20 answers took up to ${Math.round(times[18]!)} ms`)
      return `middle ${Math.round(times[10]!)} ms, 19 of 20 within ${Math.round(times[18]!)} ms`
    },
  },
]
export default scenarios
