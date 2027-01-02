/** Both forms of a workflow, and the side page, as HTML: the same steps, words and marks. */
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { stringify } from 'yaml'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { STEP_KINDS, type PackageNote } from '@nexgile/agent-spec/schema'
import { arrange, findSteps, pictureOf, type Fields, type Finding, type Picture } from '@nexgile/agent-picture'
import { shapeOf } from '@nexgile/agent-picture/page'
import { madeUpWorkflow } from '@nexgile/agent-picture/testing'
import type { MySetupHandover } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { HandedOrg } from '../../../shell/OrgRoute'
import { approvalWords } from '../../words'
import { factsInWords, kindAbout, kindWord, mostOfPlan, rowsOf, searchText, startWords, titlesOf, type Context } from '../facts'
import { Findings } from '../Findings'
import { InCode } from '../in-code'
import { ListView } from '../ListView'
import { PictureView } from '../PictureView'
import { StepDetails } from '../StepDetails'
import { TalkInstead, talkingIn } from '../TalkInstead'

setupI18n()
const { t } = i18n
const FIXTURES = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1')

function fixture(name: string): PackageFiles {
  const root = join(FIXTURES, name)
  return new Map(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return [relative(root, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]
  }))
}
const file = (id: string, value: Fields): PackageFiles => new Map([[`workflows/${id}.yaml`, new TextEncoder().encode(stringify(value))]])

function look(files: PackageFiles, id: string, more: Finding[] = []) {
  const path = `workflows/${id}.yaml`
  const read = readPackage(files)
  const picture = pictureOf(path, lookAt(files, path)?.value, [...read.problems, ...more])
  const context: Context = { t, model: read.package.model, titles: titlesOf(picture) }
  return { files, path, picture, context, step: (name: string) => picture.steps.find((step) => step.id === name)! }
}
const refund = look(fixture('refund'), 'refund')
const everything = look(fixture('everything'), 'everything')
const orders = look(fixture('orders'), 'price-order')
const bulk = look(fixture('bulk-order'), 'take-order')
const deliveries = look(fixture('deliveries'), 'late-delivery')
const letters = look(fixture('letters'), 'letters-of-a-day')
const offer = look(fixture('parts-offer'), 'offer')
const newOffer = look(fixture('new-offer'), 'new-offer')
const salaries = look(fixture('salaries'), 'take-salaries')
const portal = look(fixture('supplier-portal'), 'prices')

// React says for each drawing on a server that a layout effect does nothing there, which is what these tests want
const { error } = console
let quiet: { mockRestore(): void }
beforeAll(() => {
  quiet = spyOn(console, 'error').mockImplementation((...said: unknown[]) => {
    if (!String(said[0]).includes('useLayoutEffect does nothing on the server')) error(...said)
  })
})
afterAll(() => quiet.mockRestore())

const nothing = () => {}
const html = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const details = (shown: typeof refund, id: string) => html(<StepDetails step={shown.step(id)} context={shown.context} files={shown.files} path={shown.path} onClose={nothing} />)
const drawPicture = ({ picture, context }: { picture: Picture; context: Context }, open: string | null = null, found: string[] = [], words: ReadonlyMap<string, string> = new Map(), came: ReadonlyMap<string, React.ReactNode> = new Map()) =>
  html(<PictureView picture={picture} context={context} words={words} came={came} arrangement={arrange(picture)} zoom={1} onZoom={nothing} active={null} open={open} found={new Set(found)} notes={null} onPlace={null} onActive={nothing} onOpen={nothing} />)
const drawList = ({ picture, context }: { picture: Picture; context: Context }, open: string | null = null, words: ReadonlyMap<string, string> = new Map(), came: ReadonlyMap<string, React.ReactNode> = new Map()) =>
  html(<ListView picture={picture} context={context} words={words} came={came} open={open} found={new Set()} onActive={nothing} onOpen={nothing} renderDetails={(step) => <i data-inside={step.id} />} />)
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map(([, value]) => value!)
const plain = (text: string) => text.replaceAll('\u00a0', ' ')

test('what a step came to in the newest try stands in place of what it does, on its card and in the list, and nothing else changes (FLW-6)', () => {
  const at = refund.step('decide')
  const what = factsInWords(refund.context, at).find(({ name }) => name === 'what')!.text
  const inPicture = (came?: ReadonlyMap<string, React.ReactNode>) => drawPicture(refund, null, [], new Map(), came)
  const inList = (came?: ReadonlyMap<string, React.ReactNode>) => drawList(refund, null, new Map(), came)
  for (const draw of [inPicture, inList]) {
    const without = draw()
    const shown = draw(new Map([[at.key, <b key="0">Order 0.93</b>]]))
    expect(shown).toContain('<b>Order 0.93</b>')
    expect(shown.replace('<b>Order 0.93</b>', renderToStaticMarkup(<>{what}</>))).toBe(without)
  }
})

