/** KNW-1: the groups and rows of the tree of a project's knowledge, its signs, where the open file stands in it, and what a move means. */
import { describe, expect, test } from 'bun:test'
import type { Drawing, KnowledgeFile, KnowledgeFolder, KnowledgeSource, KnowledgeTreeItem } from '@nexgile/platform-client'
import type { TreeArrow } from '../../contents/spec-tree'
import {
  applyMove, arrowMove, canMove, drawingKey, DRAWINGS_KEY, dropMove, fileKey, flatRows, folderAt, folderHere, folderKey, groupKey, knowledgeRows, levelKey, moveInto, needOf, openAt, OURS, placeInTree, sourceKey,
  type KnowledgeRow, type MovePlan, type TreeLevel, type TreeSource,
} from '../tree-model'

const place = { orgSlug: 'acme', projectKey: 'SHOP' }
const folder = (id: string, parentId: string | null, over: Partial<KnowledgeFolder> = {}) => ({ id, name: id, parentId, fileCount: 0, folderCount: 0, pageId: null, ...over }) as KnowledgeFolder
const item = (over: Partial<KnowledgeTreeItem>): KnowledgeTreeItem => ({ kind: 'file', fileId: null, folderId: null, documentId: null, name: '', contentType: 'text/markdown', status: 'ready', below: 0, needs: null, connected: false, ...over })
const aFile = (id: string, over: Partial<KnowledgeTreeItem> = {}) => item({ fileId: id, name: `${id}.md`, ...over })
const aFolder = (id: string, below: number, over: Partial<KnowledgeTreeItem> = {}) => item({ kind: 'folder', folderId: id, name: id, contentType: null, status: null, below, ...over })
const level = (items: KnowledgeTreeItem[], over: Partial<TreeLevel> = {}): TreeLevel => ({ items, nextCursor: null, state: 'ready', noPages: null, ...over })

/** research (interviews (ann, bo), plan), prices, zeta; and SharePoint with handbook (page) and rules. */
const folders = [folder('research', null), folder('interviews', 'research'), folder('empty', null), folder('handbook', null)]
const sharePoint: TreeSource = { source: { id: 'sp', name: 'SharePoint', fileCount: 3 } as KnowledgeSource, isShared: false }
const levels = new Map([
  [levelKey(OURS, null), level([aFolder('research', 2), aFolder('empty', 0), aFile('prices'), aFile('zeta')])],
  [levelKey(OURS, 'research'), level([aFolder('interviews', 2), aFile('plan')])],
  [levelKey(OURS, 'interviews'), level([aFile('ann'), aFile('bo')])],
  [levelKey('sp', null), level([aFolder('handbook', 1, { connected: true }), aFile('rules', { connected: true })])],
  [levelKey('sp', 'handbook'), level([aFile('page', { connected: true })])],
])
const everything = () => true
const treeOf = (isOpen: (key: string) => boolean = everything, over: Partial<Parameters<typeof knowledgeRows>[0]> = {}) =>
  knowledgeRows({ place, levels, sources: [sharePoint], titles: { ours: 'Ours', connected: 'Connected' }, isOpen, ...over })
const lines = (rows: readonly KnowledgeRow[]) => rows.map((row) => `${'  '.repeat(row.level - 1)}${row.node.title || row.node.kind}`)
const all = treeOf().rows
const rowOf = (key: string, rows = all) => rows.find((row) => row.key === key)!
const [ann, bo, plan, prices, zeta] = ['ann', 'bo', 'plan', 'prices', 'zeta'].map((id) => fileKey(OURS, id)) as [string, string, string, string, string]

