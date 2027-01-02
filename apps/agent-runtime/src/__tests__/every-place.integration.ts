/**
 * Every place where a text comes in or goes out, in the whole program (epic #1969): a case with all that people, systems and files say in it, a
 * conversation, a chat program, the agent of another company, what agents remember, and what somebody can take along.
 *
 * Each of them gets a word of its own. The organization hides all of these words, and then none of them stands in a row of the database, reaches
 * a model or leaves with an export. The same ways are gone once before without that rule: there every word comes through, so a way that has
 * lost its text on the road does not pass for one that is checked.
 *
 * Then the same with the kinds that an organisation chooses itself (GRD-7): each way gets a town, a job, an organisation, a day and a link.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CONTENT_PLACES } from '@nexgile/agent-spec/content-rules'
import { call, type TestCaller } from './callers.ts'
import { type MadeUpKind, saidWith, valuesOfKinds } from './every-place-kinds.ts'
import { everyPlace, type Way, WAYS } from './every-place-world.ts'

setDefaultTimeout(120_000)

/** The rounds in which each way gets one value of every kind, and not a word: as they are, hidden, and with days that are moved. */
const [KINDS_COME, KINDS_HIDDEN, DAYS_MOVED] = [4, 5, 6]
const kindsOf = (way: Way, round: number) => valuesOfKinds(WAYS.indexOf(way) + (round - KINDS_COME) * WAYS.length)

let w: Awaited<ReturnType<typeof everyPlace>>
beforeAll(async () => {
  w = await everyPlace({ isTraced: true, word: (way, round) => (round < KINDS_COME ? `Falkenhorst${way}${round}` : saidWith(kindsOf(way, round))) })
})
afterAll(() => w?.drop())

/** What goes in and out of a step and of a tool stands in the traces, as long as an administrator lets it. */
const IN_TRACES: Way[] = ['start', 'question', 'event', 'read', 'tool', 'file', 'result', 'agent', 'again', 'found', 'told', 'other']
/** Where a hidden value may still stand, and nowhere else. */
const STAYS: Record<string, string[]> = {
  // an action gets the true value back in the moment in which it goes out
  ...Object.fromEntries((['start', 'question', 'event', 'read', 'tool', 'file'] as const).map((way) => [way, ['system']])),
  // Mia reads and takes along what she has written herself, here and in her chat program
  ...Object.fromEntries((['said', 'later', 'title', 'telegram'] as const).map((way) => [way, ['own']])),
  // the agent of the other company has said it
  other: ['other agent'],
  // what a model writes by itself, without having read it: the engine keeps its answer until the run is forgotten, and nothing shows it
  agent: ['operation_outputs', 'system'],
  answered: ['operation_outputs'],
}

describe('a word of the organisation', () => {
  test('comes through on every way as long as no rule says otherwise', async () => {
    await w.allTheWays()
    const seen = await w.whereSeen()
    expect(Object.keys(seen).sort()).toEqual([...WAYS].sort())
    // what a model reads and what somebody can take along: each way leads to one of them, but for what waits for its first answer
    expect(WAYS.filter((way) => !seen[way]!.some((place) => ['model', 'export', 'own'].includes(place)))).toEqual(['address'])
    expect(WAYS.filter((way) => seen[way]!.includes('traces'))).toEqual(IN_TRACES)
  })

  test('that is hidden stands in no table, reaches no model and leaves with no export', async () => {
    w.goOn(2)
    await w.rule(1, 'hide')
    await w.allTheWays()
    expect(await w.whereSeen()).toEqual(STAYS)
  })

  test('that is refused does not get in, whoever writes it, and nothing of it is kept', async () => {
    const { program, otto, mia, shop, heard, given, exports, own, chats, wordOf, ask, at, answered, waitsFor, isOver, aChatProgram } = w
    const { runId: waits } = await ask(otto, 'POST', '/workflows/ways/runs', { input: { number: 'N-3', words: 'Nothing special.' } })
    const { conversation, turn } = await ask(mia, 'POST', '/conversations', { package: 'orders', agent: 'talker', text: 'Good morning.' })
    await answered(conversation, turn)
    const { runs: [{ id: failed }] } = await ask(otto, 'GET', '/runs?state=failed&limit=1')
    w.goOn(3)
    await w.rule(2, 'refuse')
    heard.length = given.length = exports.length = own.length = chats.length = 0
    const says = async (who: TestCaller, method: string, path: string, body: unknown, headers = {}) => {
      const { status, body: answer } = await call(program, who, method, path.startsWith('/api') ? path : at(path), body, headers)
      return [status, answer.error?.reason ?? answer.problem?.code ?? null]
    }
    const tried = {
      start: await says(otto, 'POST', '/workflows/ways/runs', { input: { number: 'N-4', words: wordOf('start') } }),
      address: await says(shop, 'POST', '/api/v1/events/finance.orders.ways.by-event', { number: 'N-5', words: wordOf('address') }, { 'webhook-id': 'event-3' }),
      question: await says(mia, 'POST', `/questions/${await waitsFor(waits, 'question')}/answer`, { answer: { words: wordOf('question') } }),
      said: await says(mia, 'POST', '/conversations', { package: 'orders', agent: 'talker', text: wordOf('said') }),
      later: await says(mia, 'POST', `/conversations/${conversation}/messages`, { text: wordOf('later') }),
      title: await says(mia, 'PATCH', `/conversations/${conversation}`, { title: wordOf('title') }),
      trystep: await says(otto, 'POST', `/runs/${failed}/retry-step`, { step: 'send', reason: wordOf('trystep') }),
      together: await says(otto, 'POST', '/runs/retry-steps', { runs: [failed], reason: wordOf('trystep') }),
      settled: await says(otto, 'POST', '/runs/settled', { runs: [failed], reason: wordOf('trystep') }),
      mark: await says(otto, 'PUT', `/runs/${failed}/mark`, { good: false, why: wordOf('mark') }),
    }
    expect(tried).toEqual({ ...Object.fromEntries(Object.keys(tried).map((way) => [way, [400, 'content_refused']])), address: [422, 'content_refused'], question: [200, 'content_refused'] } as unknown as typeof tried)
    // the bank says it to a case that waits: the step ends there
    await ask(mia, 'POST', `/questions/${await waitsFor(waits, 'question')}/answer`, { answer: { words: 'I know nothing.' } })
    await waitsFor(waits, 'event')
    await ask(shop, 'POST', '/events', { event: 'bank-told', key: 'N-3', value: { words: wordOf('event') } })
    await isOver(waits)
    expect((await ask(otto, 'GET', `/runs/${waits}`)).error).toEqual({ code: 'content_refused', step: 'told' })
    await aChatProgram()
    expect(chats.at(-1)).toStartWith('The rules of this area do not let this message in.')
    expect(await w.whereSeen()).toEqual({})
  })
})

