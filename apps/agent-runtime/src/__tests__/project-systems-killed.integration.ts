/**
 * Whole projects in Asana and whole boards in Trello (ACT-10) with the real program as processes of its own, which are killed again and again while
 * they work, also while Asana still copies the template: each project and each board is there once, with everything that belongs in it, and so is
 * each section, list, label, task and card. What moves to another list arrives there completely.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { asanaToken, DEV_ASANA, DEV_TRELLO, type FakeApps, startFakeApps, trelloToken } from '../../../../infra/dev/fake-apps.ts'
import { names } from './falling-programs.ts'
import { actionWorkflow, type Decided, entry, filesOfOffice, FREE } from './google-office.ts'
import { LESS_THAN_A_MINUTE, ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(1_500_000)

const [NAME, NUMBER] = [{ type: 'string', maxLength: 100 }, { type: 'string', maxLength: 300 }]
const AT_ASANA = ['project', 'section', 'work'] as const
const AT_TRELLO = ['board', 'list', 'label', 'card', 'move'] as const
type Kind = (typeof AT_ASANA)[number] | (typeof AT_TRELLO)[number]
/** Neither of the two knows a key of ours. When a look proves that nothing has happened, the step does it again. */
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
const [TEMPLATE, FAIR, PARTS, TASKS] = ['A fair', 'Day of the fair', ['Before', 'After'], 12] as const
const LISTS = ['To do', 'Doing', 'Waits', 'Checked', 'Done']
const at = (app: string, id: string, action: string, title: string, more: Partial<Decided> = {}): [path: string, text: string] => entry(id, { app, values: {}, limit: 200, action, title, ...more })
/** `check`: how the program sees afterwards that it happened. Both show at once what was done, so nobody has to wait five minutes until it is said that a call did not arrive. */
const once = (check: object) => ({ key: ['${run.caseId}'], effect: 'final', undo: null, ...FREE, check: { ...check, late: '90s' } })
const isThere = (list: string, field: string, of: string) => `len(where(\${output${list}}, "${field}", "==", \${input.${of}})) > 0`
const FILES = filesOfOffice(
  { asana: { kind: 'app', app: 'asana', title: 'Asana', access: 'itself' }, trello: { kind: 'app', app: 'trello', title: 'Trello', access: 'itself' } },
  at('asana', 'projects', 'find-projects', 'Projects with this name', { takes: ['words'], gives: ['project', 'name'] }),
  at('asana', 'one-project', 'read-project', 'One project', { takes: ['project'], gives: ['project', 'sections'] }),
  at('asana', 'tasks', 'find-tasks', 'What is in a project', { takes: ['project'], gives: ['task', 'title'] }),
  at('trello', 'boards', 'find-boards', 'Boards with this name', { takes: ['words'], gives: ['board', 'name'] }),
  at('trello', 'one-board', 'read-board', 'One board', { takes: ['board'], gives: ['board', 'lists', 'labels'] }),
  at('trello', 'cards', 'find-cards', 'What is on a board', { takes: ['board'], gives: ['card', 'title', 'list'] }),
  at('asana', 'project', 'make-project', 'Make a project', { takes: ['name', 'template', 'start', 'dates'], decides: once({ read: 'projects', with: { words: '${input.name}' }, expect: isThere('', 'name', 'name') }) }),
  at('asana', 'section', 'make-section', 'Make a section', { takes: ['project', 'name'], decides: once({ read: 'one-project', with: { project: '${input.project}' }, expect: isThere('.sections', 'name', 'name') }) }),
  at('asana', 'work', 'make-task', 'Make a task', { takes: ['project', 'title'], decides: once({ read: 'tasks', with: { project: '${input.project}' }, expect: isThere('', 'title', 'title') }) }),
  at('trello', 'board', 'make-board', 'Make a board', { takes: ['name', 'workspace', 'lists'], decides: once({ read: 'boards', with: { words: '${input.name}' }, expect: isThere('', 'name', 'name') }) }),
  at('trello', 'list', 'make-list', 'Make a list', { takes: ['board', 'name'], decides: once({ read: 'one-board', with: { board: '${input.board}' }, expect: isThere('.lists', 'name', 'name') }) }),
  at('trello', 'label', 'make-label', 'Make a label', { takes: ['board', 'name'], decides: once({ read: 'one-board', with: { board: '${input.board}' }, expect: isThere('.labels', 'name', 'name') }) }),
  at('trello', 'card', 'make-card', 'Make a card', { takes: ['board', 'list', 'title'], decides: once({ read: 'cards', with: { board: '${input.board}' }, expect: isThere('', 'title', 'title') }) }),
  at('trello', 'move', 'move-all-cards', 'Move all cards of a list', { takes: ['board', 'list', 'toList'], decides: once({ read: 'cards', with: { board: '${input.board}' }, expect: 'len(where(${output}, "list", "==", ${input.list})) == 0' }) }),
  actionWorkflow('project', { order: NAME }, { name: '${input.order}', template: TEMPLATE, start: '2030-04-15', dates: [{ name: FAIR, day: '2030-05-06' }] }, AGAIN),
  actionWorkflow('section', { order: NAME, project: NUMBER }, { project: '${input.project}', name: '${input.order}' }, AGAIN),
  actionWorkflow('work', { order: NAME, project: NUMBER }, { project: '${input.project}', title: '${input.order}' }, AGAIN),
  actionWorkflow('board', { order: NAME }, { name: '${input.order}', workspace: 'Shops', lists: LISTS }, AGAIN),
  actionWorkflow('list', { order: NAME, board: NUMBER }, { board: '${input.board}', name: '${input.order}' }, AGAIN),
  actionWorkflow('label', { order: NAME, board: NUMBER }, { board: '${input.board}', name: '${input.order}' }, AGAIN),
  actionWorkflow('card', { order: NAME, board: NUMBER, list: NUMBER }, { board: '${input.board}', list: '${input.list}', title: '${input.order}' }, AGAIN),
  actionWorkflow('move', { order: NAME, board: NUMBER, list: NUMBER, toList: NUMBER }, { board: '${input.board}', list: '${input.list}', toList: '${input.toList}' }, AGAIN),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A board is made', workflow: 'board', input: { order: 'one' }, must: true, expect: { actions: [{ action: 'board', times: 1 }] } })],
)

