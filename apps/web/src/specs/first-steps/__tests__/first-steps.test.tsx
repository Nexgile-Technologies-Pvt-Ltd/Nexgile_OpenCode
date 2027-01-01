/** HLP-1: the words of the six steps, which one is next, where each leads, and what the drawer says in each state. The rest is in `e2e/specs/specs-first-steps.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { PROJECT_FIRST_STEPS, type ProjectFirstStep, type ProjectFirstSteps, type SpecProjectDetail } from '@nexgile/platform-client'
import { ALLOWED, en, render, textOf } from '../../__tests__/fixtures'
import { FirstStepsView, type FirstStepsViewProps } from '../FirstStepsDrawer'
import { doneOf, FIRST_STEP_GROUPS, FIRST_STEP_WORDS, firstStepTitle, hasFirstSteps, isAllDone, isNewProduct, newlyDone, nextOf, stepPlace, waysOn } from '../first-steps'
import type { FirstSteps } from '../use-first-steps'

const with_ = (...done: ProjectFirstStep[]): ProjectFirstSteps['steps'] => PROJECT_FIRST_STEPS.map((step) => ({ step, done: done.includes(step) }))
const NOTHING: ProjectFirstSteps['next'] = { requirement: null, design: null, workItems: null, build: null }
const answer = (done: ProjectFirstStep[], over: Partial<ProjectFirstSteps> = {}): ProjectFirstSteps => ({ steps: with_(...done), files: 0, next: NOTHING, connectors: [], ...over })

describe('the steps', () => {
  test('the six stand in two groups, in the order of the server, each with a name and how long it takes', () => {
    expect(FIRST_STEP_GROUPS.flatMap((group) => group.steps)).toEqual([...PROJECT_FIRST_STEPS])
    expect(FIRST_STEP_GROUPS.map((group) => [en(group.title), ...group.steps.map((step) => en(FIRST_STEP_WORDS[step].title))])).toEqual([
      ['Give it something to read', 'Add documents', 'Connect your code'],
      ['Build one change', 'Write a requirement', 'Agree on the design', 'Make the work items', 'Let Cowork build one'],
    ])
    for (const step of PROJECT_FIRST_STEPS) expect(en(FIRST_STEP_WORDS[step].open)).toMatch(/^About \d+ minutes/)
  })

  test('the next one is the first that is open, also for somebody who began with the third', () => {
    expect(nextOf(with_())).toBe('documents')
    expect(nextOf(with_('requirement'))).toBe('documents')
    expect(nextOf(with_('documents', 'code'))).toBe('requirement')
    expect(nextOf(with_(...PROJECT_FIRST_STEPS))).toBeNull()
    expect([doneOf(with_()), doneOf(with_('requirement', 'build'))]).toEqual([0, 2])
  })

  test('a change that is begun goes on without documents, but not without code', () => {
    expect(nextOf(with_('code'))).toBe('documents')
    expect(nextOf(with_('code', 'requirement'))).toBe('design')
    expect(nextOf(with_('code', 'requirement', 'design'))).toBe('work_items')
    expect(nextOf(with_('documents', 'requirement'))).toBe('code')
    expect(nextOf(with_('requirement', 'design', 'work_items'))).toBe('documents')
    // the change is built: they are what is left
    expect(nextOf(with_('code', 'requirement', 'design', 'work_items', 'build'))).toBe('documents')
  })

  test('WLK-1: of a product that is new the code comes when it is built, not before anything is specified', () => {
    expect(nextOf(with_(), true)).toBe('documents')
    expect(nextOf(with_('documents'), true)).toBe('requirement')
    expect(nextOf(with_('documents', 'requirement', 'design'), true)).toBe('work_items')
    expect(nextOf(with_('documents', 'requirement', 'design', 'work_items'), true)).toBe('code')
    expect(nextOf(with_('documents', 'code', 'requirement', 'design', 'work_items'), true)).toBe('build')
    expect(nextOf(with_(...PROJECT_FIRST_STEPS), true)).toBeNull()
  })

  test('WLK-1: a product is new while the agent offers to plan it or has begun; whoever writes the first page alone ends the offer at once', () => {
    const [offered, begun, over] = [{ offer: true, run: null }, { offer: false, run: { step: 'features' } }, { offer: false, run: null }]
    const isNew = (done: ProjectFirstStep[], plan: Parameters<typeof isNewProduct>[1], next: Partial<ProjectFirstSteps['next']> = {}) => isNewProduct(answer(done, { next: { ...NOTHING, ...next } }), plan)
    expect(isNew([], offered)).toBe(true)
    expect(isNew(['documents'], offered)).toBe(true)
    // read before somebody began a page: the offer still stands in this window, and the steps know better
    expect(isNew(['documents'], offered, { requirement: { slug: 'basket', title: 'Basket', begins: 'requirements' } })).toBe(false)
    expect(isNew(['documents', 'requirement'], offered)).toBe(false)
    // a run that is under way writes the pages itself
    expect(isNew(['documents', 'requirement', 'design'], begun)).toBe(true)
    expect(isNew(['documents', 'code'], begun)).toBe(false)
    expect([isNew([], over), isNew([], null), isNewProduct(answer([], { steps: [] }), offered)]).toEqual([false, false, false])
  })

  test('all six are done, not five and not an empty list', () => {
    expect(isAllDone(with_(...PROJECT_FIRST_STEPS))).toBe(true)
    expect(isAllDone(with_('documents', 'code', 'requirement', 'design', 'work_items'))).toBe(false)
    expect(isAllDone([])).toBe(false)
  })

  test('what is new is what was open before and is done now; a step that was undone is no news', () => {
    expect(newlyDone(with_('documents'), with_('documents', 'code', 'design'))).toEqual(['code', 'design'])
    expect(newlyDone(with_('documents', 'code'), with_('code'))).toEqual([])
    expect(newlyDone(with_('code'), with_('code'))).toEqual([])
  })

  test('are for whoever may write in the whole project', () => {
    const project = (over: object) => ({ allowed: ALLOWED.editor, ...over }) as unknown as SpecProjectDetail
    expect(hasFirstSteps(project({}))).toBe(true)
    expect(hasFirstSteps(project({ allowed: ALLOWED.viewer }))).toBe(false)
    expect(hasFirstSteps(project({ guest: true }))).toBe(false)
    expect(hasFirstSteps(project({ areas: { features: [] } }))).toBe(false)
  })
})

describe('where a step leads', () => {
  const to = (step: ProjectFirstStep, next: Partial<ProjectFirstSteps['next']> = {}, mayConnect = true) => stepPlace(step, { ...NOTHING, ...next }, { orgSlug: 'acme', projectKey: 'SHOP', mayConnect })
  test('in an empty project: the page and the control that does it', () => {
    expect(to('documents')).toEqual({ href: '/o/acme/specs/SHOP/knowledge', controls: ['[data-knowledge-home] [data-piece-action="main"]', '[data-bar-action="add-files"]'] })
    expect(to('code')?.href).toBe('/o/acme/specs/SHOP/settings/repositories')
    expect(to('requirement')).toEqual({ href: '/o/acme/specs/SHOP/new', controls: ['[data-change-form] textarea'] })
    expect(to('design')).toEqual({ href: '/o/acme/specs/SHOP/design', controls: ['[data-map-empty] [data-piece-action="main"]', '[data-map-add-button]'] })
    expect(to('work_items')).toEqual({ href: '/o/acme/specs/SHOP/items', controls: ['[data-place-empty] [data-piece-action="main"]'] })
    expect(to('build')).toEqual({ href: '/o/acme/specs/SHOP/items', controls: ['[data-next-item]', '[data-next-way]', '[data-place-empty] [data-piece-action="main"]'] })
  })

  test('WLK-1: the first requirement of a product that the agent can plan comes from the plan; one that is begun goes on where it is', () => {
    const place = { orgSlug: 'acme', projectKey: 'SHOP', mayConnect: true, plansProduct: true }
    expect(stepPlace('requirement', NOTHING, place)).toEqual({ href: '/o/acme/specs/SHOP', controls: ['[data-get-started]'] })
    expect(stepPlace('requirement', { ...NOTHING, requirement: { slug: 'saved-basket', title: 'Saved basket', begins: 'requirements' } }, place)?.href).toStartWith('/o/acme/specs/SHOP/s/saved-basket')
    expect(stepPlace('code', NOTHING, place)?.href).toBe('/o/acme/specs/SHOP/settings/repositories')
  })

  test('without an agent: to the text itself, for there is nobody to ask', () => {
    const basket = { slug: 'saved-basket', title: 'Saved basket' }
    const next = { ...NOTHING, requirement: { ...basket, begins: 'requirements' as const }, design: basket, workItems: { ...basket, hasTasks: false }, build: 'SHOP-4' }
    const alone = (step: ProjectFirstStep) => stepPlace(step, next, { orgSlug: 'acme', projectKey: 'SHOP', mayConnect: true, mayAsk: false })
    for (const step of ['requirement', 'design', 'work_items'] as const) {
      expect(alone(step)).toEqual({ href: to(step, next)!.href, controls: ['[data-spec-editor-content][contenteditable="true"]'] })
      expect(to(step, next)!.ask).toBeDefined()
    }
    for (const step of ['documents', 'code', 'build'] as const) expect(alone(step)).toEqual(to(step, next))
  })

  test('to what is there already: the text with the first sentence for the agent, the button that makes the work items, the item to build', () => {
    const basket = { slug: 'saved-basket', title: 'Saved basket' }
    expect(to('requirement', { requirement: { ...basket, begins: 'requirements' } })).toMatchObject({ href: expect.stringContaining('/saved-basket'), ask: { key: 'specs.firstSteps.ask.requirement', title: 'Saved basket' } })
    expect(to('requirement', { requirement: { ...basket, begins: 'bugfix' } })).toMatchObject({ href: expect.stringContaining('bugfix'), ask: { key: 'specs.firstSteps.ask.bugfix', title: 'Saved basket' } })
    expect(to('design', { design: basket })).toMatchObject({ href: expect.stringContaining('/saved-basket/design'), ask: { key: 'specs.firstSteps.ask.design', title: 'Saved basket' } })
    expect(to('work_items', { workItems: { ...basket, hasTasks: false } })).toMatchObject({ href: expect.stringContaining('/saved-basket/tasks'), ask: { key: 'specs.firstSteps.ask.workItems', title: 'Saved basket' } })
    expect(to('work_items', { workItems: { ...basket, hasTasks: true } })).toEqual({ href: expect.stringContaining('/saved-basket/tasks'), controls: ['[data-create-work-items-button]'] })
    expect(to('build', { build: 'SHOP-4' })).toEqual({ href: '/o/acme/specs/SHOP/items/SHOP-4', controls: ['[data-run-in-cloud]', '[data-item-say="purpose"]'] })
    // a title stands in the sentence as it is
    expect(en('specs.firstSteps.ask.design', { title: 'Saved "basket" & <more>' })).toBe('Draft the design of "Saved "basket" & <more>" from its requirements.')
  })

  test('DPH-7: to the page of a feature, whose buttons make the design and the work items', () => {
    const checkout = { slug: 'checkout', title: 'Checkout', isFeature: true as const }
    expect(to('requirement', { requirement: { ...checkout, begins: 'requirements' } })).toEqual({ href: '/o/acme/specs/SHOP/features/checkout', ask: { key: 'specs.firstSteps.ask.requirement', title: 'Checkout' } })
    expect(to('design', { design: checkout })).toMatchObject({ href: '/o/acme/specs/SHOP/features/checkout', controls: expect.arrayContaining(['[data-next-design]']) })
    expect(to('work_items', { workItems: { ...checkout, hasTasks: false } })).toMatchObject({ href: '/o/acme/specs/SHOP/features/checkout', controls: expect.arrayContaining(['[data-next-work-items]']) })
  })

  test('nowhere for somebody who may not connect code', () => {
    expect(to('code', {}, false)).toBeNull()
  })

  test('after the sixth: three ways on, the third for whoever may add people or not', () => {
    const ways = (mayAddPeople: boolean) => waysOn({ orgSlug: 'acme', projectKey: 'SHOP', mayAddPeople }).map((way) => [way.id, way.href])
    expect(ways(true)).toEqual([['next', '/o/acme/specs/SHOP/new'], ['codingAgent', '/o/acme/specs/connect-agent'], ['people', '/o/acme/specs/SHOP/settings/members']])
    expect(ways(false).at(-1)).toEqual(['work', '/o/acme/specs/SHOP/items/board'])
    // where no AI is used nobody connects a coding agent
    const alone = (mayAddPeople: boolean) => waysOn({ orgSlug: 'acme', projectKey: 'SHOP', mayAddPeople, usesAi: false }).map((way) => way.id)
    expect(alone(true)).toEqual(['next', 'work', 'people'])
    expect(alone(false)).toEqual(['next', 'work'])
  })
})

describe('the drawer', () => {
  const steps = (over: Partial<FirstSteps>): FirstSteps => ({ now: answer([]), isFailed: false, hasEntry: true, isShown: true, isNew: false, retry() {}, open() {}, close() {}, leave() {}, goOn() {}, ...over })
  const view = (over: Partial<FirstSteps>, props: Partial<FirstStepsViewProps> = {}) =>
    render(<FirstStepsView steps={steps(over)} mayConnect takesRecordings={false} ways={waysOn({ orgSlug: 'acme', projectKey: 'SHOP', mayAddPeople: true })} oldSystemHref="/o/acme/specs/SHOP/recovery" code={null} {...props} />)
  const count = (html: string, what: string) => html.split(what).length - 1

  test('says how far it is, marks the next step with Go on, and offers Open for the others that are open', () => {
    const html = view({ now: answer(['documents', 'code'], { files: 3 }) }, { code: 'shop-web, 542 files' })
    const text = textOf(html)
    expect(text).toContain('Build your first change')
    expect(text).toContain('2 of 6')
    expect(text).toContain('Next: Write a requirement')
    expect(text).toContain('3 files')
    expect(text).toContain('shop-web, 542 files')
    expect(html).toContain('aria-valuenow="2"')
    expect([count(html, 'aria-current="step"'), count(html, 'aria-label="Go on: Write a requirement"'), count(html, 'aria-label="Open: ')]).toEqual([1, 1, 3])
    // a step that is done needs no button, and no time
    expect(html).not.toContain('Open: Connect your code')
    expect(text).not.toContain('About 2 minutes')
    expect(text).toContain('Have an old system instead?')
    expect(textOf(view({}, { oldSystemHref: null }))).not.toContain('old system')
  })

  test('a recording is named only where the organisation takes them, and in the first step alone', () => {
    const [without, withThem] = [view({ now: answer([]) }), view({ now: answer([]) }, { takesRecordings: true })]
    expect(textOf(without)).toContain('Next: Add documents')
    expect(textOf(without)).not.toContain('recording')
    expect(textOf(withThem)).toContain('Next: Add documents or a recording')
    expect(withThem).toContain('aria-label="Go on: Add documents or a recording"')
    expect(PROJECT_FIRST_STEPS.filter((step) => firstStepTitle(step, true) !== firstStepTitle(step, false))).toEqual(['documents'])
  })

  test('an editor who may not connect code reads who can, and gets no button for it', () => {
    const [named, unnamed] = [view({ now: answer(['documents'], { connectors: ['Olivia Owner', 'Adam Admin'] }) }, { mayConnect: false }), view({ now: answer(['documents']) }, { mayConnect: false })]
    expect(textOf(named)).toContain('Ask Olivia Owner or Adam Admin. They can connect it')
    expect(textOf(unnamed)).toContain('Ask an admin of the project. They can connect it')
    for (const html of [named, unnamed]) {
      expect(html).not.toContain(': Connect your code"')
      expect(html).toContain('aria-label="Open: Write a requirement"')
    }
  })

  test('WLK-1: until it is known whether the product is new it waits: no step is called the next one and then loses it', () => {
    const early = view({ now: answer(['documents']), isNew: null })
    expect(early).toContain('data-first-steps-waiting')
    expect(early).not.toContain('aria-current="step"')
    expect(view({ now: answer(['documents']), isNew: true })).toMatch(/aria-current="step"[^>]*data-first-step="requirement"|data-first-step="requirement"[^>]*aria-current="step"/)
    expect(view({ now: answer(['documents']), isNew: false })).toMatch(/aria-current="step"[^>]*data-first-step="code"|data-first-step="code"[^>]*aria-current="step"/)
  })

  test('before the first answer it waits; when that fails it says so in one line; when a later one fails the steps stay', () => {
    expect(view({ now: null })).toContain('data-first-steps-waiting')
    const failed = view({ now: null, isFailed: true })
    expect(textOf(failed)).toContain('The steps could not be read. Try again')
    expect(failed).not.toContain('data-first-steps-waiting')
    const later = textOf(view({ now: answer(['documents']), isFailed: true }))
    expect(later).toContain('They may have changed.')
    expect(later).toContain('1 of 6')
  })

  test('after six it says that the first change is built, with three ways on and no steps', () => {
    const html = view({ now: answer([...PROJECT_FIRST_STEPS]) })
    expect(textOf(html)).toContain('Your first change is built')
    expect(count(html, 'data-first-steps-way=')).toBe(3)
    expect(html).not.toContain('data-first-step=')
    expect(textOf(html)).not.toContain('old system')
  })

  test('it is a landmark with a heading, and a title in a text is no markup', () => {
    const html = view({ now: answer([], { connectors: ['<img src=x>'] }) }, { mayConnect: false })
    expect(html).toMatch(/<aside[^>]+aria-labelledby="([^"]+)"[\s\S]*<h2 id="\1"/)
    expect(html).not.toContain('<img')
  })
})