describe('the rows', () => {
  test('ours first, then a row for each connected source with what it brought below it', () => {
    expect(lines(all)).toEqual(['Ours', '  research', '    interviews', '      ann.md', '      bo.md', '    plan.md', '  empty', '  prices.md', '  zeta.md', 'Connected', '  SharePoint', '    handbook', '      page.md', '    rules.md'])
    // no source, no group
    expect(lines(treeOf(everything, { sources: [] }).rows).at(-1)).toBe('  zeta.md')
  })
  test('a closed row shows nothing below it, and only what is open is read', () => {
    const { rows, needed } = treeOf((key) => key.startsWith('group:'))
    expect(lines(rows)).toEqual(['Ours', '  research', '  empty', '  prices.md', '  zeta.md', 'Connected', '  SharePoint'])
    expect(needed).toEqual([levelKey(OURS, null)])
    expect(treeOf().needed).toEqual([levelKey(OURS, null), levelKey(OURS, 'research'), levelKey(OURS, 'interviews'), levelKey('sp', null), levelKey('sp', 'handbook')])
  })
  test('nothing opens where nothing is: an empty folder, a source without files, one of the organisation', () => {
    const none = { source: { ...sharePoint.source, id: 'none', fileCount: 0 }, isShared: false } as TreeSource
    const shared = { source: { id: 'org', name: 'Handbook of the company' }, isShared: true } as TreeSource
    const { rows, needed } = treeOf(everything, { sources: [none, shared] })
    for (const key of [folderKey(OURS, 'empty'), sourceKey('none'), sourceKey('org')]) expect(rowOf(key, rows)).toMatchObject({ hasChildren: false, expanded: false })
    expect(needed.every((key) => key.startsWith('ours/'))).toBe(true)
  })
  test('each row leads to its page, and has its place for a screen reader', () => {
    expect(rowOf(ann).node.href).toEndWith('/SHOP/knowledge/ann')
    expect(rowOf(folderKey(OURS, 'research')).node.href).toEndWith('/knowledge?folder=research')
    expect(rowOf(sourceKey('sp')).node.href).toEndWith('/knowledge?source=sp')
    expect(rowOf(groupKey('ours')).node.href).toBeNull()
    expect(rowOf(prices)).toMatchObject({ level: 2, indent: 0, posinset: 3, setsize: 4, parentKey: groupKey('ours') })
    expect(rowOf(ann)).toMatchObject({ level: 4, indent: 2, posinset: 1, setsize: 2, parentKey: folderKey(OURS, 'interviews') })
  })
  test('what is not read says so: on its way, more to come, failed', () => {
    const rowsWith = (top: TreeLevel | null, below: TreeLevel | null = null) =>
      treeOf(everything, { sources: [], levels: new Map([...(top ? [[levelKey(OURS, null), top] as const] : []), ...(below ? [[levelKey(OURS, 'research'), below] as const] : [])]) }).rows
    expect(rowsWith(null).at(-1)!.node).toMatchObject({ kind: 'waiting', left: null })
    expect(rowsWith(level([aFolder('research', 7)]), null).at(-1)!.node).toMatchObject({ kind: 'waiting', left: 7, level: levelKey(OURS, 'research') })
    expect(rowsWith(level([aFolder('research', 7)]), level([aFile('a'), aFile('b')], { nextCursor: 'n' })).at(-1)!.node).toMatchObject({ kind: 'more', left: 5, isButton: true })
    // somebody added files meanwhile: a number below what is there is not told
    expect(rowsWith(level([aFolder('research', 1)]), level([aFile('a'), aFile('b')], { nextCursor: 'n' })).at(-1)!.node).toMatchObject({ kind: 'more', left: null })
    expect(rowsWith(level([aFile('a')], { nextCursor: 'n', state: 'more' })).at(-1)!.node.kind).toBe('waiting')
    expect(rowsWith(level([], { state: 'failed' })).at(-1)!.node).toMatchObject({ kind: 'failed', isButton: true })
  })
  test('a list has no folders, and says when there is more', () => {
    const file = { id: 'a', name: 'a.md', kind: 'note', source: null, documentId: 'd', contentType: 'text/markdown', status: 'ready', withdrawn: null, documentState: { state: null }, replacedBy: null } as unknown as KnowledgeFile
    const rows = flatRows(place, [file, { ...file, id: 'b', name: 'b.md' }], true)
    expect(rows.map((row) => [row.level, row.posinset, row.setsize, row.node.kind])).toEqual([[1, 1, 3, 'item'], [1, 2, 3, 'item'], [1, 3, 3, 'more']])
    expect(rows[0]!.key).toBe(fileKey(OURS, 'a'))
    expect(flatRows(place, [file], false)).toHaveLength(1)
  })
})

