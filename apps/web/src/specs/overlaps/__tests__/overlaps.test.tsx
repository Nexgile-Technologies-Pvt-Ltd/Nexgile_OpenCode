/**
 * IMP-6 in the web app: the line on top of a spec that another open spec changes the same, the dialog of **We have
 * agreed** and what the Approve dialog names, rendered with `react-dom/server` and the real English strings. Agreeing
 * itself runs in the browser (`e2e/specs/specs-overlaps.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, SpecOverlap } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { specsNotificationLink } from '../../notification-links'
import { openConflicts, overlapProblem } from '../model'
import { OverlapsApproveView } from '../OverlapsApproveNotice'
import { SharedParts } from '../SharedParts'
import { OverlapsView } from '../SpecOverlaps'

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const PLACE = { orgSlug: 'acme', projectKey: 'ORD' }
const noop = () => {}

const RULE: SpecOverlap['rules'][number] = {
  id: id(20),
  ref: 'REQ-REF-001',
  text: 'Refunds are paid within 5 days.',
  feature: { name: 'refunds', title: 'Refunds' },
  verdict: 'contradict',
  mine: [{ criterionId: '1.1', action: 'change', wording: 'within 14 days' }],
  theirs: [{ criterionId: '2.3', action: 'replace', wording: 'within 30 days' }],
}

/** A conflict with Dana's spec, checked by the wire's own schema. */
function overlap(o: Partial<SpecOverlap> = {}): SpecOverlap {
  return SpecOverlap.parse({
    id: id(1),
    level: 'conflict',
    other: { id: id(2), slug: 'slow-refunds', title: 'Slow {{refunds}} <b>now</b>', project: null, createdBy: id(3), createdByName: 'Dana Owner', phase: 'design' },
    rules: [RULE],
    features: [{ name: 'refunds', title: 'Refunds' }],
    files: [],
    counts: { rules: 1, features: 1, files: 0 },
    key: 'a'.repeat(64),
    agreement: null,
    ...o,
  })
}
const area = (o: Partial<SpecOverlap> = {}) => overlap({ level: 'area', rules: [], counts: { rules: 0, features: 1, files: 0 }, ...o })
const agreement = (current = true): SpecOverlap['agreement'] => ({ at: '2026-12-20T10:00:00.000Z', by: id(3), byName: 'Dana Owner', how: 'We go first.\nThey follow.', current })
const view = (items: SpecOverlap[], mayEdit = true, total = items.length) => render(<OverlapsView items={items} total={total} place={PLACE} mayEdit={mayEdit} onAgree={noop} />)