test('a step with an agent that writes files says which ones (FIL-4)', () => {
  const at = 'agents/letter-reader.yaml'
  const files = fixture('refund')
  const said = (agent: string) => plain(details(look(new Map(files).set(at, new TextEncoder().encode(agent)), 'refund'), 'read-letter').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
  const text = new TextDecoder().decode(files.get(at))
  expect(said(text)).not.toContain('Writes files')
  expect(said(`${text}write_files: { kinds: [pdf], templates: [{ template: claim.docx, name: "Claim \${input.letter}" }] }\n`)).toMatch(/Writes files a PDF and claim\.docx, called “Claim .+”/)
})

test('a step with an agent says how many sentences of its answer need a source, and the step says it in place of the agent (SAF-5)', () => {
  const agent = 'agents/letter-reader.yaml'
  const flow = 'workflows/refund.yaml'
  const files = fixture('refund')
  const read = (path: string) => new TextDecoder().decode(files.get(path))
  const said = (ofAgent: string, ofStep = '') => {
    const text = read(flow).replace(/( *)(agent: letter-reader\n)/, (line, space: string) => line + (ofStep && `${space}sources: ${ofStep}\n`))
    const both = new Map(files).set(agent, new TextEncoder().encode(read(agent) + (ofAgent && `sources: ${ofAgent}\n`))).set(flow, new TextEncoder().encode(text))
    return plain(details(look(both, 'refund'), 'read-letter').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
  }
  expect(said('')).not.toContain('Sentences of its answer')
  expect(said('{ every_sentence: true }')).toContain('Sentences of its answer at least 80% of them need a source. With fewer, a person decides before the answer goes on')
  expect(said('{ every_sentence: true }', '{ every_sentence: true, least: "0.9", below: say_so }')).toContain('Sentences of its answer at least 90% of them need a source. With fewer, the answer goes on')
  expect(said('{ every_sentence: true, model: small }')).toContain('at least 80% of them need a source, which the model “small” finds. With fewer, a person decides')
  expect(said('{ every_sentence: false, what_was_done: true, below: say_so }')).toContain('Sentences of its answer what it says was done has to be true. When nothing shows it, the answer goes on and says which sentences nothing shows')
  expect(said('{ every_sentence: false, what_was_done: true, model: small }')).toContain('what it says was done has to be true, which the model “small” finds. When nothing shows it, a person decides')
  expect(said('{ every_sentence: true, what_was_done: true }')).toContain('at least 80% of them need a source. With fewer, a person decides before the answer goes on. What it says was done has to be true too')
  expect(said('{ every_sentence: false, every_question: true, below: say_so }')).toContain('everything that was asked has to be in the answer. When something is missing, the answer goes on and says what is missing')
  expect(said('{ every_sentence: false, every_question: true, model: small }')).toContain('everything that was asked has to be in the answer, which the model “small” looks for. When something is missing, a person decides before the answer goes on')
  expect(said('{ every_sentence: false, what_was_done: true, every_question: true, below: try_again }')).toContain('When nothing shows it, the agent hears it and answers once more. Everything that was asked has to be in the answer too')
  expect(said('{ every_sentence: true, what_was_done: true, every_question: true }')).toContain('What it says was done has to be true too. Everything that was asked has to be in the answer too')
  expect(said('{ every_sentence: true }', '{ every_sentence: false }')).toContain('Sentences of its answer no, this is switched off')
})

describe('notes in the list of steps (FLW-8)', () => {
  const note = (id: string, at: object) => ({ id, text: `About ${id}`, at: { workflow: 'refund', ...at }, by: 'Mia', on: '2026-12-28' }) as PackageNote
  const draw = (notes: PackageNote[] | undefined) =>
    html(<ListView picture={refund.picture} context={refund.context} words={new Map()} came={new Map()} open={null} found={new Set()} onActive={nothing} onOpen={nothing} renderDetails={() => null} notes={notes} onNote={nothing} />)
  test('stand below their step, and the ones at a free place and without their step at the end', () => {
    const shown = draw([note('free', { x: 1, y: 2 }), note('gone', { step: 'was-here' }), note('invoice', { step: 'invoice' }), note('letter', { step: 'read-letter' })])
    expect(all(shown, /data-(?:step|note-row|free-notes)="([^"]+)"/g).filter((one) => ['read-letter', 'letter', 'invoice', 'decide', '2', 'free', 'gone'].includes(one))).toEqual(['read-letter', 'letter', 'invoice', 'invoice', 'decide', '2', 'free', 'gone'])
    expect(plain(shown)).toContain('The step “was-here” is gone')
  })
  test('without one the list is what it was', () => expect(draw([])).toBe(draw(undefined)))
})

describe('the picture and the list', () => {
  test('have the same steps in the same order, with the same facts', () => {
    for (const shown of [refund, everything, orders, bulk, deliveries, letters]) {
      const [picture, list] = [drawPicture(shown), drawList(shown)]
      const ids = shown.picture.steps.map(({ id }) => id)
      expect(all(picture, /data-step="([^"]*)"/g)).toEqual(ids)
      expect(all(list, /data-step="([^"]*)"/g)).toEqual(ids)
      const facts = (text: string) => all(text, /data-fact="[^"]*">(?:<svg.*?<\/svg>)?([^<]*)</g)
      expect(facts(list)).toEqual(facts(picture))
      expect(facts(list).length).toBeGreaterThanOrEqual(ids.length)
    }
  })
  test('of the refund example say who approves, up to which amount, and where a person decides', () => {
    for (const draw of [drawPicture, drawList]) {
      const text = plain(draw(refund))
      expect(text).toContain('At most EUR 5,000.00 a day for each agent.')
      expect(text).toContain('finance-lead has to say yes when “amount” is more than 500.')
      expect(text).toContain('A person decides')
      expect(text).toContain('Asks finance-lead. After 48 hours without an answer finance-head is asked too.')
      expect(text).toContain('When “allowed” of “Is the refund allowed?” is yes')
      expect(text).toContain('If this step fails')
    }
  })
  test('one step of the picture can be reached with Tab, and each first step of a branch says where it stands', () => {
    const text = drawPicture(refund)
    expect(all(text, /tabindex="(-?\d)" aria-expanded/g)).toEqual(['0', '-1', '-1', '-1', '-1', '-1', '-1', '-1'])
    expect(all(text, /class="sr-only">(In: [^<]*)</g)).toEqual([
      'In: Allowed or not, The refund is allowed, When “allowed” of “Is the refund allowed?” is yes',
      'In: Book the refund, If this step fails, Then the run stops.',
      'In: Allowed or not, Otherwise',
    ])
  })
  test('the open step is marked in both, and the list has its details right below it', () => {
    const { key } = refund.step('book')
    expect(all(drawPicture(refund, key), /aria-expanded="true"[^>]*data-step="([^"]*)"/g)).toEqual(['book'])
    const list = drawList(refund, key)
    expect(all(list, /data-inside="([^"]*)"/g)).toEqual(['book'])
    expect(list).toMatch(/data-step="book".*?<\/button><i data-inside="book">/)
    expect(all(drawPicture(refund, null, [key]), /data-step="([^"]*)"[^>]*data-found="true"/g)).toEqual(['book'])
  })
  test('the ring of a card goes around both sheets of a kind that has two, so none of it is hidden', () => {
    const cards = drawPicture(everything).split('<button').filter((card) => card.includes('data-step='))
    const seen = new Set<string>()
    for (const card of cards) {
      const kind = all(card, /data-step-kind="([^"]+)"/g)[0]!
      const [ring, ...sheets] = all(card, /<path d="([^"]+)"/g)
      const { outline, behind } = shapeOf(kind as (typeof STEP_KINDS)[number], ...all(card, /viewBox="0 0 ([\d.]+ [\d.]+)"/g)[0]!.split(' ').map(Number) as [number, number])
      expect(ring, kind).toBe(outline + (behind ?? ''))
      expect(sheets.slice(0, behind ? 2 : 1), kind).toEqual(behind ? [behind, outline] : [outline])
      if (behind) seen.add(kind)
    }
    expect([...seen].sort()).toEqual(['each', 'improve', 'workflow'])
  })
  test('a word from another view stands on its step in both, and nothing else changes', () => {
    const { picture } = refund
    const book = picture.steps.find(({ id }) => id === 'book')!
    const words = new Map([[book.key, 'Changed <b>']])
    for (const [draw, plain] of [[drawPicture(refund, null, [], words), drawPicture(refund)], [drawList(refund, null, words), drawList(refund)]] as const) {
      expect(all(draw, /data-mark="">([^<]*)</g)).toEqual(['Changed &lt;b&gt;'])
      expect(draw.indexOf('data-mark')).toBeGreaterThan(draw.indexOf('data-step="book"'))
      expect(draw.length - plain.length).toBeLessThan(400)
      expect(plain).not.toContain('data-mark')
    }
  })
  test('an empty branch and an empty workflow say so', () => {
    expect(drawList(everything)).toContain('Nothing is done here.')
    const empty = look(file('w', { id: 'w', title: 'Nothing yet' }), 'w')
    expect(drawList(empty)).toContain('Nothing is done here.')
    expect(all(drawPicture(empty), /data-step="([^"]*)"/g)).toEqual([])
    expect(drawPicture(empty)).toContain('Another workflow starts it')
  })
  test('text from a file is text, whatever it holds', () => {
    const nasty = look(file('w', { id: 'w', title: '<img src=x>', steps: [{ id: 'a', title: '<script>alert(1)</script>', kind: '<b>', when: '"<i>" == \'x\'' }] }), 'w')
    for (const draw of [drawPicture, drawList]) expect(draw(nasty)).not.toMatch(/<(img|script|b|i)\b[^>]*(src|>alert)/)
  })
})

