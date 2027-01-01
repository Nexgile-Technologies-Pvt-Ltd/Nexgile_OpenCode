/** SOU-1: what the page of a long run says of what it read beside the code, and of what is only on paper. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { RecoveryNotRead, RecoveryPromise, RecoveryRun, RecoverySourceFile, RecoverySources } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { EDDIE, OLIVIA, uid } from '../../parity/__tests__/fixtures'
import { useStateText } from '../RunView'
import { OnlyOnPaper, WhatIRead } from '../SourcesRead'
import { factsOfFile, fromWords, NOT_READ_KEYS, repositoriesRead, sortedSources, sourcesMark } from '../sources-model'
import { area, BANK, done, repository, run, SHOP } from './fixtures'

const NOW = Date.parse('2026-12-22T09:00:00Z')
const EVIL = '<img src=x onerror=alert(1)>'
const AT = { orgSlug: 'acme', projectKey: 'SHOP' }
const file = (n: number, over: Partial<RecoverySourceFile> = {}): RecoverySourceFile => ({ id: uid(700 + n), name: `File ${n}.pdf`, kind: 'document', day: '2023-05-04', dated: true, pages: 24, seconds: null, counts: 'working', state: 'read', why: null, chapters: null, ...over })
const left = (n: number, why: RecoveryNotRead, over: Partial<RecoverySourceFile> = {}) => file(n, { state: 'not_read', why, ...over })
const promise = (n: number, over: Partial<RecoveryPromise> = {}): RecoveryPromise => ({ id: uid(800 + n), says: `Promise ${n}.`, quote: `The words ${n}.`, file: { id: uid(701), name: 'Handbook.pdf', version: 2, headings: ['Shop', 'Gift cards'] }, ticket: null, area: 'src/orders', ...over })
const sources = (over: Partial<RecoverySources> = {}): RecoverySources => ({ written: [], files: [], moreFiles: 0, closed: { files: 0, read: 0 }, tickets: [], onPaper: [], moreOnPaper: 0, closedOnPaper: 0, ...over })

const AREAS = [done(1, { files: 30 }), done(2, { files: 20 }), area(3, { files: 10, state: 'left_out' })]
const card = (over: Partial<RecoverySources>, r: Partial<RecoveryRun> = {}, mayAdd = true, areas = AREAS) => render(createElement(WhatIRead, { run: run({ withSources: true, ...r }), areas, sources: sources(over), at: AT, mayAdd }))
const paper = (over: Partial<RecoverySources>, r: Partial<RecoveryRun> = {}) => render(createElement(OnlyOnPaper, { run: run({ withSources: true, ...r }), sources: sources(over), at: AT }))
const counted = (html: string, what: string) => (html.match(new RegExp(what, 'g')) ?? []).length

describe('what I read', () => {
  test('the code, the files and the tickets, each with what it is', () => {
    const html = card({
      files: [file(1, { name: 'Shop handbook' }), file(2, { name: 'Interview, customer service', kind: 'recording', pages: null, seconds: 18 * 60 + 10 }), file(3, { name: 'Prices.xlsx', kind: 'table', pages: null, day: '2023-01-02', dated: false, state: 'partly', chapters: { all: 12, read: 5 } })],
      tickets: [{ id: uid(900), kind: 'jira_cloud', key: 'SHOP', name: 'Shop', tickets: 212, read: 14 }],
    })
    const text = textOf(html)
    expect(text).toContain('What I read')
    expect(text).toMatch(/shop, 50 files ?all read/)
    expect(text).toMatch(/Shop handbook ?2023, 24 pages/)
    expect(text).toMatch(/Interview, customer service ?2023, 18 min/)
    expect(text).toMatch(/Prices\.xlsx ?changed 2023, 5 of 12 chapters read/)
    expect(text).toMatch(/Jira, 212 tickets ?open and done, 14 read in full/)
    expect(html).toContain(`href="/o/acme/specs/SHOP/knowledge/${uid(701)}"`)
    expect(text).toContain('Add a source')
  })

  test('WLK-1: of a product without code, what people wrote for it in the project stands first, and Knowledge is then not said to be empty', () => {
    const html = card({ written: [{ kind: 'page', name: 'Problem and goals' }, { kind: 'description', name: 'Description' }, { kind: 'answers', name: 'Answers in Get started' }], files: [file(1, { name: 'Brief.pdf' })] }, { isNew: true, repositories: [] }, true, [])
    const text = textOf(html)
    expect(text).toMatch(/Page “Problem and goals”.*Brief\.pdf/)
    expect(counted(html, 'data-source-written=')).toBe(3)
    expect(card({ written: [{ kind: 'page', name: 'Users' }] }, { isNew: true, repositories: [] }, true, [])).not.toContain('data-sources-none')
  })

  test('two trackers of one kind are told apart by their keys, and who may not add a file has no button', () => {
    const jira = (n: number, key: string) => ({ id: uid(900 + n), kind: 'jira_cloud' as const, key, name: key, tickets: 1, read: 0 })
    const text = textOf(card({ tickets: [jira(1, 'SHOP'), { ...jira(2, 'BANK'), kind: 'jira_datacenter' }, { ...jira(3, 'x'), kind: 'azure_devops' }] }, {}, false))
    expect(text).toContain('Jira SHOP, 1 ticket')
    expect(text).toContain('Jira BANK, 1 ticket')
    expect(text).toContain('Azure DevOps, 1 ticket')
    expect(text).not.toContain('Add a source')
  })

  test('before the start it says what will be read, and nothing of how much', () => {
    const planned = { state: 'planned', startedAt: null, startedBy: null } as const
    const text = textOf(card({ files: [left(1, 'waiting')], tickets: [{ id: uid(900), kind: 'jira_cloud', key: 'S', name: 'S', tickets: 3, read: 0 }], closed: { files: 2, read: 0 } }, planned, true, [area(1, { files: 7 })]))
    expect(text).toContain('What I will read')
    expect(text).toMatch(/shop, 7 files/)
    expect(text).not.toMatch(/all read|of 7 read|not read|read in full|The run read/)
    expect(text).toContain('2 files in Knowledge are closed to you.')
    // what the person left out is not among them
    const html = card({ files: [left(1, 'waiting'), left(2, 'left_out')] }, planned)
    expect(textOf(html.slice(0, html.indexOf('data-sources-not-read')))).not.toContain('File 2.pdf')
    expect(textOf(html)).toMatch(/1 file will not be read, and why ?File 2\.pdf ?It is left out of this run\./)
  })

  test('while it runs a file that nobody came to waits in the list, not among those that were left', () => {
    const html = card({ files: [file(1), left(2, 'waiting')] }, {}, true, [done(1, { files: 30 }), area(2, { files: 20 })])
    expect(textOf(html)).toMatch(/File 2\.pdf ?2023, 24 pages, not read yet/)
    expect(textOf(html)).toMatch(/shop, 50 files ?30 of 50 read/)
    expect(html).not.toContain('data-sources-not-read')
  })

  test('why a file was not read, in a sentence for each reason', () => {
    const whys = (Object.keys(NOT_READ_KEYS) as RecoveryNotRead[]).filter((why) => why !== 'waiting')
    const html = card({ files: whys.map((why, i) => left(i, why, { name: `${why}.md` })) }, { state: 'done' })
    expect(html).toContain(`data-sources-not-read="${whys.length}"`)
    expect(textOf(html)).toContain(`${whys.length} files were not read, and why`)
    for (const why of whys) expect(textOf(html)).toContain(why === 'not_theirs' ? 'The run works for Eddie Editor, who may not open it.' : en(NOT_READ_KEYS[why]))
    // before somebody starts it, it is the one who planned it
    expect(textOf(card({ files: [left(1, 'not_theirs')] }, { startedBy: null, createdBy: OLIVIA }))).toContain('The run works for Olivia Owner')
    expect(textOf(card({ files: [left(1, 'not_theirs')] }, { startedBy: null, createdBy: null }))).toContain(en('specs.workItems.formerMember'))
  })

  test('a draft is said to be one; what is closed is a number without a name; the rest is counted', () => {
    const text = textOf(card({ files: [file(1, { counts: 'draft' })], closed: { files: 3, read: 1 }, moreFiles: 2_801 }))
    expect(text).toMatch(/File 1\.pdf ?a draft, 2023, 24 pages/)
    expect(text).toContain('3 files in Knowledge are closed to you. The run read 1 of them.')
    expect(text).toContain('2,801 more files in Knowledge are not listed here.')
    expect(textOf(card({ closed: { files: 1, read: 0 } }))).toContain('1 file in Knowledge is closed to you. The run read none of them.')
  })

  test('a long list is cut, with a button for all of it', () => {
    const html = card({ files: Array.from({ length: 30 }, (_, i) => file(i)) })
    expect(counted(html, 'data-source-file=')).toBe(8)
    expect(textOf(html)).toContain('Show all 30')
  })

  test('without a file and a ticket it says what to add', () => {
    expect(textOf(card({}))).toContain('Add a handbook, an interview or your tickets')
    expect(card({ closed: { files: 1, read: 0 } })).not.toContain('data-sources-none')
  })

  test('the name of a file is text', () => {
    expect(card({ files: [file(1, { name: EVIL }), left(2, 'kept', { name: EVIL })] })).not.toContain('<img')
  })
})

describe('only on paper', () => {
  test('each promise with its words, and the file opens at them', () => {
    const html = paper({ onPaper: [promise(1), promise(2, { file: null, ticket: { key: 'SHOP-9', comment: 2, url: 'https://acme.atlassian.test/browse/SHOP-9' }, area: null })], closedOnPaper: 1, moreOnPaper: 4 })
    const text = textOf(html)
    expect(html).toContain('data-recovery-on-paper="7"')
    expect(text).toContain('Promise 1.')
    expect(text).toContain('The words 1.')
    expect(text).toContain('Handbook.pdf · Gift cards')
    expect(html).toContain(`href="/o/acme/specs/SHOP/knowledge/${uid(701)}?version=2&amp;passage=${uid(801)}"`)
    expect(text).toContain('SHOP-9, comment 2')
    expect(html).toContain('href="https://acme.atlassian.test/browse/SHOP-9"')
    expect(text).toContain('Found while reading src/orders')
    expect(text).toContain('4 more are not listed here.')
    expect(text).toContain('1 more stands in a file that you may not open.')
  })

  test('nothing is said of an empty list until the run has ended, and nothing at all where there was nothing to read', () => {
    expect(paper({ files: [file(1)] })).toBe('')
    expect(textOf(paper({ files: [file(1)] }, { state: 'done' }))).toContain('found nothing that is promised and that no code does')
    expect(paper({}, { state: 'done' })).toBe('')
    expect(paper({ files: [file(1)] }, { state: 'stopped', startedAt: null })).toBe('')
  })

  test('what an agent and a file wrote is text, and a long list is cut', () => {
    const html = paper({ onPaper: Array.from({ length: 12 }, (_, i) => promise(i, { says: EVIL, quote: EVIL, file: { id: uid(1), name: EVIL, version: null, headings: [EVIL] } })) })
    expect(html).not.toContain('<img')
    expect(counted(html, 'data-promise=')).toBe(10)
    expect(textOf(html)).toContain('Show all 12')
  })
})

describe('the words', () => {
  test('a year, or the month in this one, whatever the time zone of the reader', () => {
    expect([fromWords('2023-12-31', NOW), fromWords('2026-01-01', NOW), fromWords('2027-02-01', NOW)]).toEqual(['2023', 'January 2026', 'February 2027'])
    expect(factsOfFile(file(1, { pages: 1, seconds: 10 }), { started: true, now: NOW })).toEqual(['2023', { key: 'specs.recovery.sources.minutes', values: { count: 1 } }])
  })

  test('a repository without an area, and one that could not be listed, are not said to be read', () => {
    const r = run({ repositories: [repository(), repository({ ...BANK, files: 9 }), repository({ id: uid(52), fullName: 'acme/gone', error: 'reading_files' })] })
    expect(repositoriesRead(r, [done(1), area(2), area(3, { repository: BANK, state: 'left_out' })])).toEqual([{ id: SHOP.id, name: 'shop', files: 40, read: 20 }])
  })

  test('a run that writes only pages of the design about a repository read all of its code, not 0 files', () => {
    const page = { kind: 'part' as const, name: 'orders-part', documentId: null, suggested: 0 }
    const r = run({ repositories: [repository({ files: 16 })] })
    expect(repositoriesRead(r, [done(1, { files: 0, page }), area(2, { files: 0, page })])).toEqual([{ id: SHOP.id, name: 'shop', files: 16, read: 16 }])
  })

  test('files that were left are told from those that the run still comes to', () => {
    const { read, notRead } = sortedSources([file(1), left(2, 'waiting'), left(3, 'ended'), file(4, { state: 'partly' })])
    expect([read.map((f) => f.name), notRead.map((f) => f.name)]).toEqual([['File 1.pdf', 'File 2.pdf', 'File 4.pdf'], ['File 3.pdf']])
  })

  test('the list is read again when an area ends, when the run changes its state, and when the last answer reads the rest', () => {
    const marks = [run(), run({ areasMark: '2' }), run({ state: 'done' }), run({ readsRest: true })].map(sourcesMark)
    expect(new Set(marks).size).toBe(4)
  })

  test('the run says that it reads the rest', () => {
    const over = { waiting: 0, running: 0, done: 6, failed: 0, left_out: 0 }
    const said = (r: Partial<RecoveryRun>) => textOf(render(createElement(function State() {
      return createElement('p', null, useStateText(EDDIE.id)(run({ areas: over, ...r })))
    })))
    expect(said({ readsRest: true })).toBe(en('specs.recovery.now.readsRest'))
    expect(said({})).toBe(en('specs.recovery.now.comparing'))
  })
})
