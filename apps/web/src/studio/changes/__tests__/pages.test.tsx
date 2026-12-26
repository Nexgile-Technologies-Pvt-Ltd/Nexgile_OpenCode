/**
 * What the comparison says (STU-7), as HTML, for answers that a browser test cannot make: a source that the person may not open, an older
 * and an unknown format, more changes than one answer has room for. The rest: apps/web/e2e/studio/changes.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { StudioComparison, StudioSitting, type StudioChange, type StudioVersion } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { studioProblem } from '../../studio-errors'
import { hunksOf } from '../comparison'
import { Lines } from '../InFiles'
import { InWords, talkOf } from '../InWords'
import { SittingRows, VersionRows } from '../VersionList'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
/** The texts that a person reads, without the tags. */
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')

const ID = '01a2a000-0000-7000-8000-000000000001'
const version = (number: number, more: Partial<StudioVersion> = {}): StudioVersion => ({
  version: number, madeBy: 'person', author: { id: ID, name: 'Olivia Owner' }, at: '2026-12-25T10:00:00.000Z', message: '', basedOn: number > 1 ? number - 1 : null, joined: false, restoredFrom: null,
  files: 1, sizeBytes: 1, changedFiles: 1, previous: number > 1 ? number - 1 : null, standsFor: 1, withOthers: false, ...more,
})
const change = (more: Partial<StudioChange> = {}): StudioChange => ({
  key: 'action.title', kind: 'changed', risk: 'neutral', file: 'ontology/actions/a.yaml', part: 'actions', id: 'a', title: 'Book', inside: [], before: 'Old', after: 'New', line: { before: 2, after: 3 }, by: [2], sure: true, touches: 0, ...more,
})
const nobody = { agents: { total: 0, first: [] }, workflows: { total: 0, first: [] }, tests: { total: 0, first: [] } }
/** Checked against the schema of the route, so that no test here shows an answer that the server never gives. */
const answer = (more: Partial<StudioComparison> = {}): StudioComparison => {
  const changes = more.changes ?? [change()]
  const count = (risk: string) => changes.filter((one) => one.risk === risk).length
  return StudioComparison.parse({
    from: 1, to: 2, versions: [version(2), version(1)], changes, total: { riskier: count('riskier'), unclear: count('unclear'), neutral: count('neutral'), safer: count('safer') },
    form: [], unreadable: [], touched: [nobody], format: { before: 'current', after: 'current' }, ...more,
  })
}
const show = (comparison: StudioComparison) => html(<InWords comparison={comparison} talk={talkOf(comparison, (place) => `/x?${new URLSearchParams(Object.entries(place).filter((one): one is [string, string] => Boolean(one[1])))}`)} titles={() => new Map()} />)

describe('a source', () => {
  const quote = (text: string | null) => ({ kind: 'document', ref: 'policy.pdf', place: 'page 3', text })
  const source = (was: string | null, is: string | null) =>
    change({ key: 'entry.source', before: [{ kind: 'document', ref: 'policy.pdf' }], after: [{ kind: 'document', ref: 'policy.pdf', place: 'page 3' }], quotes: { before: [quote(was)], after: [quote(is)] } })
  test('that the person may open: the sentence with both quotes', () => {
    const text = show(answer({ changes: [source('Up to 500 euros.', 'Up to 800 euros.')] }))
    expect(words(text)).toContain('Source before policy.pdf, page 3 Up to 500 euros. Source now policy.pdf, page 3 Up to 800 euros.')
    expect(text).not.toContain('data-quote="closed"')
  })
  test('that they may not open: the sentence is there, and says why there is no quote', () => {
    const text = show(answer({ changes: [source(null, null)] }))
    expect(text).toContain('data-change="entry.source.changed"')
    expect(text.match(/data-quote="closed"/g)).toHaveLength(2)
    expect(text).not.toContain('<blockquote')
    expect(words(text)).toContain('You may not open this source, so its words are not shown.')
  })
})

