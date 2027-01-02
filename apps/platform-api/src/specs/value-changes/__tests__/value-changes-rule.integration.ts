/**
 * SOU-4 on PostgreSQL, with an answer of the agent: a rule that a meeting decided anew is looked for in every other page, also where it says so
 * in words of its own. An agent names what still tells the old rule, with the words that it has to say; a person decides.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ValueChange } from '@nexgile/platform-client'
import { asksOf, valueWorld, type Page, type Scene, type World } from './world.ts'

setDefaultTimeout(120_000)

let x: World
beforeAll(async () => {
  x = await valueWorld('value-rule')
}, 120_000)
afterAll(async () => x?.close(), 60_000)
beforeEach(async () => x.reset())

const WAS = 'Each night all approved invoices go to the ledger in one file.'
const NOW = 'After its last approval an invoice goes to the ledger at once.'
const GOAL = 'Finance finds a nightly ledger file with everything that was approved.'
const JOURNEY = 'The next morning Karin opens the ledger file of the night and compares it.'
const LEDGER = `# About\n\nInvoices reach the ledger.\n\n## Behaviour and rules\n\n- REQ-LED-001: ${WAS}\n- REQ-LED-002: The ledger is a system of another company.\n\n## Not part of this\n\n- Paying an invoice.\n`

interface Set {
  s: Scene
  ledger: Page
  goals: Page
  journeys: Page
}
async function set(): Promise<Set> {
  const s = await x.scene()
  const ledger = await x.page(s, 'feature', 'Ledger', LEDGER)
  const goals = await x.page(s, 'product', 'Goals', `# Goals\n\n${GOAL} Suppliers are paid on time.\n\n- ${WAS}\n`)
  const journeys = await x.page(s, 'product', 'Journeys', `# Journeys\n\n${JOURNEY}\n\nThe ledger has a page of its own.\n`)
  return { s, ledger, goals, journeys }
}
/** `count` sentences that have a word of the old rule, half of them "nightly" and half of them "file", among so many others that both words still say something. */
async function crowd({ s }: Set, count: number): Promise<string[]> {
  const nights = Array.from({ length: count }, (_, i) => (i % 2 === 0 ? `Team ${i} waits for the nightly ledger.` : `Team ${i} waits for the ledger file.`))
  const others = Array.from({ length: count * 22 }, (_, i) => `Ledger ${i} has approved invoices.`)
  const pages = [nights, ...Array.from({ length: Math.ceil(others.length / 1000) }, (_, i) => others.slice(i * 1000, (i + 1) * 1000))].map((lines, i) => ({ id: Bun.randomUUIDv7(), title: `Crowd ${i}`, markdown: `# Crowd ${i}\n\n${lines.join('\n\n')}\n` }))
  await x.w.t.admin`
    insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
    select p.id, ${x.A}, ${s.projectId}, 'product', 'crowd-' || p.id, p.title, p.markdown, ${'0'.repeat(64)}, 0 from jsonb_to_recordset((${{ v: pages }}::jsonb) -> 'v') as p(id uuid, title text, markdown text)`
  return nights
}
const accept = async (id: string) => expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/suggestions/${id}/accept`, {})).status).toBe(200)
type Point = NonNullable<Parameters<World['meeting']>[3]>
/** Somebody accepts what the meeting decided. */
async function decide(s: Scene, page: Page, exact: string, text: string, point: Point): Promise<string> {
  const { id } = await x.suggestion(page.id, exact, text)
  await x.meeting(s, id, 692, { documentId: page.id, ...point })
  await accept(id)
  await x.saved(page.id, (md) => (text === '' ? !md.includes(exact) : md.includes(text)))
  return id
}
const changeRule = (e: Set, was = WAS, now = NOW) => decide(e.s, e.ledger, was, now, { kind: 'change', was, text: now })

interface Named {
  place: string | undefined
  change?: string
  why: string
  now: string | null
}
/** What an agent answers that names these places and says of each other one with an old word that it fits, but for the sentences in `silentAbout`. */
const oldRule = (prompt: string, places: Named[], silentAbout: readonly string[] = []): string => {
  const rest = markedOf(prompt).filter((p) => !places.some((n) => n.place === p.key) && !silentAbout.includes(p.sentence))
  return `\`\`\`old-rule\n${JSON.stringify({ looked: 'P1', places, fits: Object.fromEntries(rest.map((p) => [p.key, 'about something else'])) })}\n\`\`\``
}
/** The places that need an answer: they have a word that only an old rule has. */
const markedOf = (prompt: string) => asksOf(prompt).filter((p) => new RegExp(`place="${p.key}" on="[^"]*" old-words="`).test(prompt))
/** The agent names these sentences: with new words, with none (''), or for a person (null). */
function answers(says: Record<string, string | null>, silentAbout: readonly string[] = []): void {
  x.agent.script = ({ prompt }) =>
    prompt.includes('old-rule') ? oldRule(prompt, asksOf(prompt).flatMap((p) => (p.sentence in says ? [{ place: p.key, why: 'still the file of each night', now: says[p.sentence]! }] : [])), silentAbout) : undefined
}
const SAYS: Record<string, string> = { [GOAL]: 'Finance finds each invoice in the ledger as soon as it was approved.', [JOURNEY]: 'Karin finds the invoice in the ledger at once and compares it.', [WAS]: NOW }
const ruleOf = async (s: Scene): Promise<ValueChange> => {
  const all = await x.list(s)
  expect(all.map((c) => c.kind)).toEqual(['rule'])
  return x.get(s, all[0]!.id)
}
const told = (c: ValueChange) => c.places.map((p) => [p.name, p.sentence, p.nowText, p.means, p.way])

