/**
 * KNW-1: what the new Knowledge page says of a file: the symbol of its kind, its one sign, the line of facts and the state beside its name;
 * how far an upload is. The tree itself is in `tree-model.test.ts` and `tree-store.test.ts`, pages inside pages in `pages-model.test.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { AudioLines, Clock, Cloud, CloudAlert, FileText, Folder, FolderOpen, Image, KeyRound, LoaderCircle, Mail, Presentation, Sheet, TriangleAlert, UserSearch } from 'lucide-react'
import type { KnowledgeFile, KnowledgeFileNeed, KnowledgeFolder, KnowledgeSource, KnowledgeTreeItem } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { placeOf } from '../../components/SpecsPageBoundary'
import { fileFact, fileState, kindWords, readingLine } from '../file-facts'
import { AboutKnowledge, isKnowledgeEmpty, KnowledgeFolderPage, type KnowledgeWhere } from '../KnowledgeMiddle'
import { KnowledgeFileView, type KnowledgeFileViewProps } from '../KnowledgeFileView'
import type { AddEntry, AddLineState } from '../adding/line'
import { KnowledgeStrip, type KnowledgeStripProps } from '../KnowledgeStrip'
import { kindIcon, knowledgeLook, NEEDS, sourceSaid } from '../tree-look'
import type { KnowledgeRow, TreeLevel } from '../tree-model'

const aFile = (over: object = {}): KnowledgeFile =>
  ({
    id: 'f', projectId: 'p', name: 'rate-limits.pdf', kind: 'file', status: 'ready', currentVersion: 2, contentType: 'application/pdf', sizeBytes: 2.4 * 1024 * 1024, refused: null, failedReason: null,
    updatedAt: '2026-12-03T11:00:00.000Z', documentId: null, folderId: null, source: null, readingReport: [], pictures: 0, languages: [], language: null,
    documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null, personalData: null, replacedBy: null, reading: null, attachedTo: null, attachedFiles: 0, ...over,
  }) as unknown as KnowledgeFile
const item = (over: Partial<KnowledgeTreeItem> = {}): KnowledgeTreeItem => ({ kind: 'file', fileId: 'f', folderId: null, documentId: null, name: 'a.pdf', contentType: 'application/pdf', status: 'ready', below: 0, needs: null, connected: false, ...over })

describe('a place with nothing', () => {
  const data = (items: KnowledgeTreeItem[] | null, sources: { sources?: unknown[]; shared?: unknown[] } | null = null, state: 'loading' | 'ready' | 'failed' = 'ready') =>
    ({ state, levels: new Map(items === null ? [] : [['ours/', { items, nextCursor: null }]]), sources: sources && { sources: [], shared: [], ...sources } }) as unknown as Parameters<typeof isKnowledgeEmpty>[0]
  test('is known once it is read, and has no file, no source and nothing from the organisation', () => {
    expect(isKnowledgeEmpty(data([]), false, null)).toBe(true)
    expect(isKnowledgeEmpty(data([], {}), false, null)).toBe(true)
    for (const [what, one] of Object.entries({ file: data([item()]), source: data([], { sources: [{}] }), shared: data([], { shared: [{}] }), unread: data(null), loading: data([], null, 'loading'), failed: data([], null, 'failed') })) expect([what, isKnowledgeEmpty(one, false, null)]).toEqual([what, false])
  })
  test('for a guest who sees a part, by the files of that part', () => {
    expect([null, 0, 3].map((files) => isKnowledgeEmpty(data([]), true, files))).toEqual([false, true, false])
  })
})

describe('a row says what it is', () => {
  test('by the symbol of its kind', () => {
    const of = (contentType: string | null, kind: KnowledgeTreeItem['kind'] = 'file') => kindIcon({ kind, contentType: contentType as KnowledgeTreeItem['contentType'] })
    expect(of(null, 'folder')).toBe(Folder)
    expect(of('text/markdown', 'page')).toBe(FileText)
    expect(of('text/vtt')).toBe(AudioLines)
    expect(of('application/x-subrip')).toBe(AudioLines)
    expect(of('audio/mpeg')).toBe(AudioLines)
    expect(of('image/png')).toBe(Image)
    for (const sheet of ['text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.oasis.opendocument.spreadsheet']) expect(of(sheet)).toBe(Sheet)
    for (const slides of ['application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation']) expect(of(slides)).toBe(Presentation)
    for (const mail of ['message/rfc822', 'application/vnd.ms-outlook']) expect(of(mail)).toBe(Mail)
    for (const text of ['application/pdf', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'something/new']) expect(of(text)).toBe(FileText)
  })

  const row = (node: object, expanded = false) => ({ key: 'k', node, level: 2, indent: 0, parentKey: null, posinset: 1, setsize: 1, hasChildren: false, expanded }) as unknown as KnowledgeRow
  const look = (over: Partial<KnowledgeTreeItem>, expanded = false) => knowledgeLook(en, row({ kind: over.kind === 'folder' ? 'folder' : 'item', item: item(over) }, expanded))
  test('with one sign when it needs somebody, and in words for who does not see it', () => {
    const words: Record<KnowledgeFileNeed, string> = { secret: 'Holds a secret', unread: 'Could not be read', personal_data: 'Personal data to decide about', old: 'May be out of date' }
    for (const [need, said] of Object.entries(words)) {
      const { mark, words: spoken } = look({ needs: need as KnowledgeFileNeed })
      expect(spoken).toBe(said)
      expect(render(<>{mark}</>)).toContain(`title="${said}"`)
    }
    expect([NEEDS.secret.icon, NEEDS.unread.icon, NEEDS.personal_data.icon, NEEDS.old.icon]).toEqual([KeyRound, TriangleAlert, UserSearch, Clock])
    expect(look({})).toEqual({ icon: FileText })
    // that somebody is needed is said before that it is on its way
    expect(look({ needs: 'personal_data', status: 'processing' }).words).toBe('Personal data to decide about')
    expect(look({ status: 'uploading' }).words).toBe('Still arriving')
    expect(look({ status: 'processing' }).words).toBe('Being read')
  })
  test('a folder is open or closed, one that is a page looks like the page', () => {
    expect(look({ kind: 'folder', fileId: null, folderId: 'x' }).icon).toBe(Folder)
    expect(look({ kind: 'folder', fileId: null, folderId: 'x' }, true).icon).toBe(FolderOpen)
    expect(look({ kind: 'folder', fileId: 'page', folderId: 'x', contentType: 'text/markdown' }).icon).toBe(Folder)
  })
  test('what is missing says how many, and what a press does', () => {
    const gap = (node: object) => knowledgeLook(en, row(node)).title
    expect(gap({ kind: 'more', left: 1 })).toBe('Show 1 more')
    expect(gap({ kind: 'more', left: 240 })).toBe('Show 240 more')
    expect(gap({ kind: 'more', left: null })).toBe('Show more')
    expect(gap({ kind: 'failed' })).toBe('This could not be loaded. Try again')
    expect(knowledgeLook(en, row({ kind: 'waiting' })).icon).toBe(LoaderCircle)
  })
  test('a source says how it is, with a sign only when it waits for somebody', () => {
    const now = Date.parse('2026-12-28T10:00:00.000Z')
    const sync = { state: 'idle', intervalMinutes: 60, isPaused: false, lastRun: null, nextAt: null, first: null, failure: null }
    const source = (over: object) => ({ source: { id: 's', name: 'SharePoint', kind: 'sharepoint', connected: true, fileCount: 2, sync: { ...sync, ...over } } as unknown as KnowledgeSource, isShared: false }) as const
    expect(sourceSaid(en, { source: { id: 'o', name: 'Handbook' } as never, isShared: true }, now)).toEqual({ words: 'Shared by the organisation', waits: false })
    expect(sourceSaid(en, { source: { id: 'ci', name: 'Script', kind: 'api', sync: null } as never, isShared: false }, now)).toEqual({ words: '', waits: false })
    expect(sourceSaid(en, { ...source({}), source: { ...source({}).source, connected: false } } as never, now).waits).toBe(true)
    // RPL-9: in a project that can only be read it waits for nobody, but for one that is cut off
    expect(sourceSaid(en, { ...source({}), rests: true }, now)).toEqual({ words: 'Rests: read only', waits: false })
    expect(sourceSaid(en, { ...source({}), source: { ...source({}).source, state: 'disconnected' }, rests: true } as never, now).waits).toBe(true)
    expect(Cloud).not.toBe(CloudAlert)
  })
})

describe('the line above an open file', () => {
  test('says its kind and how much of it there is', () => {
    const words = (over: object) => kindWords(en, aFile(over), 'en')
    expect(words({})).toBe('PDF, 2.4 MB')
    expect(words({ name: 'no ending', sizeBytes: 12 })).toStartWith('File, ')
    expect(words({ kind: 'note' })).toBe('Page')
    expect(words({ name: 'call.vtt', contentType: 'text/vtt' })).toBe('Transcript')
    expect(words({ name: 'call.mp3', contentType: 'audio/mpeg', recording: null })).toBe('Recording')
    expect(words({ name: 'call.mp3', contentType: 'audio/mpeg', recording: { seconds: 31 * 60 - 20 } })).toBe('Recording, 31 minutes')
    expect(words({ name: 'call.mp3', contentType: 'text/markdown', recording: { seconds: 40 } })).toBe('Recording, 1 minute')
  })
  test('the state beside its name is what somebody has to do, else how far it is, else its kind', () => {
    const state = (over: object) => fileState(en, aFile(over), 'en')
    expect(state({})).toEqual({ label: 'PDF, 2.4 MB', tone: 'neutral' })
    expect(state({ status: 'failed', failedReason: 'convert' })).toMatchObject({ label: 'Could not be read', tone: 'bad' })
    expect(state({ status: 'refused', refused: { rule: 'aws-key', line: 3 } })).toMatchObject({ label: 'Holds a secret', tone: 'bad' })
    expect(state({ withdrawn: { at: 'x' } })).toMatchObject({ label: 'May be out of date', tone: 'wait' })
    expect(state({ status: 'processing' }).label).toBe('Processing')
    expect(state({ status: 'uploading' }).tone).toBe('neutral')
  })
  test('where its text will stand it says that it takes a moment only when it does', () => {
    const line = (over: object) => en(readingLine(aFile(over)))
    expect(line({ status: 'uploading' })).toBe('This file is still arriving.')
    expect(line({ status: 'processing' })).toBe('This file is being read. You can go on, it takes a moment.')
    const long = 'This file is being read. A long one takes a while: you can go on, or close this page.'
    expect(line({ status: 'processing', reading: { part: 3, total: 40 } })).toBe(long)
    for (const doneSeconds of [0, 600]) expect(line({ status: 'processing', recording: { state: 'waiting', seconds: 3600, doneSeconds } })).toBe(long)
    // written down already: its text is there, and is read like any other
    expect(line({ status: 'processing', recording: { state: 'written', seconds: 3600, doneSeconds: 3600 } })).toContain('it takes a moment')
  })
  test('who checked it, or who added it and when', () => {
    const fact = (set: object | null) => fileFact(en, aFile({ trust: { level: 'approved', set } }), 'Ann', 'en')
    expect(fact(null)).toStartWith('Added by Ann, Dec 3, 2026')
    expect(fact({ level: 'approved', holds: true, personName: 'Olivia Owner' })).toBe('Checked by Olivia Owner')
    // who said that it counts less did not check it; and what they said of an older version does not hold
    expect(fact({ level: 'conversation', holds: true, personName: 'Olivia Owner' })).toStartWith('Added by Ann')
    expect(fact({ level: 'approved', holds: false, personName: 'Olivia Owner' })).toStartWith('Added by Ann')
    expect(fact({ level: 'approved', holds: true, personName: null })).toStartWith('Added by Ann')
  })
})

describe('what one just added', () => {
  const none = () => undefined
  const NOW: AddLineState = { entries: [], question: null, pause: null, problem: null, hidden: 0, later: 0 }
  const strip = (over: Partial<KnowledgeStripProps> = {}, uploads: Partial<KnowledgeStripProps['uploads']> = {}) => render(<KnowledgeStrip orgSlug="acme" uploads={{ line: { isOver: () => false } as never, now: NOW, elsewhere: { sending: 0, lost: 0 }, forgetLost: none, progress: null, leftOut: { problems: [], others: false }, unsent: null, unplaced: null, ...uploads }} listHref="/k?show=adding" isListOpen={false} problem={null} added={[]} updated={new Set()} erased={null} hrefOf={({ id }) => `/k/${id}`} onShow={none} onSeen={none} working={null} news={null} onNewsSeen={none} {...over} />)
  test('is one line: how many, and how many are still being read', () => {
    const files = Array.from({ length: 8 }, (_, i) => aFile({ id: `${i}`, name: `f${i}.pdf`, status: i < 3 ? 'processing' : 'ready' }))
    const html = strip({ added: files })
    expect(textOf(html)).toContain('8 files added. 3 are still being read.')
    expect(html).toContain('data-knowledge-added="8"')
    expect(textOf(html)).toMatch(/and \d more/)
    expect(html).not.toContain('data-knowledge-added-without-text')
    expect(textOf(strip({ added: [aFile()] }))).toContain('1 file added.')
    expect(strip({ added: [aFile()] })).not.toContain('data-knowledge-added-reading')
  })
  test('files whose place could not be made are named, with the way to try again, also on the page with the list', () => {
    const unplaced = { names: ['Diary.md'], problem: { key: 'specs.project.errors.unavailable' as const }, isWaiting: false, again: none, drop: none }
    for (const isListOpen of [false, true]) {
      const html = strip({ isListOpen }, { unplaced })
      expect(textOf(html)).toContain('1 file was not uploaded:')
      expect(textOf(html)).toContain('Diary.md')
      expect(html).toContain('data-knowledge-unsent-again')
    }
  })
  test('a file with the name of one that was there is a new version of it, and not one more file', () => {
    const files = [aFile(), aFile({ id: 'x', name: 'Preise für 2026.csv', currentVersion: 2 })]
    const both = strip({ added: files, updated: new Set(['x']) })
    expect(textOf(both)).toContain('1 file added. 1 file has a new version.')
    expect(both).toContain('data-knowledge-added-updated="1"')
    const only = strip({ added: files, updated: new Set(files.map((f) => f.id)) })
    expect(textOf(only)).toContain('2 files have a new version.')
    expect(textOf(only)).not.toContain('added.')
    expect(strip({ added: files })).not.toContain('data-knowledge-added-updated')
  })
  test('KNW-2: what is being done, and what was just done with the way back', () => {
    expect(strip()).not.toMatch(/data-knowledge-(working|news)/)
    expect(textOf(strip({ working: 'Copying Plan…' }))).toContain('Copying Plan…')
    const deleted = strip({ news: { words: 'Plan was deleted, with 2 pages below it.', action: { label: 'Bring back', run: none } } })
    expect(textOf(deleted)).toContain('Plan was deleted, with 2 pages below it.')
    expect(deleted).toMatch(/data-knowledge-news-action="">Bring back</)
    expect(strip({ news: { words: 'Plan is back.' } })).not.toContain('data-knowledge-news-action')
  })
  test('names each file that nobody can search as it is, with the way to the reason', () => {
    const html = strip({ added: [aFile(), aFile({ id: 'x', name: 'locked.pdf', status: 'failed', failedReason: 'password' })] })
    expect(html).toContain('data-knowledge-added-without-text="1"')
    expect(html).toContain('aria-label="See why: locked.pdf"')
  })
  test('while it is sent, only how far it is; and nothing at all when there is nothing', () => {
    const html = strip({ added: [aFile()] }, { progress: { phase: 'uploading', percent: 40 } })
    expect(html).toContain('data-knowledge-progress')
    expect(html).not.toContain('data-knowledge-added')
    expect(textOf(strip())).toBe('')
  })
  test('EAS-4: of more files than five it is one line with the way to the list, and nothing on the list itself', () => {
    const entries = Array.from({ length: 90 }, (_, i) => ({ id: i, name: `f${i}.pdf`, path: null, size: 100, state: i < 60 ? 'sent' : 'waits', percent: 0, problem: null, refused: null, file: i < 60 ? aFile({ id: `${i}`, status: i < 57 ? 'ready' : 'failed', failedReason: i < 57 ? null : 'needs_password' }) : null, sameAs: null, isUpdate: false, extent: null, isBeingRead: false })) as unknown as AddEntry[]
    const html = strip({ added: entries.flatMap((e) => e.file ?? []) }, { now: { ...NOW, entries } })
    expect(html).toContain('data-knowledge-adding-strip')
    expect(html).toContain('href="/k?show=adding"')
    expect(html).not.toContain('data-knowledge-added=')
    expect(textOf(html)).toContain('3 need you')
    expect(html).not.toContain('data-knowledge-added-close')
    expect(textOf(strip({ isListOpen: true }, { now: { ...NOW, entries } }))).toBe('')
    // once everything has ended the person can close it
    expect(strip({}, { now: { ...NOW, entries: entries.slice(0, 60) }, line: { isOver: () => true } as never })).toContain('data-knowledge-added-close')
  })
  test('EAS-4: a file that is here already with the same content is named, with the way to it', () => {
    const entries = [{ id: 1, name: 'copy.pdf', path: null, size: 100, state: 'same', percent: 0, problem: null, refused: null, file: null, sameAs: { fileId: 'x', name: 'Rent rules.pdf' }, isUpdate: false, extent: null, isBeingRead: false }] as unknown as AddEntry[]
    const html = strip({}, { now: { ...NOW, entries }, line: { isOver: () => true } as never })
    expect(html).toContain('data-knowledge-same="1"')
    expect(html).toContain('href="/k/x"')
    expect(textOf(html)).toContain('1 file was here already with the same content. It was not added again.')
    expect(html).toContain('data-knowledge-same-close')
  })
  test('EAS-4: files of another tab, and those that went with a tab', () => {
    const html = strip({}, { elsewhere: { sending: 12, lost: 3 } })
    expect(textOf(html)).toContain('Another tab of your browser is sending 12 more files.')
    expect(textOf(html)).toContain('3 files were not sent, because their tab was closed.')
  })
})

describe('beside the list', () => {
  const about = (canAdd: { recordings: boolean } | null, folder?: Partial<KnowledgeFolder>) => textOf(render(<AboutKnowledge folder={folder as KnowledgeFolder | undefined} canAdd={canAdd} />))
  test('who may add files reads which kinds are taken, recordings only where they are written down', () => {
    expect(about({ recordings: false })).toContain(`${en('specs.knowledge.add.title')} ${en('specs.knowledge.add.types')}`)
    expect(about({ recordings: false })).not.toContain(en('specs.knowledge.recordings.add'))
    expect(about({ recordings: true })).toContain(`${en('specs.knowledge.add.types')} ${en('specs.knowledge.recordings.add')}`)
    expect(about(null)).not.toContain(en('specs.knowledge.add.title'))
    expect(about(null)).toContain(en('specs.knowledge.intro'))
  })
  test('a folder says how much is in it', () => {
    expect(about(null, { id: 'x', name: 'Ours', fileCount: 1, folderCount: 2 })).toContain('1 file')
    expect(about(null, { id: 'x', name: 'Ours', fileCount: 1, folderCount: 2 })).toContain('2 folders')
  })
})

describe('the page of a folder', () => {
  const none = () => undefined
  const page = (over: Partial<TreeLevel> = {}, canManage = true, isPrivate = false) =>
    render(
      <KnowledgeFolderPage
        where={{ client: {}, orgId: 'o', orgSlug: 'acme', projectId: 'p', projectKey: 'SHOP', canManage, canDecide: false, canConnect: false, canApprove: false, canAsk: false, isGuest: false, headingRef: null } as unknown as KnowledgeWhere}
        folderId="x"
        isPrivate={isPrivate}
        folders={[{ id: 'x', name: 'Handbook', parentId: null, fileCount: 1, folderCount: 0 } as KnowledgeFolder]}
        isRead
        level={{ items: [item()], nextCursor: null, state: 'ready', hidden: 0, noPages: null, ...over }}
        isWriting={false}
        onMore={none}
        adds={{ onAddFiles: none, onAddFolder: none, onNewPage: none, onNewFolder: none }}
        onWrite={none}
        onRename={none}
        onMove={none}
        onCopy={none}
        onDelete={none}
        actionsOf={() => []}
      />,
    )
  test('KNW-2: one that a connected system keeps takes nothing of ours, and says so', () => {
    const adding = en('specs.knowledge.tree.add.files')
    expect(page()).toContain('data-knowledge-write')
    expect(textOf(page())).toContain(adding)
    expect(page()).not.toContain('data-knowledge-folder-connected')
    const kept = page({ noPages: 'connected' })
    expect(textOf(kept)).toContain(en('specs.knowledge.pages.refused.connected'))
    expect(kept).not.toContain('data-knowledge-write')
    expect(textOf(kept)).not.toContain(adding)
    // who may only read had no button to begin with
    expect(page({ noPages: 'connected' }, false)).not.toContain('data-knowledge-folder-connected')
  })
  test('KNW-3: one that only the person sees says so, and they change it whatever their role; its folders lead to theirs', () => {
    const [mine, ours] = [true, false].map((isPrivate) => page({ items: [item({ kind: 'folder', fileId: null, folderId: 'y' })] }, false, isPrivate)) as [string, string]
    expect(textOf(mine)).toContain(en('specs.knowledge.private.name'))
    expect(mine).toContain('data-knowledge-write')
    expect(mine).toContain('?only-you=y')
    expect(textOf(ours)).not.toContain(en('specs.knowledge.private.name'))
    expect(ours).not.toContain('data-knowledge-write')
    expect(ours).toContain('?folder=y')
  })
  test('KNW-2: on the fifth level files can still be added', () => {
    const fifth = page({ noPages: 'too_deep' })
    expect(textOf(fifth)).toContain(en('specs.knowledge.tree.add.files'))
    expect(fifth).not.toContain('data-knowledge-folder-connected')
  })
})

describe('an open page', () => {
  const none = () => undefined
  const page = (over: Partial<KnowledgeFileViewProps> = {}) =>
    render(
      <KnowledgeFileView
        {...({ orgSlug: 'acme', projectId: 'p', projectKey: 'SHOP', client: {}, place: { version: null, passage: null }, folders: [], isMeetingAsked: false, connections: null, headingRef: null, onNewBelow: null } as unknown as KnowledgeFileViewProps)}
        detail={{ file: aFile({ kind: 'note', name: 'Rate limits', documentId: 'd', checks: [] }), versions: [] } as unknown as KnowledgeFileViewProps['detail']}
        actions={{ orgId: 'o', orgSlug: 'acme', canManage: false, locale: 'en', busy: false } as unknown as KnowledgeFileViewProps['actions']}
        isPart={false}
        onRename={none}
        onMove={none}
        onCopy={none}
        onDelete={none}
        below={<p data-below="" />}
        {...over}
      />,
    )
  test('is the editor for who works on the whole project, and its text for a guest or who sees a part', () => {
    expect(page()).toContain('data-knowledge-note-page="d"')
    expect(page()).toContain('data-below')
    const read = page({ isPart: true })
    expect(read).toContain('data-knowledge-file-page="f"')
    expect(read).not.toContain('data-knowledge-note-page')
  })
})

test('an open file belongs to Knowledge in the menu of the project', () => {
  expect(placeOf({ page: 'knowledgeFile', key: 'SHOP', fileId: 'f' } as never)).toBe('knowledge')
  expect(placeOf({ page: 'knowledge', key: 'SHOP' } as never)).toBe('knowledge')
})