describe('a sign that nobody sees (#1625)', () => {
  test('stands in a quote, in the names of what uses it, and in the lines of a file', () => {
    const quotes = { before: [], after: [{ kind: 'document', ref: 'pol\u200bicy.pdf', place: 'page 3', text: 'Up to\u202e 800 euros.' }] }
    const touched = { ...nobody, agents: { total: 1, first: [{ id: 'reader', title: 'Read\u00ader' }] } }
    const text = words(show(answer({ changes: [change({ key: 'entry.source', quotes })], touched: [touched] })))
    expect(text).toContain('pol[U+200B]icy.pdf, page 3 Up to[U+202E] 800 euros.')
    expect(text).toContain('Read[U+00AD]er')
    const lines = html(<Lines hunks={hunksOf('a: refund\n# note\n', 'a: re\u200bfund\n# note\u{e0041}\n')} wanted={null} name="a.yaml" />)
    expect(words(lines)).toContain('a: re[U+200B]fund')
    expect(words(lines)).toContain('# note[U+E0041]')
  })

  test('is none in the line end of Windows', () => {
    const lines = html(<Lines hunks={hunksOf('a: 1\r\nb: 2\r\n', 'a: 1\r\nb: 3\r\n')} wanted={null} name="a.yaml" />)
    expect(words(lines)).toContain('b: 3')
    expect(lines).not.toContain('U+')
  })
})

describe('the format', () => {
  test('of an older version is said, and that only changes of people are listed', () => {
    const text = words(show(answer({ format: { before: 'raised', after: 'current' } })))
    expect(text).toContain('Version 1 was written in an older format.')
    expect(text).not.toContain('Version 2 was written')
  })
  test('that this app does not know is a warning', () => {
    const text = show(answer({ changes: [], unreadable: [{ file: 'agent-package.yaml', before: false, after: true }], format: { before: 'current', after: 'unknown' } }))
    expect(words(text)).toContain('Version 2 is written in a format that this app does not know yet.')
    expect(words(text)).toContain('agent-package.yaml (the mistake is in Version 2)')
    expect(text).toContain('role="alert"')
    expect(text).not.toContain('data-equal')
  })
})

test('more changes than one answer has room for: how many there are, and which ones these are', () => {
  const text = words(show(answer({ total: { riskier: 0, unclear: 0, neutral: 3_400, safer: 0 } })))
  expect(text).toContain('These are the first 1 of 3,400 changes.')
  expect(text).toContain('What else changed (3,400)')
})

describe('who made a change', () => {
  const by = (more: Partial<StudioChange>, versions: StudioVersion[]) => words(show(answer({ changes: [change(more)], versions })))
  test('one version, by hand, with the assistant, from Git, by approving, and somebody who has gone', () => {
    expect(by({ by: [2] }, [version(2), version(1)])).toContain('Olivia Owner, by hand, in version 2 on Dec 25, 2026')
    expect(by({ by: [2] }, [version(2, { madeBy: 'assistant' }), version(1)])).toContain('Olivia Owner, with the assistant, in version 2')
    expect(by({ by: [2] }, [version(2, { madeBy: 'git', author: null }), version(1)])).toContain('From your Git repository, in version 2')
    expect(by({ by: [2] }, [version(2, { madeBy: 'review' }), version(1)])).toContain('Olivia Owner, by approving the business map, in version 2')
    expect(by({ by: [2] }, [version(2, { author: null }), version(1)])).toContain('Somebody who is not here any more, by hand, in version 2')
    expect(by({ by: [2] }, [version(2, { author: { id: ID, name: null } }), version(1)])).toContain('Somebody who is not here any more, by hand, in version 2')
  })
  test('several: the newest first, the others behind it; and when nobody knows which one, that is said', () => {
    const versions = [version(4), version(3), version(2), version(1)]
    const sure = by({ by: [4, 3, 2] }, versions)
    expect(sure).toContain('in version 4 on')
    expect(sure).toContain('Changed in 2 versions before that too')
    const unsure = by({ by: [4, 2], sure: false }, versions)
    expect(unsure).toContain('Made in one or more of these 2 versions')
    expect(unsure).not.toContain('before that too')
  })
})