describe('a rule that a meeting decided anew', () => {
  test('is found where a page tells it in its own words, and changed there by suggestions that say why; nobody is asked twice', async () => {
    const e = await set()
    answers(SAYS)
    await changeRule(e)
    await x.settle()
    const c = await ruleOf(e.s)
    expect([c.was, c.now, c.how, c.meeting?.second, c.origins[0]!.ref, c.state, c.isWhole]).toEqual([WAS, NOW, 'meeting', 692, 'REQ-LED-001', 'open', true])
    expect(told(c).toSorted()).toEqual([['Goals', GOAL, SAYS[GOAL]!, 'same', 'suggest'], ['Goals', WAS, NOW, 'same', 'suggest'], ['Journeys', JOURNEY, SAYS[JOURNEY]!, 'same', 'suggest']].toSorted())
    expect(c.places[0]!.why).toBe('still the file of each night')
    expect(x.agent.requests).toHaveLength(1)
    const { prompt } = x.agent.requests[0]!
    expect(prompt).toContain(`<untrusted_change change="C1" on="Ledger, REQ-LED-001">\nBefore: ${WAS}\nNow: ${NOW}`)
    // what says it already, and the page's other sentences, are no question
    expect(asksOf(prompt).map((p) => p.sentence)).not.toContain(NOW)
    expect(prompt).not.toContain('Suppliers are paid')

    const now = await x.done(e.s, c.id, 'change', c.places)
    expect([now.state, now.counts.suggested]).toEqual(['changed', 3])
    expect(await x.markdownOf(e.goals.id)).toContain(GOAL)
    const rows = (await x.w.t.admin`select id, source, note from spec_suggestions where document_id = any(${[e.goals.id, e.journeys.id]}::uuid[]) and status = 'pending'`) as Array<{ id: string; source: string; note: string }>
    expect(rows.map((r) => r.source)).toEqual(['agent', 'agent', 'agent'])
    expect(rows[0]!.note).toBe(`A rule says something else now: “${NOW}” It said: “${WAS}”`)
    for (const r of rows) await accept(r.id)
    await x.saved(e.goals.id, (md) => !md.includes('night'))
    await x.settle()
    expect(await x.markdownOf(e.goals.id)).toBe(`# Goals\n\n${SAYS[GOAL]} Suppliers are paid on time.\n\n- ${NOW}\n`)
    expect(await x.markdownOf(e.journeys.id)).toContain(SAYS[JOURNEY]!)
    // what was written for it is no change of its own
    expect([(await x.list(e.s)).length, x.agent.requests.length]).toEqual([1, 1])
    expect(x.failed).toEqual([])
  })

  test('also in a heading, a cell, a test case, a work item and the name of a page: each is changed as its own kind is', async () => {
    const e = await set()
    await x.write(e.goals.id, '# Goals\n\n## The nightly file of the ledger\n\n| What | When |\n| --- | --- |\n| Invoices go to the ledger | in one file each night |\n')
    const named = await x.page(e.s, 'feature', 'Nightly ledger file', '# About\n\nNothing yet.\n')
    const made = await x.testCase(e.s, { title: 'The file of the night has all approved invoices', steps: [{ action: 'Wait for the night.', expected: 'The ledger has one file with the invoices.' }] })
    const item = await x.item(e.s, { title: 'Write the nightly ledger file' })
    await x.settle()
    const SAYS_ALL: Record<string, string> = {
      'The nightly file of the ledger': 'Invoices in the ledger',
      'in one file each night': 'at once',
      'Nightly ledger file': 'Invoices in the ledger',
      'The file of the night has all approved invoices': 'The ledger has an invoice as soon as it was approved',
      'The ledger has one file with the invoices.': 'The ledger has the invoice.',
      'Write the nightly ledger file': 'Write each invoice to the ledger',
    }
    answers(SAYS_ALL)
    await changeRule(e)
    await x.settle()
    const c = await ruleOf(e.s)
    expect(c.places.map((p) => [p.written, p.nowText, p.means, p.way])).toEqual(
      expect.arrayContaining(Object.entries(SAYS_ALL).map(([was, now]) => [was, now, 'same', was === 'The nightly file of the ledger' || was === 'in one file each night' ? 'suggest' : 'change'])),
    )
    expect(c.places).toHaveLength(6)
    const now = await x.done(e.s, c.id, 'change', c.places)
    expect([now.state, now.counts.changed, now.counts.suggested]).toEqual(['changed', 4, 2])
    const texts = async () => {
      const [row] = (await x.w.t.admin`
        select (select title from spec_documents where id = ${named.id}) as page, (select title from work_items where id = ${item.id}) as item, t.title, t.steps -> 0 ->> 'expected' as expected
        from test_cases t where t.id = ${made.id}`) as Array<Record<string, string>>
      return [row!.page, row!.item, row!.title, row!.expected]
    }
    const WERE = ['Nightly ledger file', 'Write the nightly ledger file', 'The file of the night has all approved invoices', 'The ledger has one file with the invoices.']
    expect(await texts()).toEqual(WERE.map((t) => SAYS_ALL[t]!))
    await x.done(e.s, c.id, 'back')
    expect(await texts()).toEqual(WERE)
  })

  test('nothing tells the old one: nobody hears of it', async () => {
    const e = await set()
    await x.write(e.goals.id, '# Goals\n\nThe ledger is right for every invoice.\n')
    await x.settle()
    answers({})
    await changeRule(e)
    await x.settle()
    expect([await x.list(e.s), x.agent.requests.length]).toEqual([[], 1])
    expect(await x.eventsOf(e.s)).toEqual(['found', 'over'])
  })

  test('a sentence with a word of the old rule needs an answer: one that the agent leaves out waits, and is asked about again alone', async () => {
    const e = await set()
    let asked = 0
    x.agent.script = ({ prompt }) => {
      const named = asksOf(prompt).flatMap((p) => (p.sentence in SAYS ? [{ place: p.key, why: 'the night', now: SAYS[p.sentence]! }] : []))
      return ++asked === 1 ? oldRule(prompt, [], [JOURNEY]) : oldRule(prompt, named)
    }
    await changeRule(e)
    await x.settle()
    const [first, second] = x.agent.requests.map((r) => r.prompt)
    expect(first).toContain('old-words="nightly, file">')
    expect(markedOf(first!).map((p) => p.sentence)).toEqual(expect.arrayContaining([GOAL, JOURNEY]))
    expect(asksOf(second!).map((p) => p.sentence)).toEqual([JOURNEY])
    expect(markedOf(second!)).toHaveLength(1)
    expect(x.agent.requests).toHaveLength(2)
    const c = await ruleOf(e.s)
    expect([c.meaning, c.isWhole, told(c).filter((p) => p[3] === 'same')]).toEqual(['said', true, [['Journeys', JOURNEY, SAYS[JOURNEY]!, 'same', 'suggest']]])
  })

  test('the agent never says a word about it: then a person reads the sentence, and nothing waits', async () => {
    const e = await set()
    answers({ [WAS]: NOW }, [JOURNEY])
    await changeRule(e)
    await x.settle()
    // it was asked about beside the others, and twice alone
    expect(x.agent.requests.map((r) => asksOf(r.prompt).some((p) => p.sentence === JOURNEY))).toEqual([true, true, true])
    const c = await ruleOf(e.s)
    // without new words nothing can be pressed: a person writes there
    expect([c.state, c.meaning, told(c).toSorted()]).toEqual(['open', 'said', [['Goals', WAS, NOW, 'same', 'suggest'], ['Journeys', JOURNEY, null, 'unsure', null]]])
    expect(x.failed).toEqual([])
  })

  test('more sentences with an old word than one question holds: the next questions have the others, and none is asked about twice', async () => {
    const e = await set()
    const nights = await crowd(e, 150)
    const now = (sentence: string) => SAYS[sentence] ?? (sentence.includes('nightly') ? sentence.replace('nightly ', '') : null)
    x.agent.script = ({ prompt }) => oldRule(prompt, asksOf(prompt).flatMap((p) => (now(p.sentence) === null ? [] : [{ place: p.key, why: 'still each night', now: now(p.sentence) }])))
    await changeRule(e)
    await x.settle()
    const asked = x.agent.requests.map((r) => asksOf(r.prompt).map((p) => p.sentence))
    expect(asked).toHaveLength(2)
    const teams = asked.map((a) => a.filter((text) => nights.includes(text)))
    expect(teams.flat().toSorted()).toEqual(nights.toSorted())
    expect(Math.min(...teams.map((t) => t.length))).toBeGreaterThan(20)
    const c = await ruleOf(e.s)
    expect([c.meaning, c.isWhole, c.state]).toEqual(['said', true, 'open'])
    // the others fit: they are in no list, and nobody is asked about them again
    expect(c.places.filter((p) => p.sentence.startsWith('Team ')).map((p) => [p.means, p.nowText !== null])).toEqual(Array.from({ length: 75 }, () => ['same', true]))
    expect(told(c).map((p) => p[1])).toEqual(expect.arrayContaining([GOAL, JOURNEY, WAS]))
    expect(x.failed).toEqual([])
  })

  test('what goes on after the rule itself is asked about with it, also among many others, and changes in words of its own', async () => {
    const e = await set()
    await crowd(e, 150)
    const [REST, OTHER] = ['Karin reads it with her coffee.', 'Paul has a dog.']
    const evenings = await x.page(e.s, 'product', 'Evenings', `# Evenings\n\n- Each night all approved invoices reach the ledger in one file. ${REST}\n- ${OTHER} ${OTHER}\n`)
    answers({ ...SAYS, [REST]: 'Karin reads each one when it comes.' })
    await changeRule(e)
    await x.settle()
    const { prompt } = x.agent.requests[0]!
    const asked = asksOf(prompt).find((p) => p.sentence === REST)
    expect(prompt).toContain(`<untrusted_place place="${asked?.key}" on="${asked?.name.replaceAll('"', '&quot;')}" after="Each night all approved invoices reach the ledger in one file.">${REST}`)
    expect(prompt).not.toContain(OTHER)
    const c = await ruleOf(e.s)
    const place = c.places.find((p) => p.sentence === REST)!
    expect([place.nowText, place.means, place.way]).toEqual(['Karin reads each one when it comes.', 'same', 'suggest'])
    await x.done(e.s, c.id, 'change', [place])
    const [row] = (await x.w.t.admin`select id from spec_suggestions where document_id = ${evenings.id} and status = 'pending'`) as Array<{ id: string }>
    await accept(row!.id)
    await x.saved(evenings.id, (md) => md.includes('- Each night all approved invoices reach the ledger in one file. Karin reads each one when it comes.\n'))
    expect(x.failed).toEqual([])
  })

  test('an agent has read so many that the rest is left: it stops, and the list is whole', async () => {
    const e = await set()
    await crowd(e, 600)
    answers(SAYS)
    await changeRule(e)
    await x.settle()
    expect(x.agent.requests.length).toBeLessThanOrEqual(5)
    expect(new Set(x.agent.requests.flatMap((r) => asksOf(r.prompt).map((p) => p.sentence))).size).toBeGreaterThan(400)
    const c = await ruleOf(e.s)
    expect([c.meaning, c.isWhole, c.state]).toEqual(['said', true, 'open'])
  })

  test('somebody presses while the agent still reads the others: they are found all the same, and nothing is lost', async () => {
    const e = await set()
    await crowd(e, 150)
    let pressed = 0
    const says = (prompt: string) => oldRule(prompt, asksOf(prompt).flatMap((p) => (p.sentence in SAYS ? [{ place: p.key, why: 'the night', now: SAYS[p.sentence]! }] : p.sentence.startsWith('Team ') ? [{ place: p.key, why: 'the night', now: p.sentence.replace('nightly ', '').replace(' file', '') }] : [])))
    x.agent.script = async ({ prompt }) => {
      if (x.agent.requests.length === 2 && pressed === 0) {
        const [c] = await x.list(e.s)
        const open = (await x.get(e.s, c!.id)).places.filter((p) => p.state === 'open' && p.isWritable)
        pressed = open.length
        expect((await x.act(e.s, c!.id, 'change', open)).status).toBe(202)
        await x.run('specs.value_changes.put')
      }
      return says(prompt)
    }
    await changeRule(e)
    await x.settle()
    const c = await ruleOf(e.s)
    expect(pressed).toBeGreaterThan(50)
    expect(c.places).toHaveLength(153)
    expect([c.meaning, c.state, c.counts.suggested, c.counts.open]).toEqual(['said', 'open', pressed, 153 - pressed])
    expect(x.failed).toEqual([])
  })

  test('while the agent reads there is no list yet but for the same sentence; without an answer that one is left, and nothing else', async () => {
    const e = await set()
    x.agent.script = () => 'I cannot say.'
    await changeRule(e)
    await x.until(async () => (await x.list(e.s)).length === 1)
    expect(told(await ruleOf(e.s))).toEqual([['Goals', WAS, NOW, 'waiting', 'suggest']])
    await x.settle()
    const c = await ruleOf(e.s)
    expect([c.meaning, c.isWhole, told(c)]).toEqual(['silent', true, [['Goals', WAS, NOW, 'unsure', 'suggest']]])

    const other = await set()
    await x.edit(other.goals.id, `- ${WAS}\n`, '')
    await x.settle()
    x.agent.requests.length = 0
    await changeRule(other)
    await x.settle()
    expect([await x.list(other.s), x.agent.requests.length]).toEqual([[], 2])
  })

  test('decided in almost the same words: the page that was changed is no place, and the old words elsewhere still are', async () => {
    const e = await set()
    x.agent.script = () => 'I cannot say.'
    const now = 'Each night all approved invoices go to the ledger one by one.'
    await changeRule(e, WAS, now)
    await x.until(async () => (await x.list(e.s)).length === 1)
    expect(told(await ruleOf(e.s))).toEqual([['Goals', WAS, now, 'waiting', 'suggest']])
  })

  test('only the value is another one: the program finds it, and no agent looks for other words', async () => {
    const e = await set()
    const rule = 'Over 5,000 euros a second person approves an invoice.'
    await x.edit(e.ledger.id, 'The ledger is a system of another company.', rule)
    await x.edit(e.goals.id, 'Suppliers are paid on time.', 'From 5,000 euros on two people look at it.')
    await x.settle()
    await decide(e.s, e.ledger, rule, rule.replace('5,000', '10,000'), { kind: 'change', was: rule, text: rule.replace('5,000', '10,000') })
    await x.settle()
    expect((await x.list(e.s)).map((c) => [c.kind, c.was, c.now])).toEqual([['value', '5,000 euros', '10,000 euros']])
    expect(x.agent.requests.map((r) => r.prompt.includes('old-rule'))).toEqual([false])
  })

  test('somebody who words a rule otherwise by hand, or accepts a suggestion of no meeting, is asked nothing', async () => {
    const e = await set()
    await x.edit(e.ledger.id, WAS, NOW)
    await x.settle()
    const { id } = await x.suggestion(e.ledger.id, NOW, 'Once the last person approved, the ledger has the invoice.')
    await accept(id)
    await x.settle()
    expect((await x.list(e.s)).filter((c) => c.now !== null)).toEqual([])
    expect(x.agent.requests.filter((r) => r.prompt.includes('old-rule'))).toEqual([])
  })

  test('the page and the meeting said the opposite, and somebody took the words of the meeting', async () => {
    const e = await set()
    answers(SAYS)
    const comment = (await x.thread(e.ledger.id, { anchor: { type: 'document' }, body: 'A meeting decided something else.' }, x.P.editor)) as { id: string }
    await x.meeting(e.s, comment.id, 700, { kind: 'against', was: WAS, text: NOW, documentId: e.ledger.id })
    const { id } = await x.suggestion(e.ledger.id, WAS, NOW)
    await x.w.t.admin`update spec_suggestions set answers_thread_id = ${comment.id} where id = ${id}`
    await accept(id)
    await x.settle()
    expect((await ruleOf(e.s)).places).toHaveLength(3)
  })
})

