/**
 * Sheets beside a chat with an agent of a draft (TLK-1, docs/agents/sheets.md#in-studio): a made-up Studio orders each message, and the running program puts charts and
 * documents beside the answer. What Studio gets of them, what the next message says of the one that the person has open, and what they have changed by hand.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { type StudioLinkAnswer, type TryChat, TryProgress, TryResult, TrySheet, trySheetKey, type TryStep } from '@nexgile/agent-spec/studio-link'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { HelpdeskWorld, type Says } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { BY_MONTH, CHART, inTurn, reads, shows, soldIn2026, TURNOVER } from './turnover-world.ts'

setDefaultTimeout(90_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>

const packed = packPackage(new Map(exampleFiles('turnover')))
if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
const DRAFT = packed.archive

beforeAll(async () => {
  world.turnover = soldIn2026()
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  t = await createInstallation((text) => world.settings(text)
    .replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)
    .replace('sign_in: none } }', 'sign_in: none }, test: true }')
    .replace('    connections:\n', '    forTests: true\n    content: { places: { input: { email: hide, iban: refuse } } }\n    connections:\n')
    .replace(/features: \[chat\]/, 'features: [chat, files, questions]'))
  program = await t.start({ fetch: (url, init) => (String(url).startsWith(server.url) ? fetch(url, init) : world.fetch(url, init)) })
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
  await world.stop()
})
beforeEach(() => {
  world.script = () => 'Good morning.'
  world.heard.length = 0
})

const order = (text: string, chat: Partial<TryChat> = {}): string =>
  studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 7, area: 'finance', start: { agent: TURNOVER.agent }, input: {}, chat: { text, as: { roles: ['employee'] }, ...chat } } as Parameters<MadeUpStudio['order']>[0], DRAFT)
const stepsOf = (id: string): TryStep[] => (studio.progress.get(id) ?? []).flatMap((one) => TryProgress.parse(one).steps)
const about = (id: string) => stepsOf(id).findLast(({ key }) => key === 'answer')?.talk?.sheets ?? []
const heads = (id: string) => about(id).map(({ sheet, version, kind, title, by, basedOn }) => [sheet, version, kind, title, by, basedOn])
const inside = (id: string, sheet: number, version: number): TrySheet => {
  const told = stepsOf(id).filter(({ key }) => key === trySheetKey({ sheet, version }))
  // a version never changes, so nobody needs to hear it twice
  expect(told).toHaveLength(1)
  const { output } = told[0]!
  if (!output || !('value' in output)) throw new Error(JSON.stringify(output).slice(0, 300))
  return TrySheet.parse(output.value)
}
const answered = async (id: string): Promise<StudioLinkAnswer> => {
  await until('the order is answered', () => studio.answers.has(id), 30_000)
  return studio.answers.get(id)![0]!
}
/** Sends a message to which the model says this, and waits for the end. */
async function says(text: string, chat: Partial<TryChat>, ...script: Says[]): Promise<string> {
  world.script = inTurn(...script)
  const id = order(text, chat)
  const answer = await answered(id)
  if ('failed' in answer) throw new Error(JSON.stringify(answer))
  expect(TryResult.parse(answer.result)).toMatchObject({ state: 'done', problem: null })
  return id
}
const refusal = async (id: string): Promise<string> => {
  const answer = await answered(id)
  if (!('failed' in answer)) throw new Error('It was not refused')
  expect(answer.failed).toBe('input_refused')
  return answer.message
}
/** The last message as the model heard it. */
const asked = (): string => world.heard.at(-1)!.asked.at(-1)!
const chart = () => says('Make me a chart of the turnover by month', {}, ...CHART)

