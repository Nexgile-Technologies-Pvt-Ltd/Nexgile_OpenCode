/** CWK-6: what the item says of a label that asks for the agent: it waits and for what, starts, or started nothing and why. */
import { describe, expect, test } from 'bun:test'
import { LABEL_START_MISSING, LABEL_START_REFUSALS, LABEL_START_WAITS, type LabelStart } from '@nexgile/platform-client'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { missingWords, refusalWords, showsLabelStart, waitWords } from '../label-start-model'
import { LabelStartNote } from '../LabelStartNote'
import { before, cloudRun, labelStart, NOW } from './fixtures'

const note = (over: Partial<LabelStart> = {}) => render(<LabelStartNote orgSlug="acme-dev" projectKey="SHOP" start={labelStart(over)} now={NOW} />)
const text = (html: string) => textOf(html).replace(/\s+/g, ' ')
const refused = (over: Partial<LabelStart>) => labelStart({ state: 'refused', waitsFor: null, limit: null, ...over })

describe('when the item says something of its label', () => {
  test('while it waits, until its run is there, and after it started nothing until a run is made', () => {
    expect(showsLabelStart(null, [])).toBe(false)
    expect(showsLabelStart(labelStart(), [])).toBe(true)
    // a person's run on the item while it waits: both are true
    expect(showsLabelStart(labelStart(), [cloudRun()])).toBe(true)
    expect(showsLabelStart(labelStart({ state: 'running' }), [])).toBe(true)
    expect(showsLabelStart(labelStart({ state: 'running', runId: cloudRun().id }), [cloudRun()])).toBe(false)
    for (const state of ['withdrawn', 'ended'] as const) expect(showsLabelStart(labelStart({ state }), [])).toBe(false)
    const start = refused({ refusal: 'not_ready', askedAt: before(5) })
    expect(showsLabelStart(start, [])).toBe(true)
    expect(showsLabelStart(start, [cloudRun({ createdAt: before(9) })])).toBe(true)
    expect(showsLabelStart(start, [cloudRun({ createdAt: before(1) }), cloudRun({ createdAt: before(9) })])).toBe(false)
  })
})

describe('what it waits for', () => {
  test('every reason has a sentence of its own', () => {
    const said = LABEL_START_WAITS.map((waitsFor) => waitWords(labelStart({ waitsFor, limit: null }), en, 'en')[0]!)
    expect(new Set(said).size).toBe(LABEL_START_WAITS.length)
    for (const words of said) expect(words).toMatch(/^[A-Z“].*\.$/)
  })
  test('how much of the limit is used, when it is looked at again, and how many are before it', () => {
    expect(waitWords(labelStart({ waitsFor: 'day_items', limit: { used: 5, max: 5 }, roomAt: '2026-12-29T00:00:00.000Z', before: 1 }), en, 'en')).toEqual([
      '“Build it” has started as many items today as it may.',
      '5 of 5 are used.',
      expect.stringMatching(/^It is looked at again on .*2026.*\.$/),
      '1 item waits before this one.',
    ])
    expect(waitWords(labelStart({ before: 3 }), en, 'en').at(-1)).toBe('3 items wait before this one.')
  })
  test('money is money, and nothing of it for who may not see what runs cost', () => {
    expect(waitWords(labelStart({ waitsFor: 'day_cost', limit: { used: 18, max: 20 } }), en, 'en')[1]).toBe('$18 of $20 are used.')
    expect(waitWords(labelStart({ waitsFor: 'day_cost', limit: null }), en, 'en')).toEqual(['What “Build it” may spend today does not hold one more item.'])
  })
  test('the note: the label, who added it and when, the way to the automation, and how to stop it', () => {
    const html = note()
    expect(html).toContain('data-label-start="waiting" data-label-reason="at_once"')
    expect(text(html)).toContain('“build it” waits for its turn')
    expect(text(html)).toContain('“Build it” builds as many items at once as it may. 2 of 2 are used. It starts by itself when there is room. Take the label off if it should not.')
    expect(text(html)).toContain('Added by Olivia Owner 2 minutes ago')
    expect(html).toContain('href="/o/acme-dev/specs/SHOP/automations/0190a1b2-0000-7000-8000-0000000000e2"')
    expect(html).toContain('aria-live="polite"')
  })
  test('one that somebody paused or turned off does not start by itself', () => {
    for (const waitsFor of ['off', 'paused', 'org_paused'] as const) {
      expect(text(note({ waitsFor, limit: null }))).not.toContain('starts by itself')
      expect(text(note({ waitsFor, limit: null }))).toContain('Take the label off if it should not start.')
    }
  })
  test('a label that was just taken up: the agent starts', () => {
    const said = text(note({ state: 'running', waitsFor: null, limit: null }))
    expect(said).toContain('“build it”: the agent starts')
    expect(said).not.toContain('Take the label off')
  })
})

