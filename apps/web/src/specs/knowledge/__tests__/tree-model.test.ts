/** KNW-1: the groups and rows of the tree of a project's knowledge, its signs, where the open file stands in it, and what a move means. */
import { describe, expect, test } from 'bun:test'
import type { Drawing, KnowledgeFile, KnowledgeFolder, KnowledgeSource, KnowledgeTreeItem } from '@nexgile/platform-client'
import type { TreeArrow } from '../../contents/spec-tree'
import {
  applyMove, arrowMove, canMove, drawingKey, DRAWINGS_KEY, dropMove, fileKey, flatRows, folderKey, groupKey, knowledgeRows, levelKey, holdsOthers, MINE, moveInto, needOf, NOTES_KEY, openAt, openedToAll, OURS, placeInTree, refOf, refusesIn, rulesOf, sourceKey, spotAt, spotHere,
  type KnowledgeRow, type MovePlan, type TreeLevel, type TreeSource,
} from '../tree-model'

const place = { orgSlug: 'acme', projectKey: 'SHOP' }
const spot = (folderId: string | null) => ({ of: OURS, folderId }) as const
const folder = (id: string, parentId: string | null, over: Partial<KnowledgeFolder> = {}) => ({ id, name: id, parentId, fileCount: 0, folderCount: 0, ...over }) as KnowledgeFolder
const item = (over: Partial<KnowledgeTreeItem>): KnowledgeTreeItem => ({ kind: 'file', fileId: null, folderId: null, documentId: null, name: '', contentType: 'text/markdown', status: 'ready', below: 0, needs: null, connected: false, ...over })
const aFile = (id: string, over: Partial<KnowledgeTreeItem> = {}) => item({ fileId: id, name: `${id}.md`, ...over })
const aFolder = (id: string, below: number, over: Partial<KnowledgeTreeItem> = {}) => item({ kind: 'folder', folderId: id, name: id, contentType: null, status: null, below, ...over })
const level = (items: KnowledgeTreeItem[], over: Partial<TreeLevel> = {}): TreeLevel => ({ items, nextCursor: null, state: 'ready', hidden: 0, noPages: null, ...over })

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
  test('what is moved while the levels are read is in two of them, or below itself, and shows once', () => {
    const twice = treeOf(everything, { sources: [], levels: new Map([[levelKey(OURS, null), level([aFolder('a', 1), aFile('b')])], [levelKey(OURS, 'a'), level([aFile('b'), aFile('c')])]]) }).rows
    expect(lines(twice)).toEqual(['Ours', '  a', '    c.md', '  b.md'])
    expect(rowOf(fileKey(OURS, 'c'), twice)).toMatchObject({ posinset: 1, setsize: 1 })
    // a went below b, which was in it when that was read
    const around = treeOf(everything, { sources: [], levels: new Map([[levelKey(OURS, null), level([aFolder('b', 1)])], [levelKey(OURS, 'b'), level([aFolder('a', 1)])], [levelKey(OURS, 'a'), level([aFolder('b', 1)])]]) }).rows
    expect(lines(around)).toEqual(['Ours', '  b', '    a'])
  })
  test('a list has no folders, and says when there is more', () => {
    const file = { id: 'a', name: 'a.md', kind: 'note', source: null, documentId: 'd', contentType: 'text/markdown', status: 'ready', withdrawn: null, documentState: { state: null }, replacedBy: null } as unknown as KnowledgeFile
    const rows = flatRows(place, [{ of: OURS, files: [file, { ...file, id: 'b', name: 'b.md' }], hasMore: true }])
    expect(rows.map((row) => [row.level, row.posinset, row.setsize, row.node.kind])).toEqual([[1, 1, 3, 'item'], [1, 2, 3, 'item'], [1, 3, 3, 'more']])
    expect(rows[0]!.key).toBe(fileKey(OURS, 'a'))
    expect(flatRows(place, [{ of: OURS, files: [file], hasMore: false }])).toHaveLength(1)
    // KNW-3: those of the person's own come after them, each with its own button for more
    const both = flatRows(place, [{ of: OURS, files: [file], hasMore: true }, { of: MINE, files: [{ ...file, id: 'own' }], hasMore: true }])
    expect(both.map((row) => [row.key, row.posinset, row.setsize])).toEqual([[fileKey(OURS, 'a'), 1, 4], ['more:ours', 2, 4], [fileKey(MINE, 'own'), 3, 4], ['more:mine', 4, 4]])
    expect(both.at(-1)!.node).toMatchObject({ kind: 'more', level: MINE })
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
    const at = (folderId: string | null, file: KnowledgeFile | null = null, state = 'ready') => spotHere({ state, levels: new Map([[levelKey('', 'handbook'), level([], { noPages: 'connected' })]]), folders }, { isMine: false, folderId }, file, 'p').folderId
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
    expect(spotAt(all, rowOf(folderKey(OURS, 'research')))).toEqual(spot('research'))
    expect(spotAt(all, rowOf(ann))).toEqual(spot('interviews'))
    expect(spotAt(all, rowOf(prices))).toEqual(spot(null))
    expect(spotAt(all, rowOf(groupKey('ours')))).toEqual(spot(null))
    for (const key of [groupKey('connected'), sourceKey('sp'), folderKey('sp', 'handbook'), fileKey('sp', 'rules')]) expect(spotAt(all, rowOf(key))).toBeUndefined()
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
    expect(into('5')).toBe('too_deep')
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
    const back = applyMove(next, moveInto(aFile('plan'), spot(null), { folderId: 'research' }))
    expect(back.get(levelKey(OURS, 'research'))!.items.map((one) => one.name)).toEqual(['interviews', 'plan.md'])
    expect(back.get(top)!.items[0]!.below).toBe(2)
    // the end of a level that is not read to its end is not on the screen
    const half = applyMove(new Map([...levels, [top, level([aFolder('research', 2)], { nextCursor: 'n' })]]), moveInto(aFile('ann'), spot('interviews'), null))
    expect(half.get(top)!.items.map((one) => one.name)).toEqual(['research'])
  })
})