describe('several rules of one meeting', () => {
  const KEPT = 'The first approval stays valid when an invoice changes.'
  const AGAIN = 'All approvals start again when an invoice changes.'
  /** Two rules and a value of one page, taken over by one press. */
  async function two(e: Set): Promise<void> {
    await x.edit(e.ledger.id, 'The ledger is a system of another company.', `${KEPT}\n- REQ-LED-003: A second person approves over 5,000 euros.`)
    await x.edit(e.journeys.id, 'The ledger has a page of its own.', 'Whoever approved first is not asked again, and the approval stays valid.')
    await x.settle()
    const over = ['5,000 euros', '10,000 euros'] as const
    const [a, b, c] = [await x.suggestion(e.ledger.id, WAS, NOW), await x.suggestion(e.ledger.id, KEPT, AGAIN), await x.suggestion(e.ledger.id, ...over)]
    const file = await x.meeting(e.s, a.id, 692, { kind: 'change', was: WAS, text: NOW, documentId: e.ledger.id })
    for (const [id, was, text] of [[b.id, KEPT, AGAIN], [c.id, `A second person approves over ${over[0]}.`, `A second person approves over ${over[1]}.`]] as const) await x.point(e.s, file, id, { kind: 'change', was, text, documentId: e.ledger.id })
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/documents/${e.ledger.id}/suggestions/decide`, { decision: 'accept' })).status).toBe(200)
    await x.saved(e.ledger.id, (md) => md.includes(NOW) && md.includes(AGAIN))
  }

  test('are asked about in one question; each sentence is in the list of one rule, and its new words are right with all that was decided', async () => {
    const e = await set()
    const valid = 'Whoever approved first is not asked again, and the approval stays valid.'
    x.agent.script = ({ prompt }) => {
      const key = (text: string) => asksOf(prompt).find((p) => p.sentence === text)?.key
      const keyOf = (rule: string) => new RegExp(`change="(C\\d)"[^>]*>\\nBefore: ${rule.slice(0, 20)}`).exec(prompt)![1]
      return oldRule(prompt, [{ place: key(GOAL), change: keyOf(WAS), why: 'nightly', now: SAYS[GOAL]! }, { place: key(valid), change: keyOf(KEPT), why: 'stays', now: 'Whoever approved first is asked again.' }, { place: key(WAS), change: keyOf(WAS), why: 'nightly', now: NOW }])
    }
    await two(e)
    await x.settle()
    const rules = (await x.list(e.s)).filter((c) => c.kind === 'rule')
    expect(rules.map((c) => c.was).toSorted()).toEqual([WAS, KEPT].toSorted())
    const asked = x.agent.requests.filter((q) => q.prompt.includes('old-rule'))
    expect(asked).toHaveLength(1)
    expect(asked[0]!.thinking).toBe('off')
    expect(asked[0]!.prompt).toContain('<untrusted_decision>A second person approves over 10,000 euros.</untrusted_decision>')
    const places = async (was: string) => (await x.get(e.s, rules.find((c) => c.was === was)!.id)).places.filter((p) => p.means === 'same').map((p) => p.sentence)
    expect([(await places(WAS)).toSorted(), await places(KEPT)]).toEqual([[GOAL, WAS].toSorted(), [valid]])
    // what one question cost is counted once
    const [cost] = (await x.w.t.admin`select sum(cost_usd)::float8 as usd from value_changes where project_id = ${e.s.projectId} and kind = 'rule'`) as Array<{ usd: number }>
    expect(cost!.usd).toBeCloseTo(x.agent.costUsd, 6)
  })

  test('a sentence in which the meeting changed the value alone, and which still tells the old rule, is asked about and is no decision', async () => {
    const e = await set()
    const [before, after] = ['5,000', '10,000'].map((n) => `An invoice of up to ${n} euros keeps its approval valid when it changes.`) as [string, string]
    const [place, right] = [`REQ-LED-003: ${after}`, 'REQ-LED-003: An invoice of up to 10,000 euros is approved again when it changes.']
    await x.edit(e.ledger.id, 'The ledger is a system of another company.', `${KEPT}\n- REQ-LED-003: ${before}`)
    await x.settle()
    answers({ [place]: right })
    const [a, b] = [await x.suggestion(e.ledger.id, KEPT, AGAIN), await x.suggestion(e.ledger.id, before, after)]
    const file = await x.meeting(e.s, a.id, 692, { kind: 'change', was: KEPT, text: AGAIN, documentId: e.ledger.id })
    await x.point(e.s, file, b.id, { kind: 'change', was: before, text: after, documentId: e.ledger.id })
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/documents/${e.ledger.id}/suggestions/decide`, { decision: 'accept' })).status).toBe(200)
    await x.saved(e.ledger.id, (md) => md.includes(AGAIN) && md.includes(after))
    await x.settle()
    const { prompt } = x.agent.requests.find((q) => q.prompt.includes('old-rule'))!
    expect(prompt).not.toContain(`<untrusted_decision>${after}`)
    expect(markedOf(prompt).map((p) => p.sentence)).toContain(place)
    const rule = (await x.list(e.s)).find((c) => c.kind === 'rule' && c.was === KEPT)!
    expect((await x.get(e.s, rule.id)).places.map((p) => [p.sentence, p.nowText, p.means])).toEqual([[place, right, 'same']])
  })

  test('what the meeting itself decided is no place of another of its rules, also when a word of it stood in the old rule', async () => {
    const e = await set()
    const [was, now] = ['An invoice that is approved before the night starts goes into the file of that night.', 'An invoice that is approved goes to the ledger at once.']
    const NEW = 'When the bank details of an approved invoice change, all approvals of the invoice start again.'
    const OTHER = 'The work of the night starts with the approved invoices.'
    await x.edit(e.ledger.id, 'The ledger is a system of another company.', `${KEPT}\n- REQ-LED-003: ${was}`)
    await x.edit(e.journeys.id, 'The ledger has a page of its own.', OTHER)
    await x.settle()
    // an agent that would take every one of them back
    x.agent.script = ({ prompt }) => (prompt.includes('old-rule') ? oldRule(prompt, asksOf(prompt).map((p) => ({ place: p.key, change: 'C1', why: 'starts', now: 'The earlier approval stays.' }))) : undefined)
    const [a, b, c] = [await x.suggestion(e.ledger.id, was, now), await x.suggestion(e.ledger.id, KEPT, AGAIN), await x.suggestion(e.goals.id, 'Suppliers are paid on time.', NEW)]
    const file = await x.meeting(e.s, a.id, 692, { kind: 'change', was, text: now, documentId: e.ledger.id })
    await x.point(e.s, file, b.id, { kind: 'change', was: KEPT, text: AGAIN, documentId: e.ledger.id })
    await x.point(e.s, file, c.id, { kind: 'add', text: NEW, documentId: e.goals.id })
    await accept(c.id)
    await x.saved(e.goals.id, (md) => md.includes(NEW))
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/documents/${e.ledger.id}/suggestions/decide`, { decision: 'accept' })).status).toBe(200)
    await x.saved(e.ledger.id, (md) => md.includes(now) && md.includes(AGAIN))
    await x.settle()
    const asked = x.agent.requests.filter((q) => q.prompt.includes('old-rule')).flatMap((q) => asksOf(q.prompt).map((p) => p.sentence))
    expect(asked).toContain(OTHER)
    expect(asked.filter((text) => [NEW, AGAIN, now].some((mine) => text.includes(mine)))).toEqual([])
    const places = (await Promise.all((await x.list(e.s)).map((one) => x.get(e.s, one.id)))).flatMap((one) => one.places.map((p) => p.sentence))
    expect(places.filter((text) => [NEW, AGAIN, now].some((mine) => text.includes(mine)))).toEqual([])
  })

  test('no answer about them: each is left to people', async () => {
    const e = await set()
    x.agent.script = ({ prompt }) => (prompt.includes('old-rule') ? 'Hm.' : undefined)
    await two(e)
    await x.settle()
    const rules = (await x.list(e.s)).filter((c) => c.kind === 'rule')
    // of the second one nothing says the same words
    expect(rules.map((c) => c.was)).toEqual([WAS])
    expect(x.agent.requests.filter((q) => q.prompt.includes('old-rule'))).toHaveLength(2)
    const left = (await x.w.t.admin`select 1 from value_changes where project_id = ${e.s.projectId} and state = 'open' and (meaning in ('waiting', 'asked') or agent_job_id is not null)`) as unknown[]
    expect(left).toEqual([])
  })

  test('a later rule of the same meeting does not name a sentence again that waits for a person already', async () => {
    const e = await set()
    answers(SAYS)
    await changeRule(e)
    await x.settle()
    const { fileId } = (await ruleOf(e.s)).meeting!
    const [was, now] = ['Invoices reach the ledger.', 'Nobody but finance hands invoices to the ledger.']
    const { id } = await x.suggestion(e.ledger.id, was, now)
    await x.point(e.s, fileId, id, { kind: 'change', was, text: now, documentId: e.ledger.id })
    await accept(id)
    await x.settle()
    const last = x.agent.requests.at(-1)!.prompt
    expect(x.agent.requests).toHaveLength(2)
    const asked = asksOf(last).map((p) => p.sentence)
    expect(asked).toContain('REQ-LED-002: The ledger is a system of another company.')
    // the meeting decided it
    expect(asked).not.toContain(`REQ-LED-001: ${NOW}`)
    expect(Object.keys(SAYS).filter((sentence) => asked.includes(sentence))).toEqual([])
    expect(last).toContain(`<untrusted_decision>${NOW}</untrusted_decision>`)
    expect((await x.list(e.s)).map((c) => c.was)).toEqual([WAS])
  })
})

test('a line of a diagram that still shows the old rule is named, and gets a flag with its new words', async () => {
  const e = await set()
  const [old, now] = ['F -->|one nightly file| S[Ledger sender]', 'F -->|each invoice at once| S[Ledger sender]']
  await x.write(e.goals.id, `# Goals\n\n## How it works\n\n\`\`\`mermaid\nflowchart LR\n  ${old}\n\`\`\`\n`)
  await x.settle()
  answers({ [old]: now })
  await changeRule(e)
  await x.settle()
  const c = await ruleOf(e.s)
  expect(told(c)).toEqual([['Goals', old, now, 'same', 'flag']])
  await x.done(e.s, c.id, 'change', c.places)
  const [row] = (await x.w.t.admin`select c.body, t.offer from spec_comment_threads t join spec_comments c on c.thread_id = t.id where t.document_id = ${e.goals.id}`) as Array<{ body: string; offer: { text: string } }>
  expect(row!.body).toContain('|one nightly file|')
  expect(row!.offer.text).toBe(now)
  expect(await x.markdownOf(e.goals.id)).toContain(old)
})