describe('why nothing started', () => {
  test('every refusal and everything that may be missing has words of its own', () => {
    const said = LABEL_START_REFUSALS.map((refusal) => refusalWords(refused({ refusal, askedIn: 'jira_cloud' }), en))
    expect(new Set(said).size).toBe(LABEL_START_REFUSALS.length)
    const lacks = missingWords(refused({ missing: LABEL_START_MISSING.map((what) => ({ what, names: ['SHOP-9'] })) }), en)
    expect(new Set(lacks.map((m) => m.words)).size).toBe(LABEL_START_MISSING.length)
    for (const words of [...said, ...lacks.map((m) => m.words)]) {
      expect(words).toMatch(/^[A-Z].*[.:]$/)
      expect(words).not.toContain('specs.')
    }
  })
  test('who may: the roles and the people, as one sentence', () => {
    const may = (mayStart: LabelStart['mayStart']) => refusalWords(refused({ refusal: 'not_allowed', mayStart }), en)
    expect(may({ roles: ['owner', 'admin'], people: ['Eddie Editor'] })).toBe('Only the owners, the admins, or Eddie Editor of this project may start the agent with it.')
    expect(may({ roles: ['owner'], people: [] })).toBe('Only the owners of this project may start the agent with it.')
    // the automation starts nothing with this label any more
    expect(may(null)).toBe('Nobody may start the agent with it any more.')
    expect(may({ roles: [], people: [] })).toBe('Nobody may start the agent with it any more.')
    const html = note(refused({ refusal: 'not_allowed', mayStart: { roles: ['owner'], people: [] } }))
    expect(text(html)).toContain('“build it” started nothing')
    // whoever may not start it gains nothing by adding it again
    expect(text(html)).not.toContain('Add it when')
  })
  test('what is missing, each with what to do, and how to try again', () => {
    const html = note(refused({ refusal: 'not_ready', missing: [{ what: 'criteria', names: [] }, { what: 'waits_for', names: ['SHOP-1', 'SHOP-3'] }] }))
    expect([...html.matchAll(/data-label-missing="(\w+)"/g)].map((m) => m[1])).toEqual(['criteria', 'waits_for'])
    expect(text(html)).toContain('Nothing says when it is done. Write at least one line under “Done when”.')
    expect(text(html)).toContain('It waits for SHOP-1 and SHOP-3, which are not done.')
    expect(text(html)).toContain('The label is off again. Add it when this is settled.')
    expect(missingWords(refused({ missing: [{ what: 'waits_for', names: ['SHOP-1'] }] }), en)[0]!.words).toBe('It waits for SHOP-1, which is not done.')
  })
  test('a label of a ticket is taken off there; an account that nobody is linked to has no name here', () => {
    const said = text(note(refused({ refusal: 'not_linked', askedIn: 'github_issues', askedBy: null })))
    expect(said).toContain('The account in GitHub that added it belongs to nobody here.')
    expect(said).toContain('To try again, take the label off there and add it once more.')
    expect(said).toContain('Added 2 minutes ago')
  })
  test('what a person wrote is text: a label and names with tags', () => {
    const html = note(refused({ label: '<b>x</b>', refusal: 'not_allowed', mayStart: { roles: [], people: ['<img src=x>'] }, automationName: '"><script>' }))
    expect(html).not.toContain('<b>x</b>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script>')
  })
})