let apps: FakeApps
/** Between the programs and the two systems, so that they fall while an answer is on its way. */
let line: SlowLine
let programs: ProgramsWithSystems
const asana = () => apps.state('asana') as any
const trello = () => apps.state('trello') as any
const does = (service: string, command: string, input: object = {}): Promise<any> => apps.do(service as never, command, input as never) as Promise<any>

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url, (method) => method !== 'GET')
  await does('asana', 'template', { name: TEMPLATE, tasks: TASKS, sections: PARTS, date: FAIR })
  // so that they also fall while the copy is being made over there
  await does('asana', 'jobs', { seconds: 2 })
  programs = await ProgramsWithSystems.open(line, {
    asana: { settings: { sign_in: 'key', fields: { workspace: DEV_ASANA.workspace } }, key: asanaToken('eddie'), workflows: AT_ASANA },
    trello: { settings: { sign_in: 'key', fields: { api_key: DEV_TRELLO.key } }, key: trelloToken('eddie'), workflows: AT_TRELLO },
  }, FILES)
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

interface Work { order: string; workflow: Kind; input: Record<string, unknown> }
/** So many of each kind, and what they work with. `sign`: what their names begin with. */
async function worksOf(sign: string, count: number): Promise<{ all: Work[]; check(): void }> {
  const [projects, sections, tasks, boards, lists, labels, cards, moves] = ['P', 'S', 'T', 'B', 'L', 'M', 'C', 'V'].map((kind) => names(`${sign}${kind}-`, count)) as [string[], string[], string[], string[], string[], string[], string[], string[]]
  const { project } = await does('asana', 'project', { name: `Work ${sign}`, person: 'eddie', sections: ['To do'] })
  const { board } = await does('trello', 'new_board', { name: `Work ${sign}`, person: 'eddie' })
  const on = async (name: string): Promise<{ board: string; list: string; toList: string }> => {
    const made = (await does('trello', 'new_board', { name: `Move ${name}`, person: 'eddie', lists: 2, cards: 7 })).board as string
    const [list, toList] = trello().lists.filter((one: any) => one.board === `Move ${name}`).map(({ id }: any) => id) as [string, string]
    return { board: made, list, toList }
  }
  const moving = Object.fromEntries(await Promise.all(moves.map(async (name) => [name, await on(name)] as const)))
  const first = trello().lists.find((one: any) => one.board === `Work ${sign}`).id as string
  const works = (workflow: Kind, orders: readonly string[], input: (order: string) => Record<string, unknown> = () => ({})) => orders.map((order) => ({ order, workflow, input: input(order) }))
  return {
    all: [
      ...works('project', projects), ...works('section', sections, () => ({ project })), ...works('work', tasks, () => ({ project })),
      ...works('board', boards), ...works('list', lists, () => ({ board })), ...works('label', labels, () => ({ board })), ...works('card', cards, () => ({ board, list: first })), ...works('move', moves, (order) => moving[order]!),
    ],
    check() {
      const [inAsana, inTrello] = [asana(), trello()]
      const namesOf = (all: readonly any[], prefix: string): string[] => all.map(({ name }) => name as string).filter((name) => name.startsWith(prefix)).toSorted()
      expect(namesOf(inAsana.projects, `${sign}P-`)).toEqual(projects)
      for (const name of projects) {
        const { gid } = inAsana.projects.find((one: any) => one.name === name)
        const isIn = (one: unknown) => JSON.stringify(one).includes(gid) || JSON.stringify(one).includes(`"${name}"`)
        expect([name, inAsana.sections.filter(isIn).map((one: any) => one.name), inAsana.tasks.filter(({ places }: any) => isIn(places)).length]).toEqual([name, PARTS, TASKS])
      }
      expect(namesOf(inAsana.sections, `${sign}S-`)).toEqual(sections)
      expect(namesOf(inAsana.tasks, `${sign}T-`)).toEqual(tasks)
      expect(namesOf(inTrello.boards, `${sign}B-`)).toEqual(boards)
      for (const name of boards) expect([name, inTrello.lists.filter((one: any) => one.board === name).map((one: any) => one.name)]).toEqual([name, LISTS])
      expect(namesOf(inTrello.lists, `${sign}L-`)).toEqual(lists)
      expect(namesOf(inTrello.labels, `${sign}M-`)).toEqual(labels)
      expect(namesOf(inTrello.cards, `${sign}C-`)).toEqual(cards)
      for (const name of moves) expect([name, inTrello.cards.filter((one: any) => one.board === `Move ${name}`).map((one: any) => one.list)]).toEqual([name, Array.from({ length: 7 }, () => 'List 2')])
    },
  }
}
const begin = ({ order, workflow, input }: Work): Promise<unknown> => programs.post(`/workflows/${workflow}/runs`, { input: { order, ...input } })
/** Each run is done, and nobody has to look what became of an action. */
async function whenDone(all: readonly Work[], withinMs?: number): Promise<void> {
  const states = await programs.whenOver(all.map(({ order }) => order), withinMs)
  expect(all.flatMap(({ order }) => (states[order] === 'done' ? [] : [[order, states[order]]]))).toEqual([])
  expect(await programs.unknown()).toEqual([])
}