describe('what the check found', () => {
  const found = (code: string, message: string, severity: 'error' | 'warning' = 'error'): Finding => ({ code, severity, message, fix: 'Never write "state: approved" by hand.', file: 'ontology/reads/get-order.yaml', path: [], line: 19 }) as unknown as Finding
  const waits = found('READ_NOT_APPROVED', 'The read "get-order" is a draft that nobody has approved.')
  const shown = (findings: Finding[]) => plain(html(<InCode hrefOf={(file) => `/code/${file}`} rules="/rules"><Findings findings={findings} /></InCode>))
  test('what waits for the approval of its owner is no mistake, and leads to the step Rules (#2211)', () => {
    const text = shown([waits])
    expect(text).toContain('data-package-waiting="1"')
    expect(text).toContain('One entry that is in use waits for the approval of its owner. Until then there is no release.')
    expect(text).toContain('href="/rules"')
    expect(text).toContain('The read &quot;get-order&quot; is a draft that nobody has approved.')
    expect(text).not.toContain('by hand')
    expect(text).not.toContain('data-package-findings')
  })
  test('beside a mistake and a warning each has its own number', () => {
    const text = shown([waits, found('WRITE_NOT_APPROVED', 'The action "refund" is a draft that nobody has approved.'), found('FIELD_MISSING', 'The field "check" is missing.'), found('ODD', 'Look at it.', 'warning')])
    expect(all(text, /data-package-(\w+)="\d+"/g)).toEqual(['findings', 'waiting', 'warnings'])
    expect(all(text, /data-package-\w+="(\d+)"/g)).toEqual(['1', '2', '1'])
    expect(text).toContain('2 entries that are in use wait for the approval of their owners.')
  })
})

describe('a project in which people talk (#2087)', () => {
  const talking = talkingIn(readPackage(fixture('helpdesk')).package.model)
  const ORG = { id: '1', orgId: '2', slug: 'acme-dev', orgName: 'Acme', step: 'sso', askedBy: null, expiresAt: '2027-01-01T00:00:00.000Z' } as unknown as MySetupHandover
  const shown = (tryPath: string | null) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><HandedOrg handover={ORG}><TalkInstead projectId="1" agents={talking} tryPath={tryPath}><button>Open it</button></TalkInstead></HandedOrg></I18nextProvider>)

  test('names who answers, and leads to a talk only where one can be tried', () => {
    expect(talking.map(({ id }) => id)).toEqual(['refunds'])
    expect(shown('/o/acme-dev/studio/projects/1/try?chat=new')).toContain('href="/o/acme-dev/studio/projects/1/try?chat=new"')
    const without = shown(null)
    expect(without).toContain('People talk with: ')
    expect(without).toContain('Open it')
    expect(without).not.toContain('<a ')
    expect(without).not.toContain(t('studio.canvas.talk.try'))
  })
})

