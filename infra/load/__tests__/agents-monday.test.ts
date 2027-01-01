/** The parts of A8 (END-4, #2214) that need no installation: a mistake here would hide a break that was never there, or time that nobody waited. */
import { afterEach, describe, expect, it } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import { CHANGES, isChange, type Trouble, TROUBLES, TWENTY, WITH_A_SMALL_DISK } from '../agents/breaks.ts'
import { type Behaviour, type Books, type Company, RARE, serveCompany, VECTOR_SIZE, vectorOf } from '../agents/company.ts'
import { olderVersions } from '../../agent-runtime/older.ts'
import { mondayFiles, mondaySettings } from '../agents/monday-package.ts'
import { outside, slowestMoments } from '../agents/monday.ts'
import { A8, backOf, breaksOf, fileOf, partsOf, waitingOf } from '../scenarios/A8-agents-monday.ts'

describe('A8', () => {
  it('is what the issue asks for at scale 1, and a small run has some of everything', () => {
    // 2 GB of files at the same moment, of 50 MB each
    expect(A8.plan(1)).toEqual({ people: 2_000, conversations: 300, eventsPerSecond: 50, filesAtOnce: 40, searchers: 20, programsInBoxes: 20, reportsAtOnce: 10, approvalsThatWait: 5_000, messagesOfOneTalk: 500, refusalsPerSecond: 20, peopleWithLetters: 20 })
    expect(Object.values(A8.plan(0.001)).every((many) => many >= 1)).toBe(true)
  })

  it('breaks each kind of thing twice, and two at once four times', () => {
    expect(TWENTY).toHaveLength(20)
    const times = Map.groupBy(TWENTY.flat(), (one) => one)
    const once: readonly Trouble[] = ['stopped', 'clock', ...WITH_A_SMALL_DISK]
    for (const one of TROUBLES.filter((one) => !isChange([one]) && !once.includes(one))) expect([one, times.get(one)!.length >= 2]).toEqual([one, true])
    expect(TWENTY.filter((some) => some.length === 2)).toHaveLength(4)
  })

  it('takes other breaks from the environment, and refuses one that there is not', () => {
    expect(breaksOf({})).toEqual([...CHANGES, ...TWENTY, ['stopped'], ['clock']])
    expect(breaksOf({ AGENTS_LOAD_BREAKS: 'none' })).toEqual([])
    expect(breaksOf({ AGENTS_LOAD_BREAKS: 'program,changeover+model' })).toEqual([['program'], ['changeover', 'model']])
    expect(() => breaksOf({ AGENTS_LOAD_BREAKS: 'program,moon' })).toThrow('"moon"')
    // nobody fills the disk of a whole machine
    expect(() => breaksOf({ AGENTS_LOAD_BREAKS: 'disk' })).toThrow('"disk"')
  })

  it('is updated from the last version and goes back to it before anything breaks, and the last version knows every part that it names', () => {
    expect(CHANGES).toEqual([['update'], ['back'], ['update'], ['new-parts']])
    expect(TWENTY.some(isChange)).toBe(false)
    const last = olderVersions().findLast(({ everyPart }) => everyPart)!
    expect(last).toMatchObject({ back: true, comparesTeams: true })
  })

  it('goes back by half an hour, by less in a short run, or not at all', () => {
    expect(backOf({}, 2 * 3_600_000)).toBe(30 * 60_000)
    expect(backOf({}, 20 * 60_000)).toBe(5 * 60_000)
    expect(backOf({ AGENTS_LOAD_BACK_MINUTES: '0' }, 60_000)).toBe(0)
    for (const wrong of ['-1', 'soon', '90']) expect(() => backOf({ AGENTS_LOAD_BACK_MINUTES: wrong }, 3_600_000)).toThrow('AGENTS_LOAD_BACK_MINUTES')
  })

  it('has files of 50 MB, of 100 when it is told, and says it to the area; the last version does not know such files', () => {
    const MIB = 2 ** 20
    expect([fileOf({}, CHANGES), fileOf({ AGENTS_LOAD_FILE_MB: '100' }, TWENTY)]).toEqual([50 * MIB, 100 * MIB])
    expect(() => fileOf({ AGENTS_LOAD_FILE_MB: '100' }, CHANGES)).toThrow('without an update')
    for (const wrong of ['0', '101', 'large', '1.5']) expect(() => fileOf({ AGENTS_LOAD_FILE_MB: wrong }, [])).toThrow('AGENTS_LOAD_FILE_MB')
  })

  it('has a handbook as large as the company, or as large as it is told', () => {
    expect([partsOf({}, 1), partsOf({}, 0.1), partsOf({}, 0.001)]).toEqual([1_000_000, 100_000, 20_000])
    expect(partsOf({ AGENTS_LOAD_PARTS: '50000' }, 1)).toBe(50_000)
    expect([waitingOf({}, 1_000), waitingOf({ AGENTS_LOAD_WAITING: '5000' }, 1_000)]).toEqual([1_000, 5_000])
    for (const wrong of ['0', 'many', '1.5']) expect(() => waitingOf({ AGENTS_LOAD_WAITING: wrong }, 1)).toThrow('AGENTS_LOAD_WAITING')
    for (const wrong of ['12', 'many', '1.5e9']) expect(() => partsOf({ AGENTS_LOAD_PARTS: wrong }, 1)).toThrow('AGENTS_LOAD_PARTS')
  })

  it('runs a package without a mistake', () => {
    const read = readPackage(mondayFiles())
    expect(read.ok ? [] : read.problems).toEqual([])
  })

  it('says it when the settings of the load test have no place for a part any more', () => {
    expect(() => mondaySettings({ objects: { address: 'http://127.0.0.1:1', bucket: 'b' }, boxes: 'http://127.0.0.1:2', studio: 'http://127.0.0.1:3', index: { host: '127.0.0.1', port: 4, user: 'r' }, grpcPort: 5 })('areas: {}\n')).toThrow('have no')
  })
})