describe('what an answer puts beside a chat', () => {
  test('is named with the answer, and what stands in it comes once, with exactly the numbers of the finance system', async () => {
    const id = await chart()
    expect(heads(id)).toEqual([[1, 1, 'chart', 'Turnover by month', 'agent', null]])
    const { content } = inside(id, 1, 1)
    expect(content).toMatchObject({ kind: 'chart', data: { rows: [['2026-01', '42100.00', '31050.00'], ['2026-02', '48300.50', '33200.00'], ['2026-03', '45000.00', '38400.00']] } })
    // the source of the chart is the read that stands with the answer
    const { tools } = stepsOf(id).findLast(({ key }) => key === 'answer')!
    expect(tools.map(({ id: tool, receipt }) => [tool, receipt])).toEqual([['list-turnover', 'data' in content ? content.data.sources[0]!.receipt! : '']])
    // the step says what the answer rests on, and nothing of the sheet is written there a second time
    expect(JSON.stringify(stepsOf(id).filter(({ key }) => key === 'answer').map(({ input, output }) => [input, output]))).not.toContain('42100.00')
  })

  test('comes while the answer is written, before its last word', async () => {
    let goesOn = () => {}
    world.script = ({ turns }) => [reads('2026-01', '2026-02'), shows({ kind: 'table', title: 'Two months', data: [{ source: 1, ...BY_MONTH }] }), { pieces: ['There ', 'it is ', () => new Promise<void>((go) => (goesOn = go)), 'now.'], everyMs: 20 }][turns] as Says
    const id = order('A table')
    await until('the sheet is there', () => heads(id).length === 1)
    expect(studio.answers.has(id)).toBe(false)
    expect(inside(id, 1, 1).content.kind).toBe('table')
    await until('the words are there', () => stepsOf(id).some(({ talk }) => talk?.text.startsWith('There it')))
    goesOn()
    await answered(id)
    expect(inside(id, 1, 1).content.kind).toBe('table')
  })

  test('a chat without a sheet says nothing of any', async () => {
    const id = await says('Hello', {}, 'Good morning.')
    expect(stepsOf(id).findLast(({ key }) => key === 'answer')!.talk).not.toHaveProperty('sheets')
    expect(stepsOf(id).some(({ kind }) => kind === 'sheet')).toBe(false)
  })
})