describe('clickable designs and slides (KNW-5)', () => {
  const drawings = [{ id: 'basket', title: 'Basket on the phone', kind: 'clickable' }, { id: 'board', title: 'Board of 16 January', kind: 'slides' }] as Drawing[]
  const titles = { ours: 'Ours', connected: 'Connected', drawings: 'Clickable designs' }
  const drawn = treeOf(everything, { drawings, titles }).rows
  test('stand after what people keep here, below a row of their own', () => {
    expect(lines(drawn).slice(8, 13)).toEqual(['  zeta.md', '  Clickable designs', '    Basket on the phone', '    Board of 16 January', 'Connected'])
    expect(rowOf(DRAWINGS_KEY, drawn)).toMatchObject({ posinset: 5, setsize: 5, hasChildren: true, expanded: true })
    expect(rowOf(DRAWINGS_KEY, drawn).node.href).toBe('/o/acme/specs/SHOP/knowledge/drawings')
    expect(rowOf(drawingKey('board'), drawn)).toMatchObject({ level: 3, posinset: 2, setsize: 2, parentKey: DRAWINGS_KEY, hasChildren: false })
    expect(rowOf(drawingKey('board'), drawn).node.href).toBe('/o/acme/specs/SHOP/knowledge/drawings/board')
    // closed, and nothing is asked for them
    const { rows, needed } = treeOf((key) => key.startsWith('group:'), { drawings, titles })
    expect(rowOf(DRAWINGS_KEY, rows)).toMatchObject({ hasChildren: true, expanded: false })
    expect(needed).toEqual([levelKey(OURS, null)])
  })
  test('none yet: a row that opens nothing for who may make one, and no row for anybody else', () => {
    expect(rowOf(DRAWINGS_KEY, treeOf(everything, { drawings: [], titles }).rows)).toMatchObject({ hasChildren: false, expanded: false })
    expect(all.some((row) => row.key === DRAWINGS_KEY)).toBe(false)
  })
  test('nothing is moved into them or out of them', () => {
    expect(canMove(rowOf(drawingKey('board'), drawn))).toBe(false)
    expect(canMove(rowOf(DRAWINGS_KEY, drawn))).toBe(false)
    for (const over of [drawingKey('basket'), DRAWINGS_KEY]) expect(dropMove(drawn, folders, rowOf(prices, drawn), rowOf(over, drawn), 0.5)).toBeNull()
    expect(dropMove(drawn, folders, rowOf(drawingKey('basket'), drawn), rowOf(folderKey(OURS, 'research'), drawn), 0.5)).toBeNull()
  })
  test('the open one stands in the tree, and the list of them too', () => {
    const data = { levels, folders }
    expect(openAt(data, { is: 'drawing', id: 'board' }, null, 'p')).toEqual({ key: drawingKey('board'), above: [groupKey('ours'), DRAWINGS_KEY] })
    expect(openAt(data, { is: 'drawings' }, null, 'p')).toEqual({ key: DRAWINGS_KEY, above: [groupKey('ours')] })
  })
})

describe('the one sign of a file', () => {
  const fine = { status: 'ready', refused: null, personalData: null, withdrawn: null, documentState: { state: null }, validity: null, replacedBy: null }
  const needs = (over: object) => needOf({ ...fine, ...over } as unknown as KnowledgeFile)
  test('says what matters most', () => {
    expect(needs({})).toBeNull()
    expect(needs({ status: 'refused', refused: { rule: 'aws-key' } })).toBe('secret')
    expect(needs({ status: 'refused' })).toBe('secret')
    expect(needs({ status: 'refused', refused: { rule: 'personal_data' } })).toBe('personal_data')
    expect(needs({ status: 'refused', refused: { rule: 'label' } })).toBeNull()
    expect(needs({ status: 'failed' })).toBe('unread')
    expect(needs({ status: 'held', personalData: { state: 'held' } })).toBe('personal_data')
    expect(needs({ personalData: { state: 'listed' }, withdrawn: {} })).toBe('personal_data')
    expect(needs({ personalData: { state: 'kept' } })).toBeNull()
    expect(needs({ withdrawn: {} })).toBe('old')
    expect(needs({ documentState: { state: 'replaced' } })).toBe('old')
    expect(needs({ documentState: { state: 'draft' } })).toBeNull()
    expect(needs({ validity: { holds: 'ended' } })).toBe('old')
    expect(needs({ validity: { holds: 'yes' } })).toBeNull()
    expect(needs({ replacedBy: { id: 'x' } })).toBe('old')
    // while it is read again nobody has to do anything
    expect(needs({ status: 'processing', withdrawn: {} })).toBeNull()
  })
})