test('what it touches: names with their total, and nothing uses itself', () => {
  const touched = { agents: { total: 1, first: [{ id: 'a', title: 'Reader' }] }, workflows: { total: 1, first: [{ id: 'refund' }] }, tests: { total: 23, first: [{ id: 't1', title: 'Small, and cheap' }, { id: 't2', title: 'Large' }] } }
  const text = words(show(answer({ touched: [touched] })))
  expect(text).toContain('Agent that uses it: “Reader”')
  expect(text).toContain('Workflow that uses it: “refund”')
  expect(text).toContain('Tests that cover it: “Small, and cheap”, “Large”, and 21 more')
  expect(words(show(answer({ changes: [change({ part: 'agents', key: 'agent.title' })], touched: [touched] })))).not.toContain('Agent that uses it')
})

test('text from a file is text, a long one stands below the sentence, and what was cut is said', () => {
  const evil = '<img src=x onerror=alert(1)>'
  const text = show(answer({ changes: [change({ title: evil, after: evil }), change({ key: 'skill.body', part: 'skills', words: [{ kind: 'gap', text: '' }, { kind: 'same', text: 'You ' }, { kind: 'removed', text: 'always' }, { kind: 'added', text: evil }], before: undefined, after: undefined, cut: true })] }))
  expect(text).not.toContain('<img')
  expect(text).toMatch(/<del[^>]*><span class="sr-only">Deleted: <\/span>always<span/)
  expect(text).toMatch(/<ins[^>]*><span class="sr-only">New: <\/span>&lt;img/)
  expect(words(text)).toContain('This is only the beginning. The file has all of it.')
})

test('a change leads to its line, on the side that has it, and one in a workflow to its step', () => {
  const inside = [{ what: 'step', id: 'book', title: 'Book it' }]
  const links = (more: Partial<StudioChange>) => [...show(answer({ changes: [change(more)] })).matchAll(/href="\/x\?([^"]+)"/g)].map(([, query]) => query!.replaceAll('&amp;', '&'))
  expect(links({})).toEqual(['form=files&file=ontology%2Factions%2Fa.yaml&line=3'])
  expect(links({ line: { before: 7 } })).toEqual(['form=files&file=ontology%2Factions%2Fa.yaml&line=7&side=before'])
  expect(links({ line: {} })).toEqual(['form=files&file=ontology%2Factions%2Fa.yaml'])
  expect(links({ part: 'workflows', key: 'step.title', id: 'refund', inside })[1]).toBe('form=picture&workflow=refund&step=book')
  expect(links({ part: 'workflows', key: 'step', kind: 'removed', id: 'refund', inside, before: { kind: 'end' }, after: undefined })[1]).toBe('form=picture&workflow=refund&step=book&side=before')
})