/** guide (its page; chapter (its page; note), alone), plain; and `price.pdf`, a file. Two more pages at the top that are only for others. */
describe('pages inside pages (KNW-2)', () => {
  const aPage = (id: string, below = 0, over: Partial<KnowledgeTreeItem> = {}) => aFile(id, { kind: 'page', name: id, below, ...(below > 0 ? { folderId: `of-${id}` } : {}), ...over })
  const inPages = [folder('of-guide', null, { pageId: 'guide', fileCount: 2 }), folder('of-chapter', 'of-guide', { pageId: 'chapter', fileCount: 2 }), folder('box', null)]
  const pageLevels = new Map([
    [levelKey(OURS, null), level([aPage('guide', 2), aFolder('box', 0), aPage('plain'), aFile('price', { name: 'price.pdf', contentType: 'application/pdf' })], { hidden: 2 })],
    [levelKey(OURS, 'of-guide'), level([aPage('chapter', 1), aPage('alone')])],
    [levelKey(OURS, 'of-chapter'), level([aPage('note')], { hidden: 1 })],
  ])
  const pageRows = treeOf(everything, { sources: [], levels: pageLevels }).rows
  const at = (title: string) => pageRows.find((row) => row.node.title === title)!
  const told = (moved: MovePlan | null) => (moved === null ? null : moved.ok ? { ...moved.body, from: moved.from, to: moved.to, at: moved.at } : moved.reason)
  const drop = (dragged: KnowledgeRow, over: KnowledgeRow, share: number, of = pageRows, all_ = inPages) => {
    const planned = dropMove(of, all_, dragged, over, share)
    return planned && [planned.zone, told(planned.plan)]
  }
  const top = levelKey(OURS, null)

  test('a page with others below it opens, and leads to its text; one without does not open', () => {
    expect(lines(pageRows)).toEqual(['Ours', '  guide', '    chapter', '      note', '      hidden', '    alone', '  box', '  plain', '  price.pdf', '  hidden'])
    const guide = pageRows[1]!
    expect(guide).toMatchObject({ hasChildren: true, expanded: true })
    expect(guide.node.href).toEndWith('/SHOP/knowledge/guide')
    expect(pageRows.find((row) => row.node.title === 'plain')).toMatchObject({ hasChildren: false })
  })
  test('pages that are only for others: a line with their number at the end, which is nothing to press or move', () => {
    const [below, last] = pageRows.filter((row) => row.node.kind === 'hidden')
    expect([below!.node, last!.node]).toMatchObject([{ kind: 'hidden', left: 1, isButton: false, href: null }, { kind: 'hidden', left: 2 }])
    expect(canMove(last!)).toBe(false)
    expect(arrowMove(pageRows, inPages, last!.key, 'ArrowUp')).toBeNull()
    expect(dropMove(pageRows, inPages, at('plain'), last!, 0.5)).toBeNull()
    // of a connected source nothing is said, and none is no line
    const other = treeOf(everything, { levels: new Map([...levels, [levelKey('sp', null), level([aFile('rules', { connected: true })], { hidden: 3 })]]) }).rows
    expect(other.some((row) => row.node.kind === 'hidden')).toBe(false)
  })
  test('Alt and → goes below the page right above, also when it holds nothing yet; a file takes nothing', () => {
    expect(told(arrowMove(pageRows, inPages, at('alone').key, 'ArrowRight'))).toEqual({ item: { fileId: 'alone' }, under: { fileId: 'chapter' }, from: levelKey(OURS, 'of-guide'), to: levelKey(OURS, 'of-chapter'), at: null })
    expect(told(arrowMove(pageRows, inPages, at('price.pdf').key, 'ArrowRight'))).toEqual({ item: { fileId: 'price' }, under: { fileId: 'plain' }, from: top, to: null, at: null })
    const turned = treeOf(everything, { sources: [], levels: new Map([[top, level([aFile('price'), aPage('plain')])]]) }).rows
    expect(told(arrowMove(turned, [], rowOf(fileKey(OURS, 'plain'), turned).key, 'ArrowRight'))).toBe('noPlace')
  })
  test('Alt and ← goes right after the page it was below, which is named by itself and not by its folder', () => {
    expect(told(arrowMove(pageRows, inPages, at('note').key, 'ArrowLeft'))).toEqual({ item: { fileId: 'note' }, under: { fileId: 'guide' }, after: { fileId: 'chapter' }, from: levelKey(OURS, 'of-chapter'), to: levelKey(OURS, 'of-guide'), at: 1 })
  })
  test('dropped on the middle of a page it goes below it; at its ends, beside it', () => {
    expect(drop(at('price.pdf'), at('plain'), 0.5)).toEqual(['inside', { item: { fileId: 'price' }, under: { fileId: 'plain' }, from: top, to: null, at: null }])
    expect(drop(at('price.pdf'), at('plain'), 0.1)![0]).toBe('before')
    expect(drop(at('alone'), at('plain'), 0.9)![0]).toBe('after')
    // an open one has what is in it right below, so there is no place after it
    expect(drop(at('price.pdf'), at('guide'), 0.9)).toEqual(['inside', { item: { fileId: 'price' }, under: { fileId: 'guide' }, from: top, to: levelKey(OURS, 'of-guide'), at: null }])
    expect(drop(at('plain'), at('price.pdf'), 0.5)![0]).toBe('after')
  })
  test('a page never goes below itself, by itself or by what is below it', () => {
    expect(drop(at('guide'), at('alone'), 0.5)).toEqual(['inside', 'cycle'])
    expect(drop(at('guide'), at('chapter'), 0.5)).toEqual(['inside', 'cycle'])
    expect(drop(at('guide'), at('note'), 0.1)).toEqual(['before', 'cycle'])
  })
  test('five levels, with the page that would get a folder counted as one', () => {
    // f1 > f2 > f3 > f4, each with a page, and `last` in f4: it is on the fifth level
    const deep = ['f1', 'f2', 'f3', 'f4'].map((id, i) => folder(id, i === 0 ? null : `f${i}`, { pageId: `p${i + 1}`, fileCount: 2 }))
    const rules = rulesOf(deep)
    const page = { fileId: 'last' }
    expect(refusesIn(rules, aPage('new'), 'f4')).toBeNull()
    expect(refusesIn(rules, aPage('new'), 'f4', page)).toBe('too_deep')
    expect(refusesIn(rules, aPage('new'), 'f3', { fileId: 'other' })).toBeNull()
    // something with one level below it takes two
    const two = rulesOf([...deep, folder('of-two', null, { pageId: 'two', fileCount: 2 })])
    expect(refusesIn(two, aPage('two', 1), 'f3')).toBeNull()
    expect(refusesIn(two, aPage('two', 1), 'f4')).toBe('too_deep')
    expect(refusesIn(two, aPage('two', 1), 'f3', { fileId: 'other' })).toBe('too_deep')
    expect(refusesIn(two, aPage('two', 1), 'of-two', { fileId: 'inside' })).toBe('cycle')
    expect(refusesIn(two, aPage('new'), null, { fileId: 'new' })).toBe('cycle')
    // an empty folder on the fifth level still takes files, and no folder
    const five = rulesOf([...deep, folder('f5', 'f4'), folder('box', null)])
    expect(refusesIn(five, aFolder('box', 0), 'f4')).toBeNull()
    expect(refusesIn(five, aFolder('box', 0), 'f5')).toBe('too_deep')
    expect(refusesIn(five, aFile('price'), 'f5')).toBeNull()
    // the page of a folder is not below itself: with nothing else in it, it takes one level
    const alone = rulesOf([...deep, folder('of-alone', null, { pageId: 'alone', fileCount: 1 })])
    expect(refusesIn(alone, aPage('alone', 0, { folderId: 'of-alone' }), 'f4')).toBeNull()
  })
  test('what is on a sixth level from before keeps its place, and changes it among what is beside it', () => {
    // f5 got a page while files were in it
    const deep = ['f1', 'f2', 'f3', 'f4', 'f5'].map((id, i) => folder(id, i === 0 ? null : `f${i}`, id === 'f5' ? { pageId: 'p5', fileCount: 3 } : {}))
    const deepLevels = new Map([[top, level([aFolder('f1', 1)])], ...['f1', 'f2', 'f3'].map((id, i) => [levelKey(OURS, id), level([aFolder(`f${i + 2}`, 1)])] as const), [levelKey(OURS, 'f4'), level([aPage('p5', 2, { folderId: 'f5' })])], [levelKey(OURS, 'f5'), level([aFile('ann'), aFile('bo')])]])
    const deepRows = treeOf(everything, { sources: [], levels: deepLevels }).rows
    expect(told(arrowMove(deepRows, deep, bo, 'ArrowUp'))).toMatchObject({ item: { fileId: 'bo' }, under: { fileId: 'p5' }, after: null, at: 0 })
    expect(refusesIn(rulesOf(deep), aFile('zeta'), 'f5')).toBe('too_deep')
  })
  test('what holds others, and how the server is told of each', () => {
    expect([aPage('a'), aPage('a', 1), aFolder('f', 0), aFile('x')].map(holdsOthers)).toEqual([true, true, true, false])
    expect([aPage('a'), aPage('a', 1), aFolder('f', 0)].map(refOf)).toEqual([{ fileId: 'a' }, { fileId: 'a' }, { folderId: 'f' }])
  })
  test('once the person said so, the same move goes with it', () => {
    const planned = moveInto(aPage('note'), spot('of-chapter'), null)
    expect(openedToAll(planned)).toEqual({ ...planned, body: { item: { fileId: 'note' }, under: null, openToAll: true } })
    expect(planned.body).not.toHaveProperty('openToAll')
  })
  test('below a page with nothing below it, it is gone from where it was until the answer says where it is', () => {
    const next = applyMove(pageLevels, moveInto(aFile('price', { name: 'price.pdf' }), spot(null), { fileId: 'plain' }))
    expect(next.get(top)!.items.map((one) => one.name)).toEqual(['guide', 'box', 'plain'])
    expect(next.get(top)!.items.map((one) => one.below)).toEqual([2, 0, 0])
    expect(next.get(top)!.hidden).toBe(2)
    // and out of a page: its number goes down
    const out = applyMove(pageLevels, moveInto(aPage('alone'), spot('of-guide'), { folderId: 'box' }))
    expect(out.get(top)!.items.map((one) => [one.name, one.below])).toEqual([['guide', 1], ['box', 1], ['plain', 0], ['price.pdf', 0]])
  })
})