describe('the line on top of a spec', () => {
  test('names the other spec, who made it and where it stands, and what the wordings say about each other', () => {
    const html = view([overlap()])
    const text = textOf(html)
    expect(text).toContain('Other open specs change the same')
    expect(text).toContain('They contradict each other')
    expect(text).toContain('Also changed by Slow {{refunds}} <b>now</b> (Dana Owner, in Design)')
    expect(html).toContain('href="/o/acme/specs/ORD/s/slow-refunds"')
    // nobody's words are read as markup
    expect(html).not.toContain('<b>')
    expect(text).toContain('We have agreed')
    for (const [verdict, words] of [['differ', 'They differ'], ['agree', 'They ask for the same']] as const) expect(textOf(view([overlap({ rules: [{ ...RULE, verdict }] })]))).toContain(words)
    expect(textOf(view([area()]))).toContain('Shared area')
  })

  test('is not there without another spec, and a Viewer gets no button', () => {
    expect(view([])).toBe('')
    expect(view([overlap()], false)).not.toContain('data-overlap-agree=')
  })

  test('says where a spec of another project is, and does not name one the person may not see', () => {
    const { other } = overlap()
    const there = overlap({ other: { ...other!, project: { key: 'CUS', name: 'Customers' }, createdByName: null, phase: 'approved' } })
    expect(textOf(view([there]))).toContain('of Customers (Someone, all documents approved)')
    expect(textOf(view([overlap({ other: { ...other!, phase: 'quick' } })]))).toContain('Quick Spec)')
    expect(view([there])).toContain('href="/o/acme/specs/CUS/s/slow-refunds"')
    const html = view([area({ other: null, files: ['src/refunds.ts'], features: [], counts: { rules: 0, features: 0, files: 1 } })])
    expect(textOf(html)).toContain('Also changed by a spec of another project')
    expect(textOf(html)).toContain('You may not see that project, so its Admins were asked to get in touch.')
    expect(html).not.toContain('data-overlap-agree=')
    expect(html).not.toContain('href=')
  })

  test('shows three, then all on request; those agreed on wait below', () => {
    const items = [1, 2, 3, 4, 5].map(n => overlap({ id: id(100 + n) }))
    const html = view([...items, overlap({ id: id(9), agreement: agreement() })], true, 80)
    expect(html.split('data-overlap="').length - 1).toBe(4)
    expect(textOf(html)).toContain('Show all (5)')
    expect(textOf(html)).toContain('1 agreed')
    expect(textOf(html)).toContain('Agreed (Dana Owner, Dec 20, 2026): We go first.')
  })

  test('an agreement whose wording changed is open again and says so; without the other spec only that there was one', () => {
    const text = textOf(view([overlap({ agreement: agreement(false) })]))
    expect(text).toContain('A wording changed after this was agreed (Dana Owner, Dec 20, 2026): We go first.')
    expect(text).toContain('Other open specs change the same')
    expect(textOf(view([overlap({ agreement: agreement() })]))).toContain('Agreed with other open specs')
    expect(textOf(view([area({ other: null, agreement: { ...agreement()!, by: null, byName: null, how: null } })]))).toContain('This was agreed on Dec 20, 2026.')
  })
})

test('what they share: the rules with both wordings, the features and files, and how many more', () => {
  const text = textOf(render(<SharedParts overlap={overlap({ files: ['src/a.ts', 'src/b.ts'], counts: { rules: 3, features: 1, files: 25 } })} />))
  expect(text).toContain('They contradict each other: REQ-REF-001 Refunds are paid within 5 days. (rule of Refunds)')
  expect(text).toContain('1.1 changes it: within 14 days')
  expect(text).toContain('2.3 replaces it: within 30 days')
  expect(text).toContain('and 2 more')
  expect(text).toContain('Same feature: Refunds')
  expect(text).toContain('src/b.ts')
  expect(text).toContain('and 23 more')
})

test('the Approve dialog names the conflicts nobody agreed on, and no shared area', () => {
  const items = [overlap(), overlap({ id: id(5), other: null }), overlap({ id: id(6), agreement: agreement() }), overlap({ id: id(7), agreement: agreement(false) }), area({ id: id(8) })]
  expect(openConflicts(items).map(o => o.id)).toEqual([id(1), id(5), id(7)])
  const text = textOf(render(<OverlapsApproveView items={items} />))
  expect(text).toContain('3 other open specs change the same rule, and nobody said yet what was agreed:')
  expect(text).toContain('a spec of another project (They contradict each other)')
  expect(render(<OverlapsApproveView items={[area()]} />)).toBe('')
})

test('a wording that changed meanwhile has its own sentence; other failures the usual ones', () => {
  const refused = (code: string, details: Record<string, unknown>, status: number) => new PlatformApiError({ status, code: code as never, message: 'no', details } as never)
  expect(overlapProblem(refused('conflict', { reason: 'wording_changed' }, 409))).toEqual({ key: 'specs.overlaps.agree.wordingChanged', stale: true })
  expect(overlapProblem(refused('forbidden', {}, 403))).toMatchObject({ notAllowed: true })
  expect(en('specs.overlaps.agree.wordingChanged')).toContain('changed meanwhile')
})

test('a notice opens the recipient’s own spec', () => {
  for (const type of ['conflict', 'area', 'reworded', 'asked']) {
    expect(specsNotificationLink({ type: `specs.overlap.${type}`, payload: { projectId: id(4), projectKey: 'ORD', specSlug: 'fast-refunds', others: 1 } } as never, { slug: 'acme' })).toBe('/o/acme/specs/ORD/s/fast-refunds')
  }
})