describe('a town, a job, an organisation, a day and a link', () => {
  const kinds = Object.keys(valuesOfKinds(0)) as MadeUpKind[]
  const seenOf = async () => Object.fromEntries(await Promise.all(kinds.map(async (kind) => [kind, await w.whereSeen((way) => kindsOf(way, w.round())[kind])])))

  test('come through on every way as long as nobody has chosen them', async () => {
    w.goOn(KINDS_COME)
    await w.rulesAre(3, {}, false)
    await w.allTheWays()
    const seen = await seenOf()
    for (const kind of kinds) expect([kind, WAYS.filter((way) => !seen[kind]![way]), WAYS.filter((way) => seen[kind]![way]?.includes('traces'))]).toEqual([kind, [], IN_TRACES])
  })

  /** More than of a word of the organisation: what an agent makes up itself in a case is looked at only for own words, as with the kinds of before (`email`). */
  const STAYS_OF_EMAIL = { ...STAYS, agent: ['export', 'operation_outputs', 'run_steps', 'runs', 'system', 'traces'] }
  /** And these kinds an area shows at first to the person who talks (`shownToPeople`). */
  const STAYS_OF_KIND = { ...STAYS_OF_EMAIL, found: ['own'], handed: ['own'], answered: ['operation_outputs', 'own'] }
  const everywhere = <Rule extends string>(chosen: readonly MadeUpKind[], rule: Rule) => Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries(chosen.map((kind) => [kind, rule]))]))

  test('that are hidden stand in no table, reach no model and leave with no export: not one of the kinds, on not one of the ways', async () => {
    w.goOn(KINDS_HIDDEN)
    await w.rulesAre(4, { content: { places: everywhere(kinds, 'hide') } }, true)
    await w.allTheWays()
    const seen = await seenOf()
    for (const kind of kinds) expect([kind, seen[kind]]).toEqual([kind, kind === 'email' ? STAYS_OF_EMAIL : STAYS_OF_KIND])
  })

  test('a day that a model reads moved stands nowhere as it was, and the system gets the true one', async () => {
    w.goOn(DAYS_MOVED)
    await w.rulesAre(5, { content: { places: everywhere(['date'], 'hide'), hiddenAs: { date: 'moved' } } }, true)
    await w.allTheWays()
    expect(await w.whereSeen((way) => kindsOf(way, w.round()).date)).toEqual(STAYS_OF_KIND)
    // it reads another day behind the sign, and only there
    expect(w.heard.join('\n')).toMatch(/, of \[date \d+ \w{5} \d{1,2} [A-Z][a-z]+ \d{4}\], from/)
    expect(w.heard.join('\n')).not.toMatch(/, of \d{1,2} [A-Z][a-z]+ \d{4}, from/)
  })
})