test('the list of versions: joined and restored ones say so, the first is compared with nothing, and the newest has no "since"', () => {
  const text = html(<VersionRows versions={[version(4, { joined: true, basedOn: 2 }), version(3, { restoredFrom: 1 }), version(2), version(1)]} newest={4} pathOf={({ from, to }) => `/${from}-${to}`} />)
  expect(words(text)).toContain('Written on version 2, and joined with what somebody else saved meanwhile.')
  expect(words(text)).toContain('Has the files of version 1 again.')
  expect([...text.matchAll(/href="\/([^"]+)"/g)].map(([, path]) => path)).toEqual(['3-4', '2-3', '1-2', '2-4', 'null-1', '1-4'])
})

test('a version is compared with the one before it that is left, and says how many changes were put together in it', () => {
  const text = html(<VersionRows versions={[version(9, { previous: 2, standsFor: 7 }), version(2)]} newest={10} pathOf={({ from, to }) => `/${from}-${to}`} />)
  expect([...text.matchAll(/href="\/([^"]+)"/g)].map(([, path]) => path)).toEqual(['2-9', '1-2', '2-10'])
  expect(text.match(/data-stands-for/g)).toHaveLength(1)
  expect(words(text)).toContain('7 changes were put together here.')
  const several = html(<VersionRows versions={[version(9, { previous: 2, standsFor: 7, withOthers: true })]} newest={9} pathOf={() => '/'} />)
  expect(words(several)).toContain('7 changes were put together here, also of other people.')
})

describe('the sittings', () => {
  const sitting = (first: number, last: number, more: Partial<StudioSitting> = {}) => StudioSitting.parse({
    last: version(last, { message: `Change ${last}` }), first, before: first > 1 ? first - 1 : null, startedAt: '2026-12-25T09:30:00.000Z', versions: last - first + 1, changes: last - first + 1, marks: [], ...more,
  })
  const rows = (...sittings: StudioSitting[]) => html(<SittingRows sittings={sittings} newest={sittings[0]!.last.version} pathOf={({ from, to }) => `/${from}-${to}`} openWith={() => 'opened'} />)

  test('several changes are one line with its numbers, its time, the last change and one comparison over all of it', () => {
    const text = rows(sitting(9, 308), sitting(1, 8))
    expect(text.match(/<li/g)).toHaveLength(2)
    expect([...text.matchAll(/data-sitting="([^"]+)"/g)].map(([, of]) => of)).toEqual(['9-308', '1-8'])
    expect(words(text)).toContain('Versions 9 to 308 Newest')
    expect(words(text)).toContain('Last change: Change 308 300 changes in one sitting')
    expect([...text.matchAll(/href="\/([^"]+)"/g)].map(([, path]) => path)).toEqual(['8-308', 'null-8', '8-308'])
    expect(text).toContain('aria-label="What changed in versions 9 to 308"')
    // closed: nothing is read before somebody opens it
    expect(text.match(/aria-expanded="false"/g)).toHaveLength(2)
    expect(text).not.toContain('opened')
  })
  test('of which some were put together says all changes, and how many versions are left', () => {
    const text = words(rows(sitting(1, 300, { versions: 40, changes: 300 })))
    expect(text).toContain('300 changes in one sitting')
    expect(text).toContain('Each of its 40 versions')
  })
  test('of one version is that version, also when others were put together in it', () => {
    const alone = rows(sitting(9, 9, { changes: 5, before: 2, marks: ['release'], last: version(9, { previous: 2, standsFor: 5 }) }))
    expect(alone).toContain('data-version="9"')
    expect(alone).not.toContain('data-sitting="')
    expect(words(alone)).toContain('5 changes were put together here.')
    const text = rows(sitting(3, 3), sitting(2, 2, { last: version(2, { restoredFrom: 1 }) }))
    expect(text).not.toContain('data-sitting="')
    expect(text).not.toContain('aria-expanded')
    expect([...text.matchAll(/data-version="(\d+)"/g)].map(([, number]) => number)).toEqual(['3', '2'])
    expect(words(text)).toContain('Has the files of version 1 again.')
  })
  test('say what names them, and that somebody compared one only when nothing else does', () => {
    const named = (...marks: StudioSitting['marks']) => [...rows(sitting(2, 5, { marks }), sitting(1, 1, { marks })).matchAll(/data-named-by="[a-z]+">([^<]+)</g)].map(([, word]) => word)
    expect(named('release', 'tests', 'git', 'comparison')).toEqual(['Release', 'Tested', 'In Git', 'Release', 'Tested', 'In Git'])
    expect(named('comparison')).toEqual(['Compared', 'Compared'])
    expect(named()).toEqual([])
  })
})

test('a version that was put together with others says which one has its changes', () => {
  const problem = studioProblem({ status: 404, code: 'not_found', details: { reason: 'put_together', into: 12 } })
  expect(problem).toMatchObject({ key: 'studio.errors.putTogether', values: { version: 12 } })
  expect(studioProblem({ status: 404, code: 'not_found' }).key).toBe('studio.errors.gone')
})

test('an answer that is too large to compare is no unknown problem', () => {
  expect(studioProblem({ status: 422, code: 'limit_reached', details: { limit: 'comparison', reason: 'too_large' } }).key).toBe('studio.changes.note.tooLarge')
})