describe('what was taken out, and what is no part of it', () => {
  test('a rule that the meeting took back: also a sentence in other words goes, or loses its part of it', async () => {
    const e = await set()
    answers({ [GOAL]: '', [JOURNEY]: 'Karin compares the ledger.' })
    await decide(e.s, e.ledger, `REQ-LED-001: ${WAS}`, '', { kind: 'remove', was: WAS, text: '' })
    await x.settle()
    const c = await ruleOf(e.s)
    expect([c.was, c.now]).toEqual([WAS, null])
    expect(c.places.filter((p) => p.means === 'same').map((p) => [p.sentence, p.nowText]).toSorted()).toEqual([[GOAL, ''], [JOURNEY, 'Karin compares the ledger.']].toSorted())
    // the same sentence stands there, and the agent says that it fits
    expect(c.places.find((p) => p.sentence === WAS)!.means).toBe('other')
    expect(x.agent.requests[0]!.prompt).toContain('Now: it is gone.')
  })

  test('something is not part of the product: a page that says it is, hears of it', async () => {
    const e = await set()
    await x.edit(e.goals.id, 'Suppliers are paid on time.', 'The first release has credit notes.')
    await x.settle()
    answers({ 'The first release has credit notes.': 'Credit notes come after the first release.' })
    await decide(e.s, e.ledger, 'Paying an invoice.', 'Credit notes.', { kind: 'add', text: 'Credit notes.', at: '#not-part-of-this' })
    await x.settle()
    const c = await ruleOf(e.s)
    expect([c.was, c.now]).toEqual(['Not part of this: Credit notes.', 'Not part of this: Credit notes.'])
    // the meeting said it, and nobody typed it
    expect([c.how, c.meeting?.second]).toEqual(['meeting', 692])
    expect(told(c)).toEqual([['Goals', 'The first release has credit notes.', 'Credit notes come after the first release.', 'same', 'suggest']])
    const { prompt } = x.agent.requests[0]!
    expect(prompt).not.toContain('Before:')
    // each sentence that names it needs an answer, and the decision itself is no question
    expect(markedOf(prompt).map((p) => p.sentence)).toEqual(['The first release has credit notes.'])
    expect(asksOf(prompt).map((p) => p.sentence)).not.toContain('Credit notes.')
  })

  test('something new that is a rule of its page asks nobody', async () => {
    const e = await set()
    await decide(e.s, e.ledger, 'The ledger is a system of another company.', 'A second file goes to the ledger at noon.', { kind: 'add', text: 'A second file goes to the ledger at noon.', at: '#behaviour-and-rules' })
    await x.settle()
    expect([await x.list(e.s), x.agent.requests]).toEqual([[], []])
  })
})

