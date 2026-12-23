/** RPL-4: the areas of a product that is partly built and partly new, in Get started's saved state and on the project's home. */
import { describe, expect, test } from 'bun:test'
import { PROJECT_AREA_ANSWERS, PROJECT_HOME_LIMITS, ProjectAreas, ProjectAreaStepBody } from '../src/schemas/specs-home.ts'
import { GET_STARTED_STEPS, GetStartedState, PRODUCT_AREA_ANSWERS, sameName, WORKFLOW_STATE_LIMITS } from '../src/schemas/specs-workflows.ts'

const mixed = (areas: unknown[], more: Record<string, unknown> = {}) => GetStartedState.safeParse({ step: 'done', product: 'mixed', areas, ...more })
const messages = (r: ReturnType<typeof mixed>) => (r.success ? [] : r.error.issues.map((i) => i.message))

describe('the areas of a product partly built, partly new', () => {
  test('come after the knowledge base; a state of before still reads', () => {
    expect(GET_STARTED_STEPS.indexOf('areas')).toBe(GET_STARTED_STEPS.indexOf('knowledge') + 1)
    for (const product of ['new', 'existing']) expect(GetStartedState.safeParse({ step: 'knowledge', product }).success).toBe(true)
    expect(GetStartedState.safeParse({ step: 'features', product: 'new', scope: 'one', features: [{ name: 'Checkout', step: 'requirements' }] }).success).toBe(true)
  })

  test('each answer, a day, folders and a document are read; none, one and fifteen areas', () => {
    expect(mixed(PRODUCT_AREA_ANSWERS.map((answer) => ({ name: `Area ${answer}`, answer }))).success).toBe(true)
    expect(mixed([{ name: '登录 🛒', answer: 'stays', paths: ['octo/shop:src/login'], lastChanged: '2024-02-29', document: 'login' }]).success).toBe(true)
    expect(mixed([]).success).toBe(true)
    const many = (n: number) => mixed(Array.from({ length: n }, (_, i) => ({ name: `Area ${i}`, answer: 'stays' })))
    expect(many(WORKFLOW_STATE_LIMITS.productAreas).success).toBe(true)
    expect(many(WORKFLOW_STATE_LIMITS.productAreas + 1).success).toBe(false)
  })

  test('refused: an area twice (however written), without product mixed, no name, a day that is none, an unknown field', () => {
    expect(messages(mixed([{ name: 'Café', answer: 'stays' }, { name: 'CAFE\u0301', answer: 'new' }]))).toEqual(['each area is named once'])
    expect(messages(GetStartedState.safeParse({ step: 'done', product: 'new', areas: [] }))).toEqual(['areas go with product mixed'])
    expect(messages(GetStartedState.safeParse({ step: 'areas', product: 'new' }))).toEqual(['the step areas needs product mixed'])
    for (const area of [{ name: '  ', answer: 'stays' }, { name: 'a\nb', answer: 'stays' }, { name: 'x'.repeat(201), answer: 'stays' }, { name: 'A', answer: 'gone' }, { name: 'A' }, { name: 'A', answer: 'new', note: 'x' }]) expect(mixed([area]).success).toBe(false)
    for (const lastChanged of ['', '2023-02-29', '2024-13-01', '2024-3-18', '18 March 2024', '2024-03-18T00:00:00Z']) expect(mixed([{ name: 'A', answer: 'stays', lastChanged }]).success).toBe(false)
  })

  test('fifteen areas with long names and folders are still held to the size of a saved state', () => {
    const area = (i: number) => ({ name: `${i} ${'n'.repeat(190)}`, answer: 'stays', paths: Array.from({ length: 20 }, (_, p) => `${p}/${'p'.repeat(290)}`) })
    expect(messages(mixed(Array.from({ length: 15 }, (_, i) => area(i))))).toEqual([`is over ${WORKFLOW_STATE_LIMITS.bytes} bytes as JSON`])
  })

  test('the home\'s steps are the answers that have one, for as many areas as a run may save', () => {
    expect([...PROJECT_AREA_ANSWERS, 'unknown'].sort()).toEqual([...PRODUCT_AREA_ANSWERS].sort())
    expect(PROJECT_HOME_LIMITS.areas).toBe(WORKFLOW_STATE_LIMITS.productAreas)
    expect(ProjectAreas.safeParse({ steps: [{ name: 'Catalogue', answer: 'stays', paths: ['src/catalog'], folder: null, listed: false }], undecided: ['Accounts'] }).success).toBe(true)
    expect(ProjectAreas.safeParse({ steps: [{ name: 'Accounts', answer: 'unknown', paths: [], folder: null, listed: false }], undecided: [] }).success).toBe(false)
    expect(ProjectAreaStepBody.safeParse({ area: 'Accounts', answer: 'unknown', dismissed: true }).success).toBe(false)
    expect(ProjectAreaStepBody.safeParse({ area: '', answer: 'new', dismissed: true }).success).toBe(false)
  })

  test('names are the same without case, accents or the way they are encoded', () => {
    expect(sameName('Cart', 'cart')).toBe(true)
    expect(sameName('Cart', 'Carts')).toBe(false)
  })
})
