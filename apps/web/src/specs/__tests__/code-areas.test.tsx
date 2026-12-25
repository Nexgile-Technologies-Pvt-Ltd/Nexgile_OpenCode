/**
 * RPO-6 in the project's settings: which folders of a large repository are indexed first. What the page works out (the
 * arranged list, the sentence of the index, why a save was refused) and the rows it draws; the clicks, the focus and two
 * people at once are in `e2e/specs-code-areas.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { CODE_AREA_LIMITS, PlatformApiError, type CodeAreas, type ProposedCodeArea } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { AreaRows } from '../components/CodeAreas'
import { areaProblem, couldBeFolder, folderText, holderOf, indexText, isStale, moved, needsAreas, overRoom, reasonText, sameFolders, typedFolder, withFolders, type AreaText } from '../components/code-areas-model'
import { render } from './fixtures'

const words = en as Record<string, string>
const say = (text: AreaText | null) => {
  if (!text) return null
  const count = text.values?.count
  const found = words[text.key] ?? words[`${text.key}_${count === 1 ? 'one' : 'other'}`]
  if (!found) throw new Error(`no words for ${text.key}`)
  return found.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (text.values?.[name] === undefined) throw new Error(`${text.key} has no ${name}`)
    return String(text.values[name])
  })
}

const LINKED: ProposedCodeArea = { path: 'systems/billing', files: 5000, reason: 'documents', linked: 34, changes: 2 }
const CHANGED: ProposedCodeArea = { path: 'web/請求', files: 1, reason: 'changes', linked: 0, changes: 410 }
const VIEW: CodeAreas = {
  repositoryId: '01900000-0000-7000-8000-000000000001',
  enabled: true,
  commitSha: 'a'.repeat(40),
  files: 90_000,
  areas: [
    { path: 'systems/claims', files: 12_000, indexed: 12_000 },
    { path: 'docs', files: 40_000, indexed: 30_000 },
  ],
  proposed: [LINKED, CHANGED],
  index: { files: 42_000, truncated: true },
  truncated: false,
  error: null,
}
const nothing = () => {}
const rows = (over: Partial<CodeAreas> = {}, draft?: readonly string[], busy = false) => {
  const view = { ...VIEW, ...over }
  return render(<AreaRows view={view} draft={draft ?? view.areas.map(a => a.path)} busy={busy} onMove={nothing} onRemove={nothing} onAdd={nothing} />)
}

describe('the arranged list', () => {
  test('a folder moves a place, never past an end; more folders come at the end, each once, 50 at most', () => {
    expect(moved(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b'])
    expect(moved(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c'])
    expect(moved(['a', 'b'], 'a', -1)).toEqual(['a', 'b'])
    expect(moved(['a', 'b'], 'b', 1)).toEqual(['a', 'b'])
    expect(moved(['a'], 'gone', 1)).toEqual(['a'])
    expect(withFolders(['a'], ['b', 'a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
    expect(withFolders([], Array.from({ length: 80 }, (_, i) => `f${i}`))).toHaveLength(CODE_AREA_LIMITS.areas)
    expect([sameFolders([], []), sameFolders(['a', 'b'], ['b', 'a']), sameFolders(['a'], ['a', 'b'])]).toEqual([true, false, false])
  })

  test('a typed folder is kept as the server keeps it', () => {
    expect(['  ./src/billing/ ', 'src\\billing', 'src', './', ' ', '/'].map(typedFolder)).toEqual(['src/billing', 'src/billing', 'src', '', '', ''])
  })

  test('a folder that no repository can have is said where it is typed, not only when the list is saved', () => {
    expect(['src/billing', 'packs/nightly 夜', 'a.b/<c>', '.github', 'x'.repeat(1000)].filter((f) => !couldBeFolder(typedFolder(f)))).toEqual([])
    expect(['', '/', '/tools', '../etc', 'src/../lib', 'src//lib', '.', '.git/hooks', 'x'.repeat(1001)].filter((f) => couldBeFolder(typedFolder(f)))).toEqual([])
  })
})

describe('how much is indexed', () => {
  test('in words: by area, from the root, all of it, before any workspace, and a list the workspace does not follow yet', () => {
    expect(say(indexText(VIEW))).toBe('42,000 of 90,000 files are indexed, chosen by area.')
    expect(say(indexText({ ...VIEW, areas: [] }))).toBe('42,000 of 90,000 files are indexed: those nearest the root of the repository.')
    expect(say(indexText({ ...VIEW, areas: [{ path: 'src', files: 3, indexed: null }] }))).toBe('42,000 of 90,000 files are indexed. The workspace follows this list at its next refresh.')
    expect(say(indexText({ ...VIEW, index: { files: 90_000, truncated: false } }))).toBe('All 90,000 files are indexed, so no folder has to come first.')
    expect(say(indexText({ ...VIEW, files: 1, areas: [], index: { files: 1, truncated: false } }))).toBe('The 1 file of this repository is indexed, so no folder has to come first.')
    expect(say(indexText({ ...VIEW, areas: [], index: null }))).toBe('This repository has 90,000 files of code. No workspace has indexed it yet.')
    expect(say(indexText({ ...VIEW, areas: [], files: 300, index: null }))).toBe('This repository has 300 files of code. There is room for all of them, so no folder has to come first.')
    expect(say(indexText({ ...VIEW, files: null, index: null }))).toBe('No workspace has indexed this repository yet.')
    expect(say(indexText({ ...VIEW, files: null }))).toBe('42,000 files are indexed, not all.')
  })

  test('a list is asked for only where files may not all have room, or there is one', () => {
    expect(needsAreas({ ...VIEW, areas: [] })).toBe(true)
    expect(needsAreas({ ...VIEW, areas: [], index: { files: 90_000, truncated: false } })).toBe(false)
    expect(needsAreas({ ...VIEW, index: { files: 90_000, truncated: false } })).toBe(true)
    expect(needsAreas({ files: 20_000, areas: [], index: null })).toBe(false)
    expect(needsAreas({ files: 20_001, areas: [], index: null })).toBe(true)
    expect(needsAreas({ files: null, areas: [], index: null })).toBe(true)
  })

  test('the files of a folder: indexed or not, gone, not known, not saved', () => {
    expect(say(folderText({ files: 12_000, indexed: 12_000 }, VIEW))).toBe('12,000 files, all indexed')
    expect(say(folderText({ files: 12_000, indexed: 9 }, VIEW))).toBe('9 of 12,000 files indexed')
    expect(say(folderText({ files: 1, indexed: null }, VIEW))).toBe('1 file')
    expect(say(folderText({ files: 0, indexed: 0 }, VIEW))).toBe('The default branch has no code in this folder.')
    // of a list that is not whole nobody can say that
    expect(say(folderText({ files: 0, indexed: null }, { error: null, truncated: true }))).toBe('0 files')
    expect(folderText({ files: null, indexed: null }, VIEW)).toBeNull()
    // the server counts the files of a folder inside another one of the list for that one
    expect(say(folderText({ files: 0, indexed: 0 }, VIEW, 'legacy/tariff'))).toBe('It is inside legacy/tariff above, so it adds nothing here.')
    const list = ['legacy/tariff', 'legacy/tariffs', 'legacy/tariff/m001', 'legacy']
    expect(list.map((_, at) => holderOf(list, at))).toEqual([null, null, 'legacy/tariff', null])
    expect(say(folderText(undefined, VIEW))).toBe('Not saved yet')
    expect(say(reasonText(LINKED))).toBe('5,000 files. Links from documents: 34.')
    expect(say(reasonText(CHANGED))).toBe('1 file. Changes in the last year: 410.')
  })

  test('a list with more files than there is room for says so', () => {
    const files = (f: string) => VIEW.areas.find(a => a.path === f)?.files
    expect(say(overRoom(['systems/claims', 'docs'], files, VIEW))).toBe('These folders have 52,000 files, and there is room for about 42,000. The last ones are indexed only in part, or not at all.')
    expect(overRoom(['systems/claims', 'typed'], files, VIEW)).toBeNull()
    expect(overRoom(['docs'], files, { index: null })).toBeNull()
  })
})

describe('the rows', () => {
  test('the folders in order with their numbers, buttons named for each, the ends of the list closed', () => {
    const html = rows()
    expect([...html.matchAll(/data-code-area="([^"]+)"/g)].map(m => m[1])).toEqual(['systems/claims', 'docs'])
    expect(html).toContain('30,000 of 40,000 files indexed')
    expect(html).toContain('aria-label="Move systems/claims down"')
    expect(html).toContain('aria-label="Take docs off the list"')
    // the first cannot go up, the last cannot go down
    expect(html.match(/<button[^>]*disabled=""[^>]*>/g)!.map(b => /aria-label="([^"]+)"/.exec(b)![1])).toEqual(['Move systems/claims up', 'Move docs down'])
    expect(html).toContain('data-code-areas-over')
  })

  test('the proposal: why, Add all for more than one, and what is on the list already is not proposed', () => {
    const html = rows()
    expect(html).toContain('data-code-areas-proposed="2"')
    expect(html).toContain('5,000 files. Links from documents: 34.')
    expect(html).toContain('aria-label="Add web/請求"')
    expect(html).toContain('data-code-areas-add-all')
    const one = rows({}, ['systems/billing'])
    expect(one).toContain('data-code-areas-proposed="1"')
    expect(one).not.toContain('data-code-areas-add-all')
    expect(one).toContain('5,000 files')
    expect(rows({ proposed: [] })).not.toContain('data-code-areas-proposed')
  })

  test('names are text; an empty list, a full one, a save on its way, and the switch off', () => {
    const html = rows({ areas: [{ path: 'src/<img src=x onerror=alert(1)>', files: 1, indexed: 1 }], proposed: [] })
    expect(html).not.toContain('<img')
    expect(html).toContain('src/&lt;img src=x onerror=alert(1)&gt;')
    expect(rows({ areas: [] })).toContain('No folder comes first: the files nearest the root are indexed first.')
    const full = rows({}, Array.from({ length: CODE_AREA_LIMITS.areas }, (_, i) => `f${i}`))
    expect(full).toContain('A repository can have at most 50 folders here.')
    expect(full.match(/<button[^>]*disabled=""[^>]*data-code-area-add=""/g)).toHaveLength(2)
    expect(rows({}, undefined, true).match(/<button(?![^>]*disabled="")/g)).toBeNull()
    const off = rows({ enabled: false, proposed: [] })
    expect(off).toContain('data-code-area="docs"')
    expect(off).not.toContain('<button')
  })
})

describe('a refused save', () => {
  const refused = (code: string, details?: unknown, status = 409) => new PlatformApiError({ status, code: code as never, message: 'x', requestId: 'r', details })
  test('says why, with the folder', () => {
    expect(say(areaProblem(refused('conflict', { reason: 'folder_not_found', folder: 'src/x' })))).toBe('Nothing was saved: the default branch has no folder src/x. Names are case-sensitive.')
    expect(say(areaProblem(refused('conflict', { reason: 'never_counted', folder: 'node_modules' })))).toBe('Nothing was saved: files in node_modules are never read, so it cannot come first.')
    for (const reason of ['repository_removed', 'gitlab_access_unavailable', 'azure_devops_access_unavailable', 'bitbucket_access_unavailable', 'missing_scope']) expect([reason, typeof words[areaProblem(refused('conflict', { reason })).key]]).toEqual([reason, 'string'])
    expect(say(areaProblem(refused('validation_failed', [], 400)))).toBe('Enter a folder of the repository, such as src/billing.')
    expect(areaProblem(refused('unavailable', undefined, 503))).toMatchObject({ retryable: true })
    expect(areaProblem(refused('forbidden', undefined, 403))).toMatchObject({ notAllowed: true })
  })

  test('only a list that somebody changed meanwhile is read again', () => {
    expect(isStale(refused('conflict', { reason: 'changed' }))).toBe(true)
    expect(isStale(refused('conflict', { reason: 'folder_not_found' }))).toBe(false)
    expect(isStale(refused('unavailable', { reason: 'changed' }, 503))).toBe(false)
  })
})