describe('what only the person sees (KNW-3)', () => {
  const titles = { ours: 'Ours', connected: 'Connected', mine: 'Only you', notes: 'My notes' }
  const ownFolders = [folder('drafts', null), folder('old', 'drafts')]
  const mine = { id: 'area', folders: ownFolders }
  const both = [...folders, ...ownFolders]
  const ownLevels = new Map([
    ...levels,
    [levelKey(MINE, null), level([aFolder('drafts', 2), aFile('ideas'), aFile('songs')])],
    [levelKey(MINE, 'drafts'), level([aFolder('old', 0), aFile('first')])],
  ])
  const rows = treeOf(everything, { levels: ownLevels, titles, mine: { isMade: true } }).rows
  const own = (id: string) => fileKey(MINE, id)
  const theFile = (over: object) => ({ id: 'far', projectId: 'area', folderId: null, source: null, ...over }) as unknown as KnowledgeFile
  test('stands last, below a row of its own', () => {
    expect(lines(rows).slice(-7)).toEqual(['Only you', '  My notes', '    drafts', '      old', '      first.md', '    ideas.md', '    songs.md'])
    expect(rowOf(NOTES_KEY, rows)).toMatchObject({ level: 2, hasChildren: true, expanded: true, parentKey: groupKey('mine') })
    expect(rowOf(NOTES_KEY, rows).node.href).toBe('/o/acme/specs/SHOP/knowledge?show=mine')
    expect(rowOf(own('ideas'), rows).node.href).toBe('/o/acme/specs/SHOP/knowledge/ideas')
    // closed: nothing of it is asked for
    expect(treeOf((key) => key !== NOTES_KEY, { levels: ownLevels, titles, mine: { isMade: true } }).needed.some((key) => key.startsWith('mine/'))).toBe(false)
  })
  test('nothing kept yet: the row is there and opens nothing; who can have no such place has no row', () => {
    const none = treeOf(everything, { titles, mine: { isMade: false } })
    expect(lines(none.rows).slice(-2)).toEqual(['Only you', '  My notes'])
    expect(rowOf(NOTES_KEY, none.rows)).toMatchObject({ hasChildren: false, expanded: false })
    expect(none.needed.some((key) => key.startsWith('mine/'))).toBe(false)
    expect(treeOf(everything, { titles, mine: null }).rows.some((row) => row.key === groupKey('mine'))).toBe(false)
  })
  test('nothing goes from there to the others or back, by dragging or with the keys', () => {
    const drop = (dragged: string, over: string, share = 0.5) => {
      const planned = dropMove(rows, both, rowOf(dragged, rows), rowOf(over, rows), share)!.plan
      return planned.ok ? planned.body : planned.reason
    }
    expect(drop(own('ideas'), folderKey(OURS, 'research'))).toBe('others')
    expect(drop(own('ideas'), groupKey('ours'))).toBe('others')
    expect(drop(own('ideas'), prices, 0.9)).toBe('others')
    expect(drop(prices, folderKey(MINE, 'drafts'))).toBe('mine')
    expect(drop(prices, NOTES_KEY)).toBe('mine')
    expect(drop(prices, groupKey('mine'))).toBe('mine')
    expect(drop(own('ideas'), groupKey('connected'))).toBe('connected')
    // and among itself as anywhere
    expect(drop(own('ideas'), folderKey(MINE, 'drafts'))).toEqual({ item: { fileId: 'ideas' }, under: { folderId: 'drafts' } })
    expect(drop(own('first'), NOTES_KEY)).toEqual({ item: { fileId: 'first' }, under: null })
    const first = arrowMove(rows, both, own('ideas'), 'ArrowUp')!
    expect(first.ok && [first.body, first.from, first.to]).toEqual([{ item: { fileId: 'ideas' }, under: null, after: null }, levelKey(MINE, null), levelKey(MINE, null)])
    expect(arrowMove(rows, both, own('ideas'), 'ArrowDown')).toMatchObject({ ok: true, body: { after: { fileId: 'songs' } }, at: 2 })
    expect(arrowMove(rows, both, folderKey(MINE, 'drafts'), 'ArrowUp')).toMatchObject({ ok: false, reason: 'edge' })
    // out of a folder it stays with the person: the top of it is the end
    expect(arrowMove(rows, both, own('songs'), 'ArrowLeft')).toMatchObject({ ok: false, reason: 'edge' })
    expect(canMove(rowOf(NOTES_KEY, rows))).toBe(false)
    expect(canMove(rowOf(own('ideas'), rows))).toBe(true)
  })
  test('a move shows at once there, and leaves the others as they are', () => {
    const next = applyMove(ownLevels, moveInto(aFile('ideas'), { of: MINE, folderId: null }, { folderId: 'drafts' }))
    expect(next.get(levelKey(MINE, null))!.items.map(({ name, below }) => [name, below])).toEqual([['drafts', 3], ['songs.md', 0]])
    expect(next.get(levelKey(MINE, 'drafts'))!.items.map(({ name }) => name)).toEqual(['old', 'first.md', 'ideas.md'])
    expect(next.get(levelKey(OURS, null))).toEqual(levels.get(levelKey(OURS, null))!)
  })
  test('the open one has its row there, before its level is read as well', () => {
    const data = { levels: ownLevels, folders: both }
    expect(openAt(data, { is: 'mine' }, null, 'p', mine)).toEqual({ key: NOTES_KEY, above: [groupKey('mine')] })
    expect(openAt(data, { is: 'file', id: 'first' }, null, 'p', mine)).toEqual({ key: own('first'), above: [groupKey('mine'), NOTES_KEY, folderKey(MINE, 'drafts')] })
    const early = { levels: new Map<string, TreeLevel>(), folders: both }
    expect(openAt(early, { is: 'file', id: 'far' }, theFile({ folderId: 'old' }), 'p', mine)).toEqual({ key: own('far'), above: [groupKey('mine'), NOTES_KEY, folderKey(MINE, 'drafts'), folderKey(MINE, 'old')] })
    expect(openAt(early, { is: 'folder', id: 'old' }, null, 'p', mine)!.key).toBe(folderKey(MINE, 'old'))
    // the place is not known yet, or it is somebody else's: no row
    expect(openAt(early, { is: 'file', id: 'far' }, theFile({}), 'p', null)).toBeNull()
  })
  test('something new goes where the person is: there, and nowhere else', () => {
    const data = { state: 'ready', levels: ownLevels, folders: both }
    const at = (opened: { isMine?: boolean; folderId?: string }, file: KnowledgeFile | null = null) => spotHere(data, { isMine: false, folderId: null, ...opened }, file, 'p', mine)
    expect(at({ isMine: true })).toEqual({ of: MINE, folderId: null })
    expect(at({ folderId: 'drafts' })).toEqual({ of: MINE, folderId: 'drafts' })
    expect(at({ folderId: 'research' })).toEqual(spot('research'))
    expect(at({}, theFile({ folderId: 'old' }))).toEqual({ of: MINE, folderId: 'old' })
    expect(at({}, theFile({ projectId: 'p', folderId: 'research' }))).toEqual(spot('research'))
    expect(at({})).toEqual(spot(null))
  })
  test('its rows take files, the name of the group does not', () => {
    expect(spotAt(rows, rowOf(NOTES_KEY, rows))).toEqual({ of: MINE, folderId: null })
    expect(spotAt(rows, rowOf(folderKey(MINE, 'drafts'), rows))).toEqual({ of: MINE, folderId: 'drafts' })
    expect(spotAt(rows, rowOf(own('first'), rows))).toEqual({ of: MINE, folderId: 'drafts' })
    expect(spotAt(rows, rowOf(groupKey('mine'), rows))).toBeUndefined()
  })
})
