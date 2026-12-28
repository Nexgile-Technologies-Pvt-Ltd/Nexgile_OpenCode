/**
 * **New item** (#1111): what the form sends (only what was filled in), the type that follows the feature, the form's
 * words, who sees the button, and what a refused text says. Rendered with `react-dom/server` and the English strings.
 */
import { describe, expect, test } from 'bun:test'
import { CreateWorkItemBody, PlatformApiError, WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { en, ORG_ID, project, render, textOf } from '../../__tests__/fixtures'
import { workItemProblem } from '../errors'
import { itemFromText, makesWorkItems } from '../from-text'
import { firstValues, NEW_ITEM, NewItemForm, newItemBody, NewWorkItemButton, typeOf, type ItemFeature, type NewItemFormProps, type NewItemValues } from '../NewWorkItem'
import { ME, OTHER, SPEC_ID } from './fixtures'

const noop = () => {}
const FIX = '00000000-0000-4000-8000-000000000c02'
const FEATURES: ItemFeature[] = [
  { id: SPEC_ID, title: 'Checkout <b>', type: 'feature' },
  { id: FIX, title: 'Double charge', type: 'bugfix' },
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

describe('the form', () => {
  test('no feature is the first choice, and says where the item goes then', () => {
    const html = form()
    expect(options(html, 'data-new-item-feature').map((o) => o.words)).toEqual(['No feature (backlog of the project)', 'Checkout &lt;b&gt;', 'Double charge'])
    expect(textOf(html)).toContain('Without a feature it goes into the backlog of the project.')
    const chosen = form({ values: values({ specId: FIX }) })
    expect(textOf(chosen)).toContain('If the feature has a tasks.md, the item gets a line in it.')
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

describe('the button', () => {
  const org = { orgId: ORG_ID, slug: 'acme' } as CurrentOrg
  const button = (allowed: string[], more: object = {}, features = FEATURES) => render(<NewWorkItemButton org={org} project={project({ allowed: allowed as never, ...more })} client={{} as never} features={features} assignees={PEOPLE} />)
  test('only for people who may change work items', () => {
    expect(textOf(button(['project.view', 'workItem.write']))).toBe('New item')
    expect(button(['project.view', 'document.comment'])).toBe('')
  })
  test('an Editor of a part has it too, once a spec of the part is there', () => {
    const areas = { areas: [{ documentId: SPEC_ID, title: 'Shipping' }] }
    expect(textOf(button(['project.view', 'workItem.write'], areas))).toBe('New item')
    expect(button(['project.view', 'workItem.write'], areas, [])).toBe('')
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
    expect(makesWorkItems({ specId: SPEC_ID, allowed })).toBe(true)
    expect(makesWorkItems({ specId: null, allowed })).toBe(false)
    expect(makesWorkItems({ specId: SPEC_ID, allowed: ['document.read'] })).toBe(false)
    expect(makesWorkItems({ specId: SPEC_ID, allowed, shared: true })).toBe(false)
  })
})