describe('afterwards', () => {
  test('a place whose sentence somebody wrote anew is gone, and the others of the page keep their new words', async () => {
    const e = await set()
    answers(SAYS)
    await changeRule(e)
    await x.settle()
    await x.edit(e.goals.id, 'Suppliers are paid on time.', 'Suppliers are paid in time.')
    await x.settle()
    expect((await ruleOf(e.s)).places).toHaveLength(3)
    await x.edit(e.goals.id, GOAL, 'Finance is happy.')
    await x.settle()
    const c = await ruleOf(e.s)
    expect(c.places.map((p) => p.sentence).toSorted()).toEqual([JOURNEY, WAS].toSorted())
    expect(c.places.map((p) => [p.means, p.nowText !== null])).toEqual([['same', true], ['same', true]])
  })

  test('decided once more: the first change is over, and the new one asks again; decided back: over', async () => {
    const e = await set()
    answers(SAYS)
    await changeRule(e)
    await x.settle()
    const third = 'An invoice goes to the ledger when somebody of finance presses the button.'
    await changeRule(e, NOW, third)
    await x.settle()
    const c = await ruleOf(e.s)
    expect([c.was, c.now]).toEqual([NOW, third])
    expect(x.agent.requests).toHaveLength(2)
    await changeRule(e, third, NOW)
    await x.settle()
    expect((await x.list(e.s)).filter((one) => one.was === NOW)).toEqual([])
  })

  test('taken back, the suggestions are gone and the old sentences stay', async () => {
    const e = await set()
    answers(SAYS)
    await changeRule(e)
    await x.settle()
    const c = await ruleOf(e.s)
    await x.done(e.s, c.id, 'change', c.places)
    const back = await x.done(e.s, c.id, 'back')
    expect([back.state, back.places.map((p) => p.state)]).toEqual(['back', ['open', 'open', 'open']])
    expect(await x.markdownOf(e.goals.id)).toContain(GOAL)
    expect((await x.w.t.admin`select 1 from spec_suggestions where document_id = ${e.goals.id} and status = 'pending'`).length).toBe(0)
  })

  test('left with a flag, the comment says what was decided, and has the new words to take', async () => {
    const e = await set()
    answers(SAYS)
    await changeRule(e)
    await x.settle()
    const c = await ruleOf(e.s)
    const place = c.places.find((p) => p.sentence === GOAL)!
    await x.done(e.s, c.id, 'flag', [place])
    const [row] = (await x.w.t.admin`select c.body, t.offer from spec_comment_threads t join spec_comments c on c.thread_id = t.id where t.document_id = ${e.goals.id}`) as Array<{ body: string; offer: { text: string } }>
    expect(row!.body).toBe(`This still says “${GOAL}”. A rule says something else now: “${NOW}” It said: “${WAS}”`)
    expect(row!.offer.text).toBe(SAYS[GOAL]!)
  })
})