test('three programs are killed more than 50 times while they set up projects and boards: each is there once with everything in it, and nothing is lost', async () => {
  let [falls, runs, seconds] = [0, 0, 0]
  // For less than a minute at a time: a call that was killed goes again after 70 seconds, and after its third time a run asks a person to look
  for (const sign of ['K', 'L', 'M', 'N', 'O', 'P']) {
    if (falls > 50) break
    const works = await worksOf(sign, 7)
    runs += works.all.length
    const began = performance.now()
    falls += await programs.fallWhile(26, () => Promise.all(works.all.map(async (one) => (await Bun.sleep(Math.random() * 35_000), begin(one)))), LESS_THAN_A_MINUTE)
    seconds += (performance.now() - began) / 1_000
    await whenDone(works.all, 240_000)
    works.check()
  }
  expect(falls).toBeGreaterThan(50)
  // else nothing was tried
  expect(line.cut.before + line.cut.after).toBeGreaterThan(10)
  console.log(`${falls} falls in ${Math.round(seconds)} seconds, ${runs} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  await programs.stopAll()
})

test('the database is away for 30 seconds while they work: each is there once afterwards, and the program has not ended', async () => {
  const works = await worksOf('D', 2)
  const { child } = await programs.withoutDatabase(30_000, () => works.all.map(begin))
  await whenDone(works.all, 240_000)
  works.check()
  expect(child.exitCode).toBeNull()
})

test('neither the token of Asana nor the one of Trello stands in the log or in a table', async () => {
  expect(await programs.keysSeen()).toEqual([])
})
