/**
 * **Mark as do not touch** (MAP-5) without a browser: what a passage of a design says of itself, where the form is offered, and what "it must
 * stay" at a difference sends. The form and its three ways in are pressed in `e2e/specs/specs-mark-do-not-touch.e2e.ts`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { DecideDifferenceBody, DocumentLink, OPEN_POINT_LIMITS, type RequirementSourceCode } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { bodyOfStays, faultsOfStays, NOT_SAID, StaysFields } from '../../differences/MustStay'
import type { SpecDocumentContext } from '../../editor/registries'
import { CodeLines } from '../../sources/CodeLines'
import { MarkButton } from '../MarkButton'
import { askToMark, mayMarkIn, offerMarking } from '../marking'
import { filesOf, marksPassages, passageToMark, titleOf } from '../passage'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const PROJECT = id(3)
const undo: Array<() => void> = []
const offer = (projectId = PROJECT) => void undo.push(offerMarking(projectId))
afterEach(() => {
  for (const one of undo.splice(0)) one()
  askToMark(null)
})

const link = (href: string, over: Partial<DocumentLink> = {}): DocumentLink =>
  DocumentLink.parse({ id: id(href.length), kind: 'code', href, targetPath: href.replace(/^\/|\/$|#.*$/g, ''), targetDocumentId: null, lineFrom: null, lineTo: null, status: 'ok', checkedCommitSha: null, checkedAt: null, ...over })
const ctx = (over: Partial<SpecDocumentContext> = {}): SpecDocumentContext => ({ orgId: id(9), projectId: PROJECT, specId: null, documentId: id(5), kind: 'system_design', editor: null, selection: { from: 1, to: 9, text: 'The clearing job runs at 03:10.\nAt midnight the old list is loaded.' }, allowed: [], mode: 'viewing', ...over })

describe('a passage of a design', () => {
  test('its first line is the name, cut between two words where it is too long', () => {
    expect(titleOf('  The  clearing\tjob \n runs at 03:10')).toBe('The clearing job')
    expect(titleOf('')).toBe('')
    const long = titleOf('wombat '.repeat(80))
    expect([...long].length).toBeLessThanOrEqual(OPEN_POINT_LIMITS.titleChars)
    expect(long).toEndWith('wombat…')
    // one word without a space, of letters that are two units each
    const one = titleOf('𝒲'.repeat(400))
    expect([...one]).toHaveLength(OPEN_POINT_LIMITS.titleChars)
    expect(one).toEndWith('𝒲…')
  })

  test('the files that it links, each once: no folder, no document, nothing that is not there', () => {
    const files = filesOf([
      link('/services/clearing.ts#L2-L4', { targetPath: 'services/clearing.ts', lineFrom: 2, lineTo: 4 }),
      link('/services/clearing.ts#L2-L4', { targetPath: 'services/clearing.ts', lineFrom: 2, lineTo: 4 }),
      link('#[[file:acme/other//src/a.ts]]', { targetPath: 'src/a.ts', repository: { name: 'acme/other', id: null } }),
      link('/services/'),
      link('#[[folder:services]]', { targetPath: 'services' }),
      link('/gone.ts', { status: 'missing' }),
      link('https://example.test', { kind: 'external', targetPath: null }),
      link('/docs/design.md', { kind: 'document' }),
    ])
    expect(files).toEqual([{ path: 'services/clearing.ts', lineFrom: 2, lineTo: 4 }, { path: 'src/a.ts', repository: 'acme/other', lineFrom: null, lineTo: null }])
    expect(filesOf(Array.from({ length: 30 }, (_, i) => link(`/a${i}.ts`)))).toHaveLength(OPEN_POINT_LIMITS.codePlaces)
  })

  test('is marked with its document; without a selection there is nothing to mark', () => {
    expect(passageToMark(ctx())).toMatchObject({ title: 'The clearing job runs at 03:10.', places: [], documentId: id(5) })
    expect(passageToMark(ctx({ selection: null }))).toBeNull()
  })

  test('is offered in a design only, where the page has the form for its project', () => {
    expect(marksPassages(ctx())).toBe(false)
    offer()
    expect(marksPassages(ctx())).toBe(true)
    expect(marksPassages(ctx({ kind: 'design', specId: id(8) }))).toBe(true)
    for (const over of [{ kind: 'requirements' }, { kind: 'feature' }, { shared: true }, { guest: true }, { part: true }, { projectId: id(4) }] as Array<Partial<SpecDocumentContext>>) expect([over, marksPassages(ctx(over))]).toEqual([over, false])
  })
})

describe('where it is offered', () => {
  test('until the page goes; the next page may have offered its own by then', () => {
    const first = offerMarking(PROJECT)
    const second = offerMarking(id(4))
    first()
    expect([mayMarkIn(PROJECT), mayMarkIn(id(4))]).toEqual([false, true])
    second()
    expect(mayMarkIn(id(4))).toBe(false)
  })

  test('without a form there is no button', () => {
    expect(render(<MarkButton place={{ path: 'a.ts' }} />)).toBe('')
  })
})

test('lines of code draw as before where nobody may mark them', () => {
  const code = { repository: 'acme/shop', path: 'a.ts', lineFrom: 1, lineTo: 2, commit: 'abcdef0123', text: 'a\nb', url: null, state: 'checked', changedAt: null, commitGone: false, now: null, routine: null, part: null, test: null } as unknown as RequirementSourceCode
  expect(render(<CodeLines code={code} onStillRight={null} busy={false} />)).not.toContain('data-mark-this')
})

describe('it must stay, at a difference', () => {
  const SOON = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
  const said = { is: true, title: '  Baskets are   kept for 60 days ', reliedOnBy: ' Their letters ', until: SOON }
  test('what is sent is what the platform takes', () => {
    const answer = (stays: typeof said) => ({ answer: 'not_a_difference', reason: 'x', version: 1, mustStay: bodyOfStays(stays) })
    expect(bodyOfStays(said)).toEqual({ title: 'Baskets are kept for 60 days', reliedOnBy: 'Their letters', until: SOON })
    expect(bodyOfStays({ ...said, reliedOnBy: ' ', until: '' })).toEqual({ title: 'Baskets are kept for 60 days' })
    for (const stays of [said, { ...said, reliedOnBy: '', until: '' }]) expect(DecideDifferenceBody.safeParse(answer(stays)).success).toBe(true)
  })

  test('what is wrong is said at its field', () => {
    expect(faultsOfStays(said, t)).toBeNull()
    expect(faultsOfStays(NOT_SAID, t)).toEqual({ title: 'Write what must stay.' })
    expect(faultsOfStays({ is: true, title: 'x'.repeat(OPEN_POINT_LIMITS.titleChars + 1), reliedOnBy: 'x'.repeat(OPEN_POINT_LIMITS.reliedOnByChars + 1), until: '2020-01-01' }, t)).toEqual({ title: expect.stringContaining('300'), reliedOnBy: expect.stringContaining(String(OPEN_POINT_LIMITS.reliedOnByChars)), until: expect.any(String) })
    expect(faultsOfStays({ ...said, until: '2099-01-31' }, t)).toEqual({ until: 'Choose a day in the next five years.' })
    const html = render(<StaysFields stays={{ ...NOT_SAID, is: true }} faults={{ title: 'Write what must stay.' }} isLocked={false} t={t} onChange={() => {}} />)
    expect(textOf(html)).toContain('Write what must stay.')
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(1)
  })

  test('its fields are there once somebody says so', () => {
    const html = render(<StaysFields stays={NOT_SAID} faults={null} isLocked={false} t={t} onChange={() => {}} />)
    expect(textOf(html)).toBe('The code must stay as it is: do not touch Whoever changes this code later, a person or an agent, reads your reason first.')
    expect(html).not.toContain('data-difference-stays-fields')
  })
})