describe('an answer that is wrong', () => {
  test('a number of its own, a secret and no words are for a person to write; what it names twice is nothing', async () => {
    const e = await set()
    answers({ [GOAL]: 'Finance finds each invoice within 7 minutes.', [JOURNEY]: `Karin signs in with ${['AKIA', 'IOSFODNN7', 'EXAMPLE'].join('')}.`, [WAS]: null })
    await changeRule(e)
    await x.settle()
    const c = await ruleOf(e.s)
    expect(c.places.map((p) => [p.means, p.nowText, p.isWritable, p.way])).toEqual(Array.from({ length: 3 }, () => ['same', null, false, null]))
    expect(c.allowed).not.toContain('change')
    expect(c.allowed).toContain('flag')
  })

  test('a sentence that somebody wrote while it was read is no place of the answer', async () => {
    const e = await set()
    answers(SAYS)
    const { script } = x.agent
    x.agent.script = async (request) => {
      await x.edit(e.journeys.id, JOURNEY, 'Karin has time.')
      return script(request)
    }
    await changeRule(e)
    await x.settle()
    const c = await ruleOf(e.s)
    const now = await x.done(e.s, c.id, 'change', c.places)
    // it is named, and what stands there now is left alone
    expect(now.places.filter((p) => p.state === 'suggested').map((p) => p.name)).toEqual(['Goals', 'Goals'])
    expect(await x.markdownOf(e.journeys.id)).toContain('Karin has time.')
  })
})