describe('where the open file stands', () => {
  const data = { levels, folders }
  const theFile = (over: object) => ({ id: 'far', projectId: 'p', folderId: null, source: null, ...over }) as unknown as KnowledgeFile
  test('in the levels that are read', () => {
    expect(openAt(data, { is: 'file', id: 'ann' }, null, 'p')).toEqual({ key: ann, above: [groupKey('ours'), folderKey(OURS, 'research'), folderKey(OURS, 'interviews')] })
    expect(openAt(data, { is: 'file', id: 'page' }, null, 'p')).toEqual({ key: fileKey('sp', 'page'), above: [groupKey('connected'), sourceKey('sp'), folderKey('sp', 'handbook')] })
    expect(openAt(data, { is: 'folder', id: 'interviews' }, null, 'p')).toEqual({ key: folderKey(OURS, 'interviews'), above: [groupKey('ours'), folderKey(OURS, 'research')] })
    expect(openAt(data, { is: 'source', id: 'sp' }, null, 'p')).toEqual({ key: sourceKey('sp'), above: [groupKey('connected')] })
  })
  test('before its level is read: from the file itself, and from the folders', () => {
    const early = { levels: new Map<string, TreeLevel>(), folders }
    expect(openAt(early, { is: 'file', id: 'far' }, theFile({ folderId: 'interviews' }), 'p')).toEqual({ key: fileKey(OURS, 'far'), above: [groupKey('ours'), folderKey(OURS, 'research'), folderKey(OURS, 'interviews')] })
    expect(openAt(early, { is: 'file', id: 'far' }, theFile({ folderId: 'handbook', source: { id: 'sp', kind: 'sharepoint' } }), 'p')!.above).toEqual([groupKey('connected'), sourceKey('sp'), folderKey('sp', 'handbook')])
    // what a script sends stands among ours
    expect(openAt(early, { is: 'file', id: 'far' }, theFile({ source: { id: 'ci', kind: 'api' } }), 'p')!.above).toEqual([groupKey('ours')])
    expect(openAt(early, { is: 'folder', id: 'interviews' }, null, 'p')!.key).toBe(folderKey(OURS, 'interviews'))
  })
  test('no row: nothing is open, it is not read yet, or it belongs to the organisation', () => {
    for (const opened of [{ is: 'home' }, { is: 'search' }, { is: 'file', id: 'far' }, { is: 'folder', id: 'gone' }]) expect(openAt(data, opened, null, 'p')).toBeNull()
    expect(openAt(data, { is: 'file', id: 'far' }, theFile({ projectId: null }), 'p')).toBeNull()
  })
  test('the page of a folder lists ours and what a source brought together', () => {
    const both = new Map([[levelKey('', 'research'), level([aFile('mine'), aFile('theirs', { connected: true })])]])
    expect(placeInTree(both, { fileId: 'mine' })).toMatchObject({ of: OURS, inFolder: 'research' })
    expect(placeInTree(both, { fileId: 'theirs' })).toMatchObject({ of: null, inFolder: 'research' })
    // the tree knows whose it is
    expect(placeInTree(new Map([...both, [levelKey('sp', 'research'), level([aFile('theirs', { connected: true })])]]), { fileId: 'theirs' })).toMatchObject({ of: 'sp' })
    expect(placeInTree(both, { folderId: 'nowhere' })).toBeNull()
  })
  test('new files go where the person is, and to the top where nothing of ours can be', () => {
    const at = (folderId: string | null, file: KnowledgeFile | null = null, state = 'ready') => folderHere({ state, levels: new Map([[levelKey('', 'handbook'), level([], { noPages: 'connected' })]]), folders }, folderId, file, 'p')
    expect(at(null)).toBeNull()
    expect(at('research')).toBe('research')
    expect(at('handbook')).toBeNull()
    expect(at('gone')).toBeNull()
    // the folders are not read yet: the server says whether it is there
    expect(at('gone', null, 'loading')).toBe('gone')
    expect(at(null, theFile({ folderId: 'interviews' }))).toBe('interviews')
    expect(at(null, theFile({ folderId: 'interviews', projectId: null }))).toBeNull()
    expect(at(null, theFile({ folderId: 'interviews', source: { kind: 'notion' } }))).toBeNull()
  })
  test('a row takes files: a folder for itself, a file for its folder, a source not at all', () => {
    expect(folderAt(all, rowOf(folderKey(OURS, 'research')))).toBe('research')
    expect(folderAt(all, rowOf(ann))).toBe('interviews')
    expect(folderAt(all, rowOf(prices))).toBeNull()
    expect(folderAt(all, rowOf(groupKey('ours')))).toBeNull()
    for (const key of [groupKey('connected'), sourceKey('sp'), folderKey('sp', 'handbook'), fileKey('sp', 'rules')]) expect(folderAt(all, rowOf(key))).toBeUndefined()
  })
})

