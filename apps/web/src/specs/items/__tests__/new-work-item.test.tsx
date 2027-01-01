/**
 * **New item** (#1111): what the form sends (only what was filled in), the type that follows the feature, the form's
 * words, and what a refused text says. Rendered with `react-dom/server` and the English strings.
 */
import { describe, expect, test } from 'bun:test'
import { CreateWorkItemBody, PlatformApiError, WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { withDoneWhen } from '../done-when-text'
import { workItemProblem } from '../errors'
import { itemFromText, makesWorkItems } from '../from-text'
import { featureChosen, firstValues, NEW_ITEM, NewItemForm, newItemBody, typeOf, type ItemFeature, type NewItemFormProps, type NewItemValues } from '../NewWorkItem'
import { numberedRules, RuleChoice, type ProductFeature } from '../ProductFeatureFields'
import { ME, OTHER, SPEC_ID } from './fixtures'

const noop = () => {}
const FIX = '00000000-0000-4000-8000-000000000c02'
const FEATURES: ItemFeature[] = [
  { id: SPEC_ID, title: 'Checkout <b>', type: 'feature' },
  { id: FIX, title: 'Double charge', type: 'bugfix' },
]
const LAPSE = '00000000-0000-4000-8000-000000000f01'
const LETTER = '00000000-0000-4000-8000-000000000f02'
const PRODUCT: ProductFeature[] = [
  { id: LAPSE, name: 'lapse', title: 'Lapse & <letters>', level: 1 },
  { id: LETTER, name: 'letter', title: 'The letter', level: 2 },
]
const PEOPLE = [{ userId: OTHER, displayName: 'Adam Admin' }, { userId: ME, displayName: 'Zoe Editor' }]
const values = (o: Partial<NewItemValues> = {}): NewItemValues => ({ ...NEW_ITEM, title: 'Show the time zone', ...o })
const form = (o: Partial<NewItemFormProps> = {}) => render(<NewItemForm values={values()} features={FEATURES} assignees={PEOPLE} me={ME} part={false} problem={null} onChange={noop} {...o} />)
/** The options of the select with this attribute: value, words and whether it is chosen. */
const options = (html: string, attribute: string) => [...(html.split(attribute)[1] ?? '').split('</select>')[0]!.matchAll(/<option value="([^"]*)"( selected="")?>([^<]*)</g)].map((m) => ({ value: m[1]!, chosen: m[2] !== undefined, words: m[3]! }))

describe('what is sent', () => {
  test('a title alone sends nothing else, so the server chooses the type, the status and the template of the purpose', () => {
    expect(newItemBody(values({ title: '  Show the time zone  ' }))).toEqual({ title: 'Show the time zone' })
    expect(newItemBody(values({ purpose: ' \n ' }))).toEqual({ title: 'Show the time zone' })
  })
  test('everything filled in is sent, as the route takes it', () => {
    const body = newItemBody(values({ specId: FIX, type: 'chore', priority: 'high', assigneeId: ME, purpose: ' Two regions share a calendar.\n' }))
    expect(body).toEqual({ title: 'Show the time zone', specId: FIX, type: 'chore', priority: 'high', assigneeId: ME, description: { purpose: 'Two regions share a calendar.' } })
    expect(CreateWorkItemBody.parse(body)).toEqual(body)
  })
  test('a list under "Done when" is the lines of the item, and the text around it is what it is for', () => {
    const text = 'Customers ask what they pay as a deposit.\n\n## Done when\n\n- [ ] The table has a column "Deposit"\n- [x] A drill costs 50 euros\n  and a hammer 20\n\n## Notes\n\nAsk Mia.'
    const body = newItemBody(values({ purpose: text }))
    expect(body.description).toEqual({ purpose: 'Customers ask what they pay as a deposit.\n\n## Notes\n\nAsk Mia.', acceptance: ['The table has a column "Deposit"', 'A drill costs 50 euros and a hammer 20'] })
    expect(CreateWorkItemBody.parse(body)).toEqual(body)
    // nothing but the lines: the server's template says what it is for
    expect(newItemBody(values({ purpose: '**Acceptance criteria:**\r\n1. One\r\n2) Two' })).description).toEqual({ acceptance: ['One', 'Two'] })
    expect(withDoneWhen('done when:\n* It\tis  quick').acceptance).toEqual(['It is quick'])
  })
  test('what is no plain list stays where somebody wrote it', () => {
    for (const text of [
      'Why it matters.\n\n## Done when\n\nThe owner says so.\n\n- It is quick', // words beside the list
      '## Done when\n\n- It is quick\n  - on a phone too', // a point below a point
      '## Done when\n\n## Notes\n\n- One', // nothing under it
      '```\n## Done when\n- One\n```', // code
      'It is done when\n- One', // a sentence
      `## Done when\n${'- One\n'.repeat(WORK_ITEM_LIMITS.acceptanceLines + 1)}`,
      `## Done when\n- One\n- ${'long '.repeat(500)}`,
    ]) expect(withDoneWhen(text)).toEqual({ purpose: text.trim(), acceptance: [] })
  })
  test('the type follows the feature until one is chosen', () => {
    expect(typeOf(values(), FEATURES)).toBe('feature')
    expect(typeOf(values({ specId: SPEC_ID }), FEATURES)).toBe('feature')
    expect(typeOf(values({ specId: FIX }), FEATURES)).toBe('bug')
    expect(typeOf(values({ specId: FIX, type: 'docs' }), FEATURES)).toBe('docs')
    // a type that only follows is the server's to set
    expect(newItemBody(values({ specId: FIX }))).toEqual({ title: 'Show the time zone', specId: FIX })
    // LNK-3: the requirement goes with it as long as its own feature is chosen
    const requirement = { specId: FIX, id: '1.3' }
    expect(newItemBody(values({ specId: FIX, requirement }))).toEqual({ title: 'Show the time zone', specId: FIX, requirementIds: ['1.3'] })
    expect(newItemBody(values({ specId: '', requirement }))).toEqual({ title: 'Show the time zone' })
  })
})

describe('QAL-2: an item about a feature that the product has', () => {
  const rule = (ref: string | null, text: string, inText = true) => ({ ref, text, inText })
  test('the feature goes along as what the item is about, with the rule that was chosen; without one it is about the whole feature', () => {
    const about = values(featureChosen(LAPSE, PRODUCT))
    expect(newItemBody(about)).toEqual({ title: 'Show the time zone', contextDocumentId: LAPSE })
    const body = newItemBody({ ...about, rule: 'REQ-PRL-004', priority: 'high' })
    expect(body).toEqual({ title: 'Show the time zone', priority: 'high', contextDocumentId: LAPSE, requirementIds: ['REQ-PRL-004'] })
    expect(CreateWorkItemBody.parse(body)).toEqual(body)
    expect(newItemBody({ ...about, rule: '' })).toEqual({ title: 'Show the time zone', contextDocumentId: LAPSE })
    expect(typeOf(about, FEATURES)).toBe('feature')
  })
  test('another choice takes the rule away, a spec the feature, and the first line both', () => {
    const chosen = values({ ...featureChosen(LAPSE, PRODUCT), rule: 'REQ-PRL-004' })
    expect(newItemBody({ ...chosen, ...featureChosen(LETTER, PRODUCT) })).toEqual({ title: 'Show the time zone', contextDocumentId: LETTER })
    expect(newItemBody({ ...chosen, ...featureChosen(FIX, PRODUCT) })).toEqual({ title: 'Show the time zone', specId: FIX })
    expect(newItemBody({ ...chosen, ...featureChosen('', PRODUCT) })).toEqual({ title: 'Show the time zone' })
    // a requirement known already belongs to its spec
    const requirement = { specId: FIX, id: '1.3' }
    expect(newItemBody({ ...values({ specId: FIX, requirement }), ...featureChosen(LAPSE, PRODUCT) })).toEqual({ title: 'Show the time zone', contextDocumentId: LAPSE })
    expect(newItemBody({ ...values({ requirement, ...featureChosen(LAPSE, PRODUCT) }), ...featureChosen(FIX, PRODUCT) })).toEqual({ title: 'Show the time zone', specId: FIX, requirementIds: ['1.3'] })
  })
  test('the choice says which are specs and which the product has; a project without features keeps its plain list', () => {
    const html = form({ product: PRODUCT, values: values(featureChosen(LETTER, PRODUCT)) })
    expect([...html.matchAll(/<optgroup label="([^"]+)"/g)].map((m) => m[1])).toEqual(['Specs: what is to change', 'Features: what the product does today'])
    const all = options(html, 'data-new-item-feature')
    expect(all.map((o) => o.words)).toEqual(['No feature (backlog of the project)', 'Checkout &lt;b&gt;', 'Double charge', 'Lapse &amp; &lt;letters&gt;', '\u00a0\u00a0The letter'])
    expect(all.find((o) => o.chosen)?.value).toBe(LETTER)
    expect(textOf(html)).toContain('It goes into the backlog of the project, with this feature in its context.')
    expect(textOf(html)).not.toContain(en('specs.workItems.new.backlogHint'))
    expect(form()).not.toContain('<optgroup')
  })
  test('only the rules that are in the text and have a number that an item can keep are there to choose', () => {
    expect(numberedRules([rule('REQ-A-001', 'One'), rule(null, 'No number'), rule('REQ-A-002', 'Gone', false), rule(`REQ-${'LONG-'.repeat(6)}A-001`, 'Too long')])).toEqual([{ ref: 'REQ-A-001', text: 'One' }])
  })
  test('the rules: being read, not read, none, and one chosen', () => {
    const choice = (o: Partial<Parameters<typeof RuleChoice>[0]> = {}) => render(<RuleChoice rules={{ status: 'ready', value: [{ ref: 'REQ-A-001', text: 'The <b>first</b>' }, { ref: 'REQ-A-002', text: 'x'.repeat(200) }] }} value="" onChange={noop} onRetry={noop} {...o} />)
    expect(textOf(choice({ rules: { status: 'loading' } }))).toBe('Loading the rules of this feature…')
    expect(choice({ rules: { status: 'error', error: new Error('no') } })).toContain('role="alert"')
    expect(choice({ rules: { status: 'ready', value: [] } })).toBe('')
    const html = choice({ value: 'REQ-A-001' })
    const all = options(html, 'data-new-item-rule')
    expect(all.map((o) => [o.value, o.chosen])).toEqual([['', false], ['REQ-A-001', true], ['REQ-A-002', false]])
    expect(all.map((o) => o.words.slice(0, 40))).toEqual(['The feature as a whole', 'REQ-A-001 The &lt;b&gt;first&lt;/b&gt;', `REQ-A-002 ${'x'.repeat(30)}`])
    expect(all[2]!.words.endsWith('…')).toBe(true)
    expect(textOf(html)).toContain('The item shows the words of the rule')
  })
})

describe('the form', () => {
  test('no feature is the first choice, and says where the item goes then', () => {
    const html = form()
    expect(options(html, 'data-new-item-feature').map((o) => o.words)).toEqual(['No feature (backlog of the project)', 'Checkout &lt;b&gt;', 'Double charge'])
    expect(textOf(html)).toContain('Without a feature it goes into the backlog of the project.')
    const chosen = form({ values: values({ specId: FIX }) })
    expect(textOf(chosen)).toContain(en('specs.workItems.new.featureHint'))
    expect(options(chosen, 'data-new-item-type').find((o) => o.chosen)?.value).toBe('bug')
  })
  test('who works on a part of the project has its specs to choose from, and no backlog: the first is chosen already', () => {
    const html = form({ part: true, values: values(firstValues(true, FEATURES)) })
    expect(options(html, 'data-new-item-feature').map((o) => [o.words, o.chosen])).toEqual([['Checkout &lt;b&gt;', true], ['Double charge', false]])
    expect(textOf(html)).not.toContain('backlog')
    expect(firstValues(false, FEATURES)).toEqual(NEW_ITEM)
  })
  test('the person who writes it is the first after nobody, and somebody without a name is there', () => {
    expect(options(form(), 'data-new-item-assignee').map((o) => o.words)).toEqual(['Unassigned', 'Zoe Editor', 'Adam Admin'])
    expect(options(form({ assignees: [{ userId: OTHER, displayName: null }] }), 'data-new-item-assignee').map((o) => o.words)).toEqual(['Unassigned', en('specs.members.unnamed')])
  })
  test('every field has its label', () => {
    const html = form()
    for (const id of ['title', 'feature', 'type', 'priority', 'assignee', 'purpose']) {
      const field = html.match(new RegExp(`id="([^"]*-${id})"`))?.[1]
      expect(field, id).toBeDefined()
      expect(html, id).toContain(`for="${field}"`)
    }
  })
  test('a refusal says what to change', () => {
    // refused as the route refuses it, by the wire's own schema
    const refused = (body: Record<string, unknown>) =>
      workItemProblem(new PlatformApiError({ status: 400, code: 'validation_failed', message: 'no', details: CreateWorkItemBody.safeParse({ title: 'A', ...body }).error!.issues.map((i) => ({ path: ['body', ...i.path].join('.'), message: i.message })) } as never))
    const tooLong = 'This text is too long. A purpose, and what is out of scope, may each have 16 KB.'
    expect(textOf(form({ problem: refused({ description: { purpose: 'a'.repeat(16_385) } }) }))).toContain(tooLong)
    // fewer characters than the limit, more bytes
    expect(textOf(form({ problem: refused({ description: { outOfScope: '冻'.repeat(6_000) } }) }))).toContain(tooLong)
    expect(textOf(form({ problem: refused({ description: { purpose: 'a\u0007b' } }) }))).toContain('Remove control characters')
    expect(textOf(form({ problem: refused({ assigneeId: 'nobody' }) }))).toContain("This person can't be given work items here.")
  })
})

describe('PGE-2: a work item from selected text', () => {
  test('one line is the title; the first of several lines is, and all of it is what the item is for', () => {
    expect(itemFromText('  Keep the basket \n')).toEqual({ title: 'Keep the basket', purpose: '' })
    expect(itemFromText('Keep  the\tbasket')).toEqual({ title: 'Keep the basket', purpose: 'Keep  the\tbasket' })
    expect(itemFromText('Keep the basket\nWhen a customer signs in.')).toEqual({ title: 'Keep the basket', purpose: 'Keep the basket\nWhen a customer signs in.' })
    expect(itemFromText(' \n ')).toEqual({ title: '', purpose: '' })
  })
  test('a long sentence is cut between two words, a word that never ends inside of it, and an emoji never', () => {
    const long = Array.from({ length: 200 }, (_, n) => `word${n}`).join(' ')
    const { title, purpose } = itemFromText(long)
    expect(purpose).toBe(long)
    expect(title.length).toBeLessThanOrEqual(WORK_ITEM_LIMITS.titleChars)
    expect(title).toMatch(/word\d+…$/)
    expect(long.startsWith(`${title.slice(0, -1)} `)).toBe(true)
    expect([...itemFromText('x'.repeat(5_000)).title].length).toBe(WORK_ITEM_LIMITS.titleChars)
    expect(itemFromText('🛒'.repeat(5_000)).title.isWellFormed()).toBe(true)
    expect(CreateWorkItemBody.safeParse(newItemBody(values({ ...itemFromText(long) }))).success).toBe(true)
    expect(CreateWorkItemBody.safeParse(newItemBody(values({ ...itemFromText('🛒'.repeat(5_000)), purpose: '' }))).success).toBe(true)
  })
  test('only from a document of a spec, by those who may change work items', () => {
    const allowed = ['document.read', 'workItem.write']
    const of = { orgId: 'org', kind: 'requirements', specId: SPEC_ID, allowed } as const
    expect(makesWorkItems(of)).toBe(true)
    expect(makesWorkItems({ ...of, specId: null })).toBe(false)
    expect(makesWorkItems({ ...of, allowed: ['document.read'] })).toBe(false)
    expect(makesWorkItems({ ...of, shared: true })).toBe(false)
  })
  test('DPH-7: from the page of a feature too, where each feature has one page', () => {
    const flags = (on: boolean) => ({ isSetOn: (orgId: string, key: string) => on && orgId === 'org' && key === 'specs.full_depth' })
    const page = { orgId: 'org', kind: 'feature', specId: null, allowed: ['workItem.write'] } as const
    expect([makesWorkItems(page, flags(true)), makesWorkItems(page, flags(false))]).toEqual([true, false])
    for (const other of [{ kind: 'steering' as const }, { part: true }, { shared: true }, { guest: true }, { allowed: [] }]) expect(makesWorkItems({ ...page, ...other }, flags(true))).toBe(false)
  })
})