describe('the next message', () => {
  test('goes on with it: the agent hears which one is open and what of it is seen, and the version that it makes is told with this answer alone', async () => {
    const first = await chart()
    const second = await says('Make the bars blue', { after: first, sheets: { open: { sheet: 1, version: 1, view: { search: '2026-02' } } } }, shows({ sheet: 1, chart: { colours: { Lamps: 'blue' } } }), 'Done.')
    expect(asked()).toContain('Turnover by month')
    expect(asked()).toContain('2026-02')
    expect(heads(second)).toEqual([[1, 2, 'chart', 'Turnover by month', 'agent', 1]])
    expect(inside(second, 1, 2).content).toMatchObject({ chart: { colours: { Lamps: 'blue' } } })
    expect(heads(first)).toHaveLength(1)
  })

  test('brings what the person has changed by hand: each change is a version, and the agent works with the last one', async () => {
    const first = await chart()
    const second = await says('What did I change?', {
      after: first,
      sheets: {
        open: { sheet: 1, version: 3 },
        changes: [{ sheet: 1, change: { from: 1, newest: 1, cells: [{ line: 0, column: 1, is: '42.100,75' }] } }, { sheet: 1, change: { from: 2, newest: 2, title: 'Turnover, corrected' } }],
      },
    }, 'January, and the name.')
    expect(heads(second)).toEqual([[1, 2, 'chart', 'Turnover by month', 'person', 1], [1, 3, 'chart', 'Turnover, corrected', 'person', 2]])
    expect(inside(second, 1, 2).content).toMatchObject({ data: { byHand: [{ column: 'Lamps', was: '42100.00', is: '42100.75' }] } })
    expect(asked()).toContain('which the person has made by hand')
    expect(asked()).toContain('Turnover, corrected')
    // the next one of the agent keeps what the person has written
    const third = await says('As a line', { after: second, sheets: { open: { sheet: 1, version: 3 } } }, shows({ sheet: 1, chart: { form: 'line' } }), 'Done.')
    expect(heads(third)).toEqual([[1, 4, 'chart', 'Turnover, corrected', 'agent', 3]])
    expect(inside(third, 1, 4).content).toMatchObject({ chart: { form: 'line' }, data: { byHand: [{ is: '42100.75' }] } })
  })

  test('what the area does not take is refused with the message, says why, and the same message without it goes on', async () => {
    const first = await chart()
    const change = (more: object) => ({ after: first, sheets: { changes: [{ sheet: 1, change: { from: 1, newest: 1, ...more } }] } })
    expect(await refusal(order('Look', change({ title: 'DE89 3704 0044 0532 0130 00' })))).toContain('What you have changed by hand was not taken')
    expect(await refusal(order('Look', change({ cells: [{ line: 0, column: 1, is: 'many' }] })))).toContain('A cell cannot be so')
    expect(await refusal(order('Look', { after: first, sheets: { changes: [{ sheet: 7, change: { from: 1, newest: 1, title: 'x' } }] } }))).toContain('not there any more')
    const second = await says('Look', { after: first }, 'I look.')
    expect(about(second)).toEqual([])
  })

  test('an address that somebody writes into a sheet is hidden before any model reads it', async () => {
    const first = await says('A document', {}, shows({ kind: 'document', title: 'Notes', text: 'Call the shop.' }), 'Here.')
    const second = await says('Read it', { after: first, sheets: { changes: [{ sheet: 1, change: { from: 1, newest: 1, text: 'Write to kim@acme.test.' } }] } }, { tool: 'read-sheet', input: { sheet: 1 } }, 'I have read it.')
    const { content } = inside(second, 1, 2)
    expect(content).toMatchObject({ kind: 'document', text: expect.stringMatching(/^Write to \[email [^\]]+\]\.$/) })
    expect(JSON.stringify(world.heard)).not.toContain('kim@acme.test')
  })

  test('a change that was kept with a message which was refused after it is not kept twice', async () => {
    const first = await chart()
    const changes = [{ sheet: 1, change: { from: 1, newest: 1, title: 'Mine' } }]
    // the second change is wrong, so the message is refused when the first one is kept already
    await refusal(order('Look', { after: first, sheets: { changes: [...changes, { sheet: 1, change: { from: 2, newest: 2, cells: [{ line: 0, column: 1, is: 'many' }] } }] } }))
    const second = await says('Look', { after: first, sheets: { open: { sheet: 1, version: 3 }, changes: [...changes, { sheet: 1, change: { from: 2, newest: 2, cells: [{ line: 0, column: 1, is: '7' }] } }] } }, 'I look.')
    expect(heads(second)).toEqual([[1, 2, 'chart', 'Mine', 'person', 1], [1, 3, 'chart', 'Mine', 'person', 2]])
    // and when the person thinks again, their next change comes behind those that nobody told them of
    const other = await chart()
    await refusal(order('Look', { after: other, sheets: { changes: [...changes, { sheet: 1, change: { from: 2, newest: 2, title: 'y'.repeat(201) } }] } }))
    const third = await says('Look', { after: other, sheets: { open: { sheet: 1, version: 2 }, changes: [{ sheet: 1, change: { from: 1, newest: 1, title: 'Another' } }] } }, 'I look.')
    expect(heads(third)).toEqual([[1, 2, 'chart', 'Mine', 'person', 1], [1, 3, 'chart', 'Another', 'person', 1]])
    expect(asked()).toContain('Another')
  })

  test('somebody else was faster: a version of the agent that the person has not seen is not written over', async () => {
    const first = await chart()
    const second = await says('As a line', { after: first }, shows({ sheet: 1, chart: { form: 'line' } }), 'Done.')
    expect(await refusal(order('Look', { after: second, sheets: { changes: [{ sheet: 1, change: { from: 1, newest: 1, title: 'Late' } }] } }))).toContain('Somebody else was faster')
  })
})

describe('what is large, and what is a file', () => {
  test('a page of nearly two megabytes comes whole', async () => {
    const text = `<h1>Long</h1>${'<p>Lamps and bulbs, month by month.</p>'.repeat(48_000)}`
    const id = await says('A long page', {}, shows({ kind: 'page', title: 'Long', text }), 'Here.')
    const { content } = inside(id, 1, 1)
    expect(content.kind === 'page' && content.html.length).toBeGreaterThan(1_800_000)
  })

  test('a picture comes with its bytes', async () => {
    const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    const kept = { id: Bun.randomUUIDv7(), bytes: png.length, digest: new Bun.CryptoHasher('sha256').update(png).digest('hex') }
    studio.handedIn.set(kept.id, png)
    const first = await says('Look at this', { files: [{ name: 'shelf.png', kept }] }, 'I see.')
    const [{ id: file }] = (await t.owner`select id from files where name = 'shelf.png'`) as [{ id: string }]
    const second = await says('Show it', { after: first }, shows({ kind: 'picture', title: 'Shelf', file, shows: 'A shelf' }), 'There.')
    const { content, picture } = inside(second, 1, 1)
    expect(content).toMatchObject({ kind: 'picture', name: 'shelf.png' })
    expect(picture).toBe(Buffer.from(png).toString('base64'))
  })
})