describe('moves', () => {
  const told = (moved: MovePlan | null) => (moved === null ? null : moved.ok ? { ...moved.body, from: moved.from, to: moved.to, at: moved.at } : moved.reason)
  const press = (key: string, arrow: TreeArrow) => told(arrowMove(all, folders, key, arrow))
  const drop = (dragged: string, over: string, share: number) => {
    const planned = dropMove(all, folders, rowOf(dragged), rowOf(over), share)
    return planned && [planned.zone, told(planned.plan)]
  }
  const top = levelKey(OURS, null)
  const interviews = levelKey(OURS, 'interviews')

  test('up and down among what stands beside it', () => {
    expect(press(bo, 'ArrowUp')).toEqual({ item: { fileId: 'bo' }, under: { folderId: 'interviews' }, after: null, from: interviews, to: interviews, at: 0 })
    expect(press(ann, 'ArrowDown')).toEqual({ item: { fileId: 'ann' }, under: { folderId: 'interviews' }, after: { fileId: 'bo' }, from: interviews, to: interviews, at: 1 })
    expect(press(zeta, 'ArrowUp')).toEqual({ item: { fileId: 'zeta' }, under: null, after: { folderId: 'empty' }, from: top, to: top, at: 2 })
    expect(press(ann, 'ArrowUp')).toBe('edge')
    expect(press(zeta, 'ArrowDown')).toBe('edge')
  })
  test('into the folder right above it as the last there, and out of its folder right after it', () => {
    expect(press(prices, 'ArrowRight')).toEqual({ item: { fileId: 'prices' }, under: { folderId: 'empty' }, from: top, to: levelKey(OURS, 'empty'), at: null })
    expect(press(zeta, 'ArrowRight')).toBe('noPlace')
    expect(press(folderKey(OURS, 'research'), 'ArrowRight')).toBe('noPlace')
    expect(press(plan, 'ArrowLeft')).toEqual({ item: { fileId: 'plan' }, under: null, after: { folderId: 'research' }, from: levelKey(OURS, 'research'), to: top, at: 1 })
    expect(press(prices, 'ArrowLeft')).toBe('edge')
  })
  test('what a source brought stays, and a group or a source is nothing to move', () => {
    expect(press(fileKey('sp', 'rules'), 'ArrowUp')).toBe('connected')
    for (const key of [groupKey('ours'), sourceKey('sp')]) expect(press(key, 'ArrowDown')).toBeNull()
    expect(all.filter(canMove).map((row) => row.node.title)).toEqual(['research', 'interviews', 'ann.md', 'bo.md', 'plan.md', 'empty', 'prices.md', 'zeta.md'])
    expect(drop(prices, folderKey('sp', 'handbook'), 0.5)).toEqual(['inside', 'connected'])
    expect(drop(prices, fileKey('sp', 'rules'), 0.2)).toEqual(['before', 'connected'])
    for (const key of [groupKey('connected'), sourceKey('sp')]) expect(drop(prices, key, 0.5)).toEqual(['inside', 'connected'])
  })
  test('dropped on a folder it goes in, at its ends beside it; dropped on a file, before or after it', () => {
    expect(drop(prices, folderKey(OURS, 'empty'), 0.5)).toEqual(['inside', { item: { fileId: 'prices' }, under: { folderId: 'empty' }, from: top, to: levelKey(OURS, 'empty'), at: null }])
    expect(drop(prices, folderKey(OURS, 'empty'), 0.1)).toEqual(['before', { item: { fileId: 'prices' }, under: null, after: { folderId: 'research' }, from: top, to: top, at: 1 }])
    expect(drop(zeta, folderKey(OURS, 'empty'), 0.9)).toEqual(['after', { item: { fileId: 'zeta' }, under: null, after: { folderId: 'empty' }, from: top, to: top, at: 2 }])
    // below an open folder stands what is in it
    expect(drop(zeta, folderKey(OURS, 'research'), 0.9)![0]).toBe('inside')
    expect(drop(zeta, ann, 0.4)).toEqual(['before', { item: { fileId: 'zeta' }, under: { folderId: 'interviews' }, after: null, from: top, to: interviews, at: 0 }])
    expect(drop(zeta, ann, 0.6)).toEqual(['after', { item: { fileId: 'zeta' }, under: { folderId: 'interviews' }, after: { fileId: 'ann' }, from: top, to: interviews, at: 1 }])
    expect(drop(ann, groupKey('ours'), 0.5)).toEqual(['inside', { item: { fileId: 'ann' }, under: null, from: interviews, to: top, at: null }])
  })
  test('a folder goes neither into itself nor deeper than five levels', () => {
    const research = folderKey(OURS, 'research')
    expect(drop(research, folderKey(OURS, 'interviews'), 0.5)).toEqual(['inside', 'cycle'])
    expect(drop(research, plan, 0.1)).toEqual(['before', 'cycle'])
    expect(drop(research, ann, 0.1)).toEqual(['before', 'cycle'])
    const deep = [...folders, folder('3', 'empty'), folder('4', '3'), folder('5', '4')]
    const rowsDeep = treeOf(everything, { sources: [], levels: new Map([...levels, [top, level([aFolder('research', 2), aFolder('empty', 1)])], [levelKey(OURS, 'empty'), level([aFolder('3', 1)])], [levelKey(OURS, '3'), level([aFolder('4', 1)])], [levelKey(OURS, '4'), level([aFolder('5', 0)])]]) }).rows
    const into = (id: string) => told(dropMove(rowsDeep, deep, rowOf(research, rowsDeep), rowOf(folderKey(OURS, id), rowsDeep), 0.5)!.plan)
    // `4` is on the third level and `5` on the fourth: research brings two with it
    expect(into('4')).toMatchObject({ under: { folderId: '4' } })
    expect(into('5')).toBe('tooDeep')
  })
  test('it shows at once: out of the one level, into the other at its place, and both folders count again', () => {
    const planned = arrowMove(all, folders, plan, 'ArrowLeft')
    if (!planned?.ok) throw new Error('refused')
    const next = applyMove(levels, planned)
    expect(next.get(top)!.items.map((one) => one.name)).toEqual(['research', 'plan.md', 'empty', 'prices.md', 'zeta.md'])
    expect(next.get(top)!.items[0]!.below).toBe(1)
    expect(next.get(levelKey(OURS, 'research'))!.items.map((one) => one.name)).toEqual(['interviews'])
    // what was there before is not touched
    expect(levels.get(top)!.items).toHaveLength(4)
    const back = applyMove(next, moveInto(aFile('plan'), null, 'research'))
    expect(back.get(levelKey(OURS, 'research'))!.items.map((one) => one.name)).toEqual(['interviews', 'plan.md'])
    expect(back.get(top)!.items[0]!.below).toBe(2)
    // the end of a level that is not read to its end is not on the screen
    const half = applyMove(new Map([...levels, [top, level([aFolder('research', 2)], { nextCursor: 'n' })]]), moveInto(aFile('ann'), 'interviews', null))
    expect(half.get(top)!.items.map((one) => one.name)).toEqual(['research'])
  })
})
