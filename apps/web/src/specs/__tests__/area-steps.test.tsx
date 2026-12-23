/**
 * RPL-4: **Next steps for each area** on the project's home without a browser: the words and skill of each answer, the
 * request a button puts in the agent drawer's box, the rows while a dismissed step can be taken back, and the block as
 * it renders for people who may dismiss a step and people who may not, with long and foreign names.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, PROJECT_AREA_ANSWERS, PROJECT_HOME_LIMITS, type ProjectAreas, type ProjectAreaStep } from '@nexgile/platform-client'
import { REVERSE_ENGINEERING_SOURCE as CATALOGUE_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { AREA_WORDS, areaHref, areaRequest, areaRowKey, areaRows, areasShown, areaStart, REVERSE_ENGINEERING_SOURCE } from '../home/areas'
import { AreaSteps } from '../home/AreaSteps'
import { en, render, textOf } from './fixtures'

const PLACE = { orgSlug: 'acme', projectKey: 'SHP' }
const t = (key: string, values?: Record<string, unknown>) => en(key, values as Record<string, string>)
const step = (name: string, answer: ProjectAreaStep['answer'], more: Partial<ProjectAreaStep> = {}): ProjectAreaStep => ({ name, answer, paths: [], folder: null, listed: false, ...more })
const CATALOGUE = step('Catalogue', 'stays', { paths: ['src/catalog', 'src/search'], folder: { name: 'catalogue', title: 'Catalogue' } })
const CART = step('Cart and checkout', 'replaced', { paths: ['src/checkout'] })
const LOYALTY = step('Loyalty points', 'new')

const block = (areas: ProjectAreas | null, mayDismiss = true) =>
  render(<AreaSteps areas={areas} place={PLACE} mayDismiss={mayDismiss} onStart={() => {}} onChange={() => {}} onDismiss={async () => {}} onRefresh={() => {}} />)

describe('the words', () => {
  test('each answer has its own; only an area that stays chooses a skill, by the source the catalogue ships it under', () => {
    for (const answer of PROJECT_AREA_ANSWERS) for (const key of [AREA_WORDS[answer].label, AREA_WORDS[answer].detail, AREA_WORDS[answer].action, AREA_WORDS[answer].prompt]) expect(en(key)).not.toBe(key)
    expect(PROJECT_AREA_ANSWERS.map(a => AREA_WORDS[a].skill)).toEqual([REVERSE_ENGINEERING_SOURCE, null, null])
    expect(REVERSE_ENGINEERING_SOURCE).toBe(CATALOGUE_SOURCE)
  })

  test('once the old features are listed, the button leads to the parity plans and no longer to the agent', () => {
    const listed = { ...CART, folder: { name: 'cart-and-checkout', title: 'Cart and checkout' }, listed: true }
    expect(areaStart(CART, PLACE)).toEqual({ label: AREA_WORDS.replaced.label, detail: AREA_WORDS.replaced.detail, action: AREA_WORDS.replaced.action, href: null })
    expect(areaStart(listed, PLACE)).toEqual({ label: AREA_WORDS.replaced.label, detail: 'specs.project.areas.listedDetail', action: 'specs.project.areas.listedAction', href: '/o/acme/specs/SHP/parity' })
    const html = block({ steps: [listed], undecided: [] })
    expect(html).toMatch(/<a href="\/o\/acme\/specs\/SHP\/parity"[^>]*aria-label="Compare old and new: Cart and checkout"[^>]*data-area-start=""/)
    expect(textOf(html)).toContain('What the old one does is listed.')
    expect(textOf(html)).not.toContain('List what it does')
    expect(textOf(html)).toContain('Being replaced')
  })

  test("the request names the area, its code and its folder, as far as there are any", () => {
    expect(areaRequest(CATALOGUE, t)).toBe('Write the documents of the area “Catalogue” from its code. Only this area: leave the other ones out.\nIts code is in: src/catalog, src/search\nIts folder in the feature tree is the feature document “catalogue”.')
    expect(areaRequest(CART, t)).toContain('“Cart and checkout” is being replaced. List what the old one does today')
    expect(areaRequest(CART, t)).toEndWith('Decide nothing for me.\nIts code is in: src/checkout')
    expect(areaRequest(LOYALTY, t)).toStartWith('Write the first spec of the new area “Loyalty points” with me.')
    expect(areaRequest(LOYALTY, t)).not.toContain('\n')
    // the longest the server sends still fits in a question
    const longest = step('🛒'.repeat(100), 'replaced', { paths: Array.from({ length: PROJECT_HOME_LIMITS.areaPaths }, (_, i) => `${i}${'p'.repeat(299)}`), folder: { name: 'f'.repeat(64), title: 'F' } })
    expect([...areaRequest(longest, t)].length).toBeLessThan(AGENT_CHAT_LIMITS.messageChars)
  })
})

describe('the rows', () => {
  test('a dismissed step keeps its place until the server shows it again; an area answered again is another step', () => {
    const names = (rows: ReturnType<typeof areaRows>) => rows.map(r => `${r.step.name}${r.dismissed ? ' (dismissed)' : ''}`)
    expect(names(areaRows([CATALOGUE, LOYALTY], [{ step: CART, index: 1 }]))).toEqual(['Catalogue', 'Cart and checkout (dismissed)', 'Loyalty points'])
    expect(names(areaRows([], [{ step: LOYALTY, index: 2 }, { step: CATALOGUE, index: 0 }]))).toEqual(['Catalogue (dismissed)', 'Loyalty points (dismissed)'])
    // shown by the server (another person brought it back, or the write did not go yet): not dismissed, once
    expect(names(areaRows([CATALOGUE, CART], [{ step: CART, index: 1 }]))).toEqual(['Catalogue', 'Cart and checkout'])
    expect(names(areaRows([step('Cart and checkout', 'stays')], [{ step: CART, index: 0 }]))).toEqual(['Cart and checkout (dismissed)', 'Cart and checkout'])
    expect(areaRowKey(CART)).not.toBe(areaRowKey(step('Cart and checkout', 'stays')))
  })

  test('the block shows while an area has a step or is not decided', () => {
    expect(areasShown(null)).toBe(false)
    expect(areasShown({ steps: [], undecided: [] })).toBe(false)
    expect(areasShown({ steps: [CART], undecided: [] })).toBe(true)
    expect(areasShown({ steps: [], undecided: ['Accounts'] })).toBe(true)
    expect(areaHref(CATALOGUE, PLACE)).toBe('/o/acme/specs/SHP/features/catalogue')
    expect(areaHref(LOYALTY, PLACE)).toBeNull()
  })
})

describe('the block', () => {
  test('nothing without areas; each area with its state, code, button and folder; the ones nobody decided about', () => {
    expect(block(null)).toBe('')
    expect(block({ steps: [], undecided: [] })).toBe('')
    const html = block({ steps: [CATALOGUE, CART, LOYALTY], undecided: ['Accounts', 'Payments'] })
    const text = textOf(html)
    for (const words of ['Next steps for each area', 'Change the answers', 'Stays', 'Being replaced', 'New', 'Write its documents', 'List what it does', 'Write its first spec', 'Not decided yet: Accounts and Payments.']) expect(text).toContain(words)
    expect(html).toContain('href="/o/acme/specs/SHP/features/catalogue"')
    expect(html.match(/data-area-row=/g)).toHaveLength(3)
    expect(html.match(/data-area-paths=/g)).toHaveLength(2)
    // each button says which area it is for, starting with the words it shows
    for (const label of ['Write its documents: Catalogue', 'List what it does: Cart and checkout', 'Write its first spec: Loyalty points', 'Dismiss the next step: Catalogue']) expect(html).toContain(`aria-label="${label}"`)
  })

  test('only people who may edit the documents can dismiss a step; undecided areas alone have no list', () => {
    expect(block({ steps: [CART], undecided: [] }, false)).not.toContain('data-area-dismiss')
    expect(block({ steps: [CART], undecided: [] }, false)).toContain('data-area-start')
    const only = block({ steps: [], undecided: ['Accounts'] })
    expect(only).not.toContain('<ul')
    expect(textOf(only)).toContain('Not decided yet: Accounts. Choose “Change the answers” once you know what happens there.')
  })

  test('names are text: markup, i18n syntax, another script and a direction override change nothing around them', () => {
    const html = block({ steps: [step('<b>x</b> {{area}} $t(specs.project.areas.undo)', 'new'), step('سلة \u202Egnp', 'replaced')], undecided: ['<i>y</i>'] })
    expect(html).not.toContain('<b>x')
    expect(html).not.toContain('<i>y')
    expect(textOf(html)).toContain('{{area}} $t(specs.project.areas.undo)')
  })
})