it('what went on during a break does not count as time that people usually wait', () => {
  const times = [{ at: 0, ms: 5 }, { at: 8, ms: 5 }, { at: 12, ms: 1 }, { at: 19, ms: 3 }, { at: 20, ms: 7 }]
  expect(outside(times, [[10, 20]])).toEqual([5, 7])
  expect(outside(times, [])).toEqual([5, 5, 1, 3, 7])
})

it('says in which ten seconds of the day most had to wait, and not where one alone was slow', () => {
  const at = (second: number, ...ms: number[]) => ms.map((one, i) => ({ at: 1_000 + second * 1_000 + i, ms: one }))
  const times = [...at(3, 10, 12, 9_000), ...at(14, 300, 400, 500), ...at(28, 20, 30, 40), ...at(29, 50, 60)]
  expect(slowestMoments(times, 1_000, 2)).toEqual([{ after: 10, ms: 400, of: 3 }, { after: 20, ms: 40, of: 5 }])
  expect(slowestMoments([], 1_000)).toEqual([])
})

describe('the made-up company', () => {
  let company: Company
  const open = (behaviour: Partial<Behaviour> = {}) => (company = serveCompany({ ledgerMs: 1, archiveMs: 1, modelMs: 40, ...behaviour }))
  afterEach(() => company.stop())
  const ask = (messages: object[], tools: string[] = [], signal?: AbortSignal) =>
    fetch(`${company.url}/model/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'system', content: 'You help people.' }, ...messages], tools: tools.map((name) => ({ type: 'function', function: { name } })) }), ...(signal && { signal }) })
  const question = { role: 'user', content: 'What does the handbook say about the anchor?' }

  it('gives an answer in pieces over the time of the model, and the same words as in one piece', async () => {
    open({ modelPieces: 4 })
    const chunks: string[] = []
    for await (const chunk of (await ask([question])).body!.pipeThrough(new TextDecoderStream())) chunks.push(chunk)
    expect(chunks.length).toBeGreaterThan(2)
    const words = (text: string) => [...text.matchAll(/^data: (\{.*\})$/gm)].map(([, line]) => (JSON.parse(line!) as { choices: Array<{ delta: { content?: string } }> }).choices[0]?.delta.content ?? '').join('')
    await company.stop()
    open()
    expect(words(chunks.join(''))).toBe(words(await (await ask([question])).text()))
  })

  it('looks into the handbook once, and only when it has one', async () => {
    open()
    expect(await (await ask([question], ['find-rules'])).text()).toContain('"find-rules"')
    expect(await (await ask([question, { role: 'assistant', content: null }, { role: 'tool', content: '[]' }], ['find-rules'])).text()).not.toContain('tool_calls')
    expect(await (await ask([question])).text()).not.toContain('tool_calls')
  })

  it('refuses every call or says nothing while the model is away, and answers again afterwards', async () => {
    open({ modelAway: 'refuses' })
    expect((await ask([question])).status).toBe(503)
    const set = (behaviour: Partial<Behaviour>) => fetch(`${company.url}/_set`, { method: 'POST', body: JSON.stringify(behaviour) })
    await set({ modelAway: 'silent' })
    await expect(ask([question], [], AbortSignal.timeout(200))).rejects.toThrow()
    await set({ modelAway: 'no' })
    expect((await ask([question])).status).toBe(200)
  })

  it('gives the vector of a rare word to each question with it, and counts what it was asked', async () => {
    open()
    const answer = await fetch(`${company.url}/model/v1/embeddings`, { method: 'POST', body: JSON.stringify({ input: [`What about the ${RARE[3]}?`, 'Something else'] }) })
    const { data } = (await answer.json()) as { data: Array<{ embedding: number[] }> }
    expect(data.map(({ embedding }) => embedding.length)).toEqual([VECTOR_SIZE, VECTOR_SIZE])
    expect(data[0]!.embedding).toEqual(vectorOf(RARE[3]))
    expect(data[1]!.embedding).not.toEqual(data[0]!.embedding)
    expect(((await (await fetch(`${company.url}/_books`)).json()) as Books).calls.embeddings).toBe(1)
  })
})