describe('the words about a step', () => {
  test('each kind has a word, a sentence, an icon and an outline of its own', () => {
    const steps = STEP_KINDS.map((kind) => [...everything.picture.steps, ...orders.picture.steps, ...letters.picture.steps, ...salaries.picture.steps].find((step) => step.known === kind)!)
    expect(steps.every(Boolean)).toBe(true)
    for (const words of [steps.map((step) => kindWord(t, step)), steps.map((step) => kindAbout(t, step)), STEP_KINDS.map((kind) => JSON.stringify(shapeOf(kind, 272, 90)))]) {
      expect(new Set(words).size).toBe(STEP_KINDS.length)
      for (const word of words) expect(word).not.toContain('studio.')
    }
  })
  test('a step with a score says between what it decides, what counts, how good is good enough, and what it may cost', () => {
    const said = (id: string) => ({ what: factsInWords(everything.context, everything.step(id))[0]!.text, rows: Object.fromEntries(rowsOf(everything.context, everything.step(id)).map(({ label, text }) => [label, text])) })
    const [sort, best, better] = [said('sort'), said('best'), said('better')]
    expect(sort.what).toBe('Near or Far, each with a score')
    expect(sort.rows).toMatchObject({
      'What it looks at': '“orderId” from the start', 'The classes': ['Near (near): The first one. For example: "One"', 'Far (far): The second one.'], Model: 'small', 'How often it is asked': '3 times', 'Its scores are set right': 'with 200 marked cases: 60% of the model count as 50% and 95% of the model count as 90%', 'What it may cost': expect.stringMatching(/^EUR\s0\.05 and 10,000 tokens$/),
    })
    expect(best.what).toEndWith(', in this order: The shortest one first.')
    expect(best.rows).toMatchObject({ 'Entries at most': '9', 'Groups at the same time': '2', 'What it may cost': expect.stringMatching(/^EUR\s0\.05 and 10,000 tokens$/) })
    expect(better.what).toBe('Helper, 2 answers at once, good from 4.5, at most 6')
    expect(better.rows).toMatchObject({ 'Who scores the answers': 'the rule may-close (the number in who) with country: “text” of the result', 'It stops without a better answer after': '2 rounds', 'Its task': expect.any(String), 'What it may cost': expect.stringMatching(/^EUR\s1\.00 and 200,000 tokens$/) })
    // no field stands there with its name in the file
    for (const { rows } of [sort, best, better]) expect(Object.keys(rows).filter((label) => /^[a-z_]+$/.test(label))).toEqual([])
  })
  test('which part of the time counts for an answer stands beside the time, at each place that asks somebody', () => {
    const plan = offer.step('work-out')
    const fields = plan.value as { approval: object }
    const asked = (clock: string | undefined) => {
      const step = { ...plan, value: { ...fields, approval: { ...fields.approval, ...(clock && { clock }) } } } as typeof plan
      return rowsOf(offer.context, step).find(({ label }) => label === 'Who looks at the plan first')!.text
    }
    expect(asked(undefined)).toEqual(['Asks sales-lead. After 4 hours without an answer sales-head is asked too.'])
    expect(asked('working_hours')).toEqual(['Asks sales-lead. After 4 hours (only working hours count) without an answer sales-head is asked too.'])
    const ask = { ...plan, known: 'ask', value: { id: 'a', title: 'A', kind: 'ask', to: 'role:sales-lead', deadline: '2d', clock: 'working_days', question: 'Why?' } } as unknown as typeof plan
    expect(factsInWords(offer.context, ask)[0]!.text).toBe('Asks sales-lead. Time to answer: 2 days (only working days count).')
    expect(rowsOf(offer.context, ask).some(({ label }) => label === 'clock')).toBe(false)
    const approval = { when: 'always', by: 'role:finance-lead', stand_in: 'role:finance-head', deadline: '1d', clock: 'working_days' } as never
    expect(approvalWords(i18n.t, approval)).toContain('After 1 day (only working days count) without a decision finance-head is asked too.')
  })
  test('a step that plans its own work says how many work at once and at most, what one of them may use, and who looks at the plan first', () => {
    const plan = offer.step('work-out')
    expect(factsInWords(offer.context, plan).map(({ name, text }) => [name, text])).toEqual([
      ['what', expect.stringMatching(/^Offer writer plans, 8 workers at once, at most 40 in all, at most EUR\s2\.00\. Work out one offer with a line for each part/)],
    ])
    const rows = Object.fromEntries(rowsOf(offer.context, plan).map(({ label, text }) => [label, text]))
    expect(rows).toMatchObject({
      'What has to come out': 'Work out one offer with a line for each part of the request. Give a worker about five parts at once.',
      'What it may use': ['read:get-part', 'read:get-stock'],
      Plans: 'At most 3 plans, with the first one. After each, it looks at the results.',
      'Limits of one worker': ['Model small', 'At most 8 calls of the model', '3 minutes', expect.stringMatching(/^EUR\s0\.10$/)],
      'Who looks at the plan first': ['Asks sales-lead. After 4 hours without an answer sales-head is asked too.'],
      'What it may cost': expect.stringMatching(/^EUR\s2\.00$/), 'Longest time for all of it': '30 minutes',
    })
    expect(Object.keys(rows).filter((label) => /^[a-z_]+$/.test(label))).toEqual([])
    // what somebody has not finished says so, and nothing of it is a mistake of the page
    const half = { ...plan, value: { kind: 'plan', id: 'x', tools: [], approval: {}, worker: 7, budget: 'much', rounds: 1, max: 'many' } }
    const empty = Object.fromEntries(rowsOf(offer.context, half).map(({ label, text }) => [label, text]))
    expect(empty).toMatchObject({ Plans: 'It makes one plan and does not change it.', 'Who looks at the plan first': ['Asks …. Time to answer: ….'] })
    expect(rowsOf(offer.context, { ...plan, value: { ...plan.value, approval: undefined } }).find(({ label }) => label === 'Who looks at the plan first')!.text).toBe('Nobody. The workers begin at once.')
    expect(mostOfPlan(t, half)).toEqual({ workers: null, money: null })
  })
  test('a step on a computer says how long and for how much on how many sites, where it may go, who signs in, and who says yes before anything is sent', () => {
    const fetch = portal.step('fetch')
    expect(factsInWords(portal.context, fetch).map(({ name, text }) => [name, text])).toEqual([['what', expect.stringMatching(/^Sealed · 1 site · 15 minutes · USD\s1\.00$/)]])
    const rows = Object.fromEntries(rowsOf(portal.context, fetch).map(({ label, text }) => [label, text]))
    expect(rows).toMatchObject({
      'What has to be done': expect.stringMatching(/^Fetch the price of every article/), 'Sites that it may open': ['portal.example.test'], 'Begins at': 'https://portal.example.test/prices', 'Goes out through': 'portal',
      'Who signs in': 'The area keeps the sign-in, and the agent never sees it', 'May press without asking': ['Search'], Files: 'What it loads and writes belongs to the case at the end', 'Small programs': expect.stringContaining('30'),
      'Who says yes before something is sent': ['Asks purchasing. After 4 hours without an answer purchasing-head is asked too.'], 'What it may cost': expect.stringMatching(/^USD\s1\.00$/), 'Longest time at work': '15 minutes',
    })
    expect(Object.keys(rows).filter((label) => /^[a-z_]+$/.test(label))).toEqual([])
    // without anybody who is asked, nothing is ever sent
    const alone = Object.fromEntries(rowsOf(portal.context, { ...fetch, value: { ...fetch.value, ask: undefined, files: undefined, browser: { connection: 'portal', sites: ['a.example.test', 'b.example.test'] } } }).map(({ label, text }) => [label, text]))
    expect(alone).toMatchObject({ 'Who says yes before something is sent': 'Nobody. So nothing is ever sent, bought, deleted or accepted.', 'Who signs in': 'Nobody. The agent sees what everybody sees.', Files: 'None are loaded or written' })
    // what somebody has not finished is no mistake of the page
    const half = { ...fetch, value: { kind: 'computer', id: 'x', browser: 7, ask: {}, files: 'yes', budget: 'much', commands: [] } }
    expect(factsInWords(portal.context, half)[0]!.text).toBe('Sealed · 0 sites · … · …')
    expect(Object.fromEntries(rowsOf(portal.context, half).map(({ label, text }) => [label, text]))).toMatchObject({ 'Who says yes before something is sent': ['Asks …. Time to answer: ….'] })
  })
  test('every field of every step is on the side page, and no key of a text', () => {
    for (const { picture, context } of [refund, everything, orders, bulk, deliveries, letters, offer, portal]) {
      for (const step of picture.steps) {
        const rows = rowsOf(context, step)
        const labels = rows.map(({ label }) => label)
        expect(new Set(labels).size, step.id).toBe(labels.length)
        for (const row of rows) expect(JSON.stringify(row), step.id).not.toMatch(/studio\.|undefined|\[object|NaN/)
      }
    }
    const labels = (id: string) => rowsOf(everything.context, everything.step(id)).map(({ label }) => label)
    // in no example a field stands there with its name in the files
    const raw = readdirSync(FIXTURES).flatMap((name) => {
      const files = fixture(name)
      return [...files.keys()].filter((path) => path.startsWith('workflows/')).flatMap((path) => {
        const { picture, context } = look(files, path.slice('workflows/'.length, -'.yaml'.length))
        return picture.steps.flatMap((step) => rowsOf(context, step).filter(({ label }) => /^[a-z_]+$/.test(label)).map(({ label }) => `${name}: ${step.id}: ${label}`))
      })
    })
    expect(raw).toEqual([])
    expect(labels('close')).toEqual(['What happens', 'The action', 'Can it be taken back?', 'Limit', 'Approval', 'Taken back by', 'When it is done', 'Begins after', 'What it gets', 'Attempts', 'Longest time of one attempt', 'If it fails'])
    expect(labels('ask')).toEqual(['What happens', 'The question', 'What the person fills in', 'Not asked, because it is about them', 'Without any answer it fails after', 'When it is done', 'Begins after', 'If it fails'])
  })
  test('a flow of another project: which one, which releases, what it wants and what comes back, in words (FLW-5)', () => {
    const step = newOffer.picture.steps.find(({ value }) => value.package === 'credit-check')!
    const rows = (others?: Context['others']) => Object.fromEntries(rowsOf({ ...newOffer.context, others }, step).map(({ label, text }) => [label, text]))
    const known = rows(() => ({ title: 'Credit check', version: '3.2.0', unit: null }))
    expect(known).toMatchObject({
      Project: 'Credit check', Release: ['3.2.0', 'Later releases that keep what this one promises are taken too (“^3.2”).'],
      'It wants': ['customerId: a text. At least 1 character. At most 40 characters.', expect.stringMatching(/^amount: /)],
      'What comes back': [expect.stringMatching(/^onAccount: yes or no\./), 'It may change something in a business system, by its own rules and approvals.'],
    })
    expect(Object.keys(known).filter((label) => /^[a-z_]+$/.test(label))).toEqual([])
    // Nobody can say what the other project is called: its name in the files. One release alone has no later ones
    expect(rows()).toMatchObject({ Project: 'credit-check', Release: '^3.2' })
    const half = (value: object) => Object.fromEntries(rowsOf(newOffer.context, { ...step, value: { ...step.value, ...value } }).map(({ label, text }) => [label, text]))
    expect(half({ expects: { input: 7 } })).toMatchObject({ 'What comes back': ['Only that it is done.'] })
    expect(Object.keys(half({ expects: undefined }))).not.toContain('What comes back')
  })
  test('a step with code: that it is sealed on its card, and its file, its shapes and its limits on its side page', () => {
    const late = deliveries.step('days-late')
    expect(factsInWords(deliveries.context, late).map(({ text }) => text)).toEqual(['Sealed: no network'])
    const rows = Object.fromEntries(rowsOf(deliveries.context, late).map(({ label, text }) => [label, text]))
    expect(rows).toMatchObject({
      Language: 'Python', 'Its file': 'scripts/days-late.py', 'Its limits': '2 seconds and 128 MB', 'If it fails': 'The run stops.',
      'The shape of what it gets': ['due: a day.', 'came: a day.', 'value: a number or an amount in EUR.'], 'What it gives': ['days: a whole number. At least 0.', 'claim: a number or an amount in EUR.'],
    })
    // the usual limits are said too, although nothing in the file says them
    const usual = { ...late, value: { ...late.value, limits: undefined } }
    expect(rowsOf(deliveries.context, usual).find(({ label }) => label === 'Its limits')!.text).toBe('10 seconds and 256 MB')
  })
  test('a step that takes the rows of a file: its sheets on the card, and every column on its side page', () => {
    expect(factsInWords(bulk.context, bulk.step('order'))[0]!.text).toBe('rows of “Order” · merge by “part” · sums')
    const { text } = rowsOf(bulk.context, bulk.step('order')).find(({ label }) => label === 'What it makes of it')!
    expect((text as string[]).slice(0, 2)).toEqual([
      'lines: the rows of “file” from the start, sheet “Order”, numbers written as in German: part is the column “Part number”, a text; pieces is the column “Pieces”, a whole number; needed is the column “Needed by”, a day, and may be empty; remark is the column “Remark”, a text, and may be empty',
      'prices: the rows of “file” from the start, sheet 2, headings in row 2, only rows in which number is “part” of each item of “lines” of “Take the rows of the order”: number is column A, a text; price is the column “Price, net”, a number',
    ])
    const half = (results: unknown) => ({ ...bulk.step('order'), value: { ...bulk.step('order').value, results } }) as never
    expect(factsInWords(bulk.context, half({ a: { rows_of: '' } }))[0]!.text).toBe('rows of a file')
    const only = half({ a: { rows_of: '${input.file}', columns: { part: {} }, where: { part: '${input.number}' } } })
    expect(rowsOf(bulk.context, only).find(({ label }) => label === 'What it makes of it')!.text).toEqual(['a: the rows of “file” from the start, first sheet, only rows in which part is “number” from the start: part is the column “part”, a text'])
    expect(factsInWords(bulk.context, half({ a: { rows_of: '${input.file}', where: 'x' } }))[0]!.text).toBe('rows of a file')
    // half-written, or with a word that nobody knows: it is said as it stands there
    expect(rowsOf(bulk.context, half({ a: { rows_of: '${input.file}', columns: { b: { type: 'colour' }, c: null } } })).find(({ label }) => label === 'What it makes of it')!.text).toEqual(['a: the rows of “file” from the start, first sheet: b is the column “b”, colour; c is the column “c”, a text'])
  })
  test('a step that reshapes data: in short on its card, and each result on its side page', () => {
    const [what] = factsInWords(orders.context, orders.step('together'))
    expect(what!.text).toBe('merge by “part” · group by plant and currency · dates in Berlin time · reads JSON · only some items')
    const { text } = rowsOf(orders.context, orders.step('together')).find(({ label }) => label === 'What it makes of it')!
    expect(text).toEqual([
      'all: “lines” of “Read the order” and the result of “Read the price book” as one list by “part” = “number”, with every item of the first',
      'marked: for each one of “all” of “Put lines and prices together” only has_price = not (“price” of the item is missing)',
      'without_price: the length of (the items of “marked” of “Put lines and prices together” where “has_price” is no)',
      'lines: the items of “all” of “Put lines and prices together” that have “price”, each one with total = “quantity” of the item × “price” of the item; delivery = “delivery” of the item written as “dd.MM.yyyy HH:mm”, in Berlin time',
      'plants: the sums of “quantity” and “total” in “lines” of “Put lines and prices together” for each “plant” and “currency”',
      'remarks: what the JSON text “remarks” of “Read the order” holds, in this shape: gift: yes or no. discount: a number or an amount, can be left out.',
    ])
  })
  test('an agent that asks others: its helpers stand on the side page, by their titles', () => {
    const credit = look(fixture('credit'), 'credit')
    const rows = rowsOf(credit.context, credit.step('assess'))
    expect(rows.find(({ label }) => label === 'Whom it asks')).toEqual({ label: 'Whom it asks', text: ['Looks at the payments', 'Looks at the orders', 'Looks at the letters', 'Keeps the file of the customer'] })
    expect(rowsOf(refund.context, refund.step('read-letter')).map(({ label }) => label)).not.toContain('Whom it asks')
  })
  test('a field that this version does not know stands there with its own name', () => {
    const newer = look(file('w', { id: 'w', steps: [{ id: 'a', title: 'A', kind: 'read', read: 'x', colour: 'blue', weights: { a: 1 } }] }), 'w')
    expect(rowsOf(newer.context, newer.step('a')).slice(-2)).toEqual([{ label: 'colour', text: 'blue' }, { label: 'weights', text: '{"a":1}' }])
  })
  test('a step that remembers says what it does with what is kept', () => {
    const said = (one: Record<string, unknown>) => {
      const seen = look(file('w', { id: 'w', kept: { 'last-letter': {}, seen: {} }, steps: [{ id: 'a', title: 'A', kind: 'remember', name: 'last-letter', ...one }] }), 'w')
      return { what: factsInWords(seen.context, seen.step('a'))[0]!.text, rows: rowsOf(seen.context, seen.step('a')).map(({ label }) => label) }
    }
    expect(said({ set: '${input.number}' }).what).toBe('Keeps as “last-letter”: “number” from the start')
    expect(said({ set: 7, only_if: '${kept.last-letter}' }).what).toBe('Keeps as “last-letter”: 7. Only when it is still what is kept as “last-letter”')
    expect(said({ set: 7, only_if: null }).what).toBe('Keeps as “last-letter”, when nothing is kept yet: 7')
    expect(said({ add: 1 }).what).toBe('Adds 1 to “last-letter”')
    expect(said({ put: '${item.print}', name: 'seen' }).what).toBe('Puts into “seen”, unless it is there: “print” of the item')
    expect(said({ look: true }).what).toBe('Looks up “last-letter” as it is now')
    expect(said({ look: '${item}', name: 'seen' }).what).toBe('Looks whether “seen” holds this: the item')
    expect(said({ forget: true }).what).toBe('Forgets “last-letter”')
    expect(said({ forget: 'paper-a', name: 'seen' }).what).toBe('Takes out of “seen”: paper-a')
    // the key has a line of its own, and nothing is there twice
    expect(said({ add: 1, key: '${input.customer}' }).rows).toEqual(['What happens', 'If it fails', 'Which one'])
  })
  test('a step that encrypts or signs says what it does and with which key, and who reads what it has opened (STP-1)', () => {
    const said = (id: string, seen = salaries) => ({ what: factsInWords(seen.context, seen.step(id))[0]!.text, rows: Object.fromEntries(rowsOf(seen.context, seen.step(id)).map(({ label, text }) => [label, text])) })
    expect([said('open').what, said('for-bank').what, said('sign').what]).toEqual(['decrypt · key “salary-pgp”', 'encrypt · key “bank-pgp”', 'Ed25519 · key “our-signature”'])
    expect(said('open').rows).toMatchObject({ 'What it works on': '“file” from the start', 'With what': 'OpenPGP', 'Has to be signed by the key': 'provider-pgp', 'What agents may read of it': 'nothing: they see that something was opened, and not what', 'Name of the file': 'Salaries “month” from the start.csv' })
    expect(said('lock').rows).toMatchObject({ 'Only these fields': ['iban'], 'What it belongs to': 'salaries “month” from the start' })
    expect(said('for-bank').rows).toMatchObject({ 'More keys': ['audit-pgp'], 'Signed with the key': 'salary-pgp' })
    const receipt = look(fixture('salaries'), 'take-receipt')
    expect(said('is-right', receipt).what).toBe('check a signature · key “bank-signature”')
    expect(said('open', receipt).rows).toMatchObject({ 'How the text is written': ['hex', 'the nonce (12 bytes) · the tag (16 bytes) · the encrypted text'], 'What agents may read of it': ['number', 'booked'] })
    // one that nobody has finished yet
    const files = new Map([...file('w', { id: 'w', steps: [{ id: 'a', title: 'A', kind: 'protect' }] })])
    expect(said('a', look(files, 'w')).what).toBe('… · key “…”')
    for (const { rows } of [said('open'), said('lock'), said('for-bank'), said('open', receipt)]) expect(Object.keys(rows).filter((label) => /^[a-z_]+$/.test(label))).toEqual([])
  })
  test('a step that keeps a document in a knowledge base says which one, under which key, and what else holds for it', () => {
    const said = (one: Record<string, unknown>) => {
      const connections = new TextEncoder().encode(stringify({ connections: { solved: { kind: 'knowledge', base: 'solutions', access: 'itself' } } }))
      const files = new Map([...file('w', { id: 'w', steps: [{ id: 'a', title: 'A', kind: 'keep-in-knowledge', connection: 'solved', ...one }] }), ['connections.yaml', connections] as const])
      const seen = look(files, 'w')
      return { what: factsInWords(seen.context, seen.step('a'))[0]!.text, rows: Object.fromEntries(rowsOf(seen.context, seen.step('a')).map(({ label, text }) => [label, text])) }
    }
    const one = said({ key: 'ticket-${input.number}', name: 'Ticket ${input.number}', text: '${input.solution}', fields: { product: 'Pump' }, hide: ['name', 'email'] })
    expect(one.what).toBe('solutions · key: ticket-“number” from the start')
    expect(one.rows).toMatchObject({
      'Title in the base': 'Ticket “number” from the start', 'Its text': '“solution” from the start', 'What is known about it': ['product: Pump'],
      'Who may find it': 'Everybody who may search in the base', 'Hidden before it is kept': ['Names of people', 'Email addresses'], Then: 'It waits until the document can be found',
    })
    expect(one.rows['Who allows it']).toContain('At the beginning it names none.')
    expect(said({ key: '${item.id}', items: '${input.topics}', file: '${item.file}', then: 'go_on', readers: ['role:legal'] })).toMatchObject({ what: 'solutions · each of “topics” from the start · key: “id” of the item', rows: { Then: 'It goes on at once', 'Who may find it': ['legal'] } })
    expect(said({ key: 'a', text: 'b', deadline: '2d' }).rows.Then).toBe('It waits until the document can be found, for at most 2 days')
    const looks = said({ key: 'a', look: true })
    expect(looks.what).toBe('Looks whether it is in solutions · key: a')
    expect(Object.keys(looks.rows)).toEqual(['What happens', 'If it fails'])
    expect(said({ key: 'a', take_out: true }).what).toBe('Takes it out of solutions · key: a')
    // a base that is not there yet has the name of its connection
    expect(said({ key: 'a', take_out: true, connection: 'more' }).what).toBe('Takes it out of more · key: a')
  })
  test('a half-written step has whole sentences', () => {
    const half = look(file('w', { id: 'w', steps: STEP_KINDS.map((kind) => ({ id: kind, title: kind, kind })) }), 'w')
    for (const step of half.picture.steps) {
      for (const { text } of factsInWords(half.context, step)) expect(text.trim(), step.id).not.toBe('')
      expect(rowsOf(half.context, step).length).toBeGreaterThan(0)
    }
    expect(factsInWords(half.context, half.step('each'))[0]!.text).toBe('Each of …, one after the other, at most …')
    expect(factsInWords(half.context, half.step('action')).slice(0, 3).map(({ text }) => text)).toEqual(['The action “…” is not there or has a mistake.', 'The limit is not known.', 'Who approves is not known.'])
  })
  test('an action whose file has a mistake never shows a limit of it', () => {
    const files = new Map(fixture('refund'))
    const path = 'ontology/actions/book-refund.yaml'
    files.set(path, new TextEncoder().encode(new TextDecoder().decode(files.get(path)).replace('effect: final', 'effect: maybe')))
    const broken = look(files, 'refund')
    const facts = factsInWords(broken.context, broken.step('book')).map(({ text }) => text)
    expect(facts.slice(0, 3)).toEqual(['The action “book-refund” is not there or has a mistake.', 'The limit is not known.', 'Who approves is not known.'])
    expect(facts[3]).toContain('not the text "maybe"')
  })
  test('the start: each way, and a workflow that only others use', () => {
    expect(startWords(t, refund.picture.value)).toEqual(['A person starts it', 'A program starts it'])
    expect(startWords(t, everything.picture.value)).toEqual(['By hand (A person starts it)', 'By a program (A program starts it)', 'By an event (An event starts it)', 'At night (Every day at 02:30 (UTC))'])
    expect(startWords(t, {})).toEqual(['Another workflow starts it'])
  })
  test('the search looks at what the card says', () => {
    const texts = searchText(refund.context, refund.step('book'))
    for (const words of ['book the refund', 'finance-lead', 'action', '5,000.00', 'ledgerly', 'LEDGERLY bóok']) expect([words, findSteps(new Map([['book', texts]]), words)]).toEqual([words, ['book']])
  })
})

describe('the side page', () => {
  test('has the lines of the step in the file, and the file of what it uses', () => {
    const text = details(refund, 'book')
    const source = new TextDecoder().decode(refund.files.get(refund.path)!).split('\n')
    const from = source.findIndex((line) => line.includes('id: book')) + 1
    expect(text).toContain(`workflows/refund.yaml, lines ${from} to `)
    expect(text).toContain('- id: book\n')
    expect(text).toContain('ontology/actions/book-refund.yaml, lines 1 to ')
    expect(text).toContain('key_sent_as: { header: Idempotency-Key }')
  })
  test('has every finding with its file and line, and the steps of a circle', () => {
    const findings: Finding[] = [
      { file: refund.path, path: ['steps', 0, 'with'], message: 'The letter is not needed.', line: 27 },
      { file: 'agents/letter-reader.yaml', path: ['tools'], message: 'Too many tools.' },
    ]
    const marked = look(refund.files, 'refund', findings)
    const text = details(marked, 'read-letter')
    expect(text).toMatch(/The letter is not needed\..*workflows\/refund\.yaml, line 27.*Too many tools\..*agents\/letter-reader\.yaml/s)
    expect(drawPicture(marked)).toContain('The letter is not needed. And 1 more.')
    const round = look(file('w', { id: 'w', steps: [{ id: 'a', kind: 'read', read: 'x', after: ['b'] }, { id: 'b', kind: 'read', read: 'x', after: ['a'] }] }), 'w')
    for (const drawn of [details(round, 'a'), drawPicture(round), drawList(round)]) expect(drawn).toContain('These steps wait for each other, so none of them can begin: a, b.')
  })
  test('of a kind that this version does not know says so, with its lines', () => {
    const newer = look(file('w', { id: 'w', steps: [{ id: 'a', title: 'A', kind: 'dream', about: 'sheep' }] }), 'w')
    const text = details(newer, 'a')
    expect(text).toContain('Unknown kind “dream”')
    expect(text).toContain('This version of the app does not know this kind of step.')
    expect(text).toContain('about: sheep')
  })
  test('a file that is not there', () => {
    const files = new Map(refund.files)
    files.delete('ontology/rules/refund-allowed.yaml')
    expect(details(look(files, 'refund'), 'decide')).toContain('ontology/rules/refund-allowed.yaml is not there or cannot be read.')
  })
})

test('the findings of the package: those of this workflow first, and a button for each one that stands at a step', () => {
  const at = (path: string, message: string, ...place: Finding['path']): Finding => ({ file: path, path: place, message })
  const { picture } = look(refund.files, 'refund', [])
  const findings = [at('models.yaml', 'one'), at('workflows/refund.yaml', 'two', 'deadline'), at('workflows/refund.yaml', 'three', 'steps', 1), at('', 'four')]
  const marked = pictureOf(refund.path, picture.value, findings)
  const text = html(<Findings findings={findings} picture={marked} onOpen={nothing} />)
  expect(all(text, /wrap-anywhere">(one|two|three|four)</g)).toEqual(['two', 'three', 'one', 'four'])
  expect(all(text, /data-finding-step="([^"]*)"/g)).toEqual(['invoice'])
  expect(text).toContain('4 things to repair in this package')
  expect(html(<Findings findings={[]} />)).toBe('')
})

test('a warning marks no step, and stands apart from what has to be repaired, with how it is done', () => {
  const place = { file: 'workflows/refund.yaml', path: ['steps', 1] }
  const warning: Finding = { ...place, message: 'It may be missing.', fix: 'Name it under "required".', severity: 'warning' }
  const looked = look(refund.files, 'refund', [warning])
  for (const drawn of [drawPicture(looked), drawList(looked)]) expect(drawn).not.toContain('It may be missing.')
  const inDetails = details(looked, 'invoice')
  expect(inDetails).toMatch(/To look at.*It may be missing\..*Name it under/s)
  expect(inDetails).not.toContain('To repair')
  const listed = html(<Findings findings={[warning]} picture={looked.picture} onOpen={nothing} />)
  expect(listed).toContain('1 thing to look at in this package')
  expect(listed).not.toContain('to repair')
  const both = look(refund.files, 'refund', [warning, { ...place, message: 'It is wrong.', severity: 'error' }])
  expect(drawPicture(both)).toContain('>It is wrong.<')
  expect(details(both, 'invoice')).toMatch(/To repair.*It is wrong\..*To look at.*It may be missing\./s)
})

test('made-up workflows of any size become HTML in both forms', () => {
  for (const count of [1, 10, 50, 200]) {
    const made = look(file('w', madeUpWorkflow(count, 5)), 'w')
    for (const draw of [drawPicture, drawList]) expect(all(draw(made), /data-step="([^"]*)"/g)).toHaveLength(count)
  }
})