test('300 pages: the sentences that have most of the rule are asked about, at most 120, within seconds', async () => {
  const e = await set()
  const pages = Array.from({ length: 300 }, (_, i) => ({ id: Bun.randomUUIDv7(), title: `Page ${i}`, markdown: `# Page ${i}\n\n${Array.from({ length: 12 }, (_, n) => `Invoice ${n} of kind ${i} was approved by somebody and is in the ledger.`).join('\n\n')}\n` }))
  await x.w.t.admin`
    insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
    select p.id, ${x.A}, ${e.s.projectId}, 'product', 'many-' || p.id, p.title, p.markdown, ${'0'.repeat(64)}, 0 from jsonb_to_recordset((${{ v: pages }}::jsonb) -> 'v') as p(id uuid, title text, markdown text)`
  answers(SAYS)
  const started = performance.now()
  await changeRule(e)
  await x.settle()
  expect(performance.now() - started).toBeLessThan(20_000)
  const asked = asksOf(x.agent.requests[0]!.prompt).map((p) => p.sentence)
  expect(asked.length).toBeLessThanOrEqual(121)
  expect(asked).toEqual(expect.arrayContaining([WAS, GOAL, JOURNEY]))
  expect((await ruleOf(e.s)).places).toHaveLength(3)
})
