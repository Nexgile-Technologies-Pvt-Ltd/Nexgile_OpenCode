/**
 * KB-2 without a browser: the folder tree's rows and keyboard, each folder's path, where a folder may go, the words of
 * a folder's refusals, what the tree, the folder actions, a file's row and a search hit show, an upload into a folder,
 * and what an agent's proposal to move knowledge says. Dragging, the forms and live updates run in the browser test
 * (e2e/specs/specs-knowledge-folders.e2e.ts).
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type AgentChatProposal, type AgentChatTarget, type KnowledgeFile, type KnowledgeFolder, type KnowledgeHit, type PlatformErrorCode } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { confirmCopy, proposalLine, type ConfirmedProposal } from '../../agent/chat/proposals'
import { FolderActions, FolderTree, MoveToFolder } from '../KnowledgeFolders'
import { FileRow, type FileRowProps } from '../FileRow'
import { SearchHits } from '../SearchHits'
import { ancestorsOf, childrenOf, folderDepth, folderHeight, folderMoveRefusal, folderMoveTargets, folderNameKey, folderPath, folderTreeKey, mayAddFolderUnder, orderFolders, visibleFolderRows } from '../folders-model'
import { knowledgeProblem } from '../model'
import { uploadKnowledgeFiles } from '../upload'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const PROJECT = '00000000-0000-4000-8000-000000000501'
const SCRIPT = '<script>alert(1)</script>'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function folder(n: number, name: string, parent: number | null = null, over: Partial<KnowledgeFolder> = {}): KnowledgeFolder {
  return {
    id: id(n),
    projectId: PROJECT,
    parentId: parent === null ? null : id(parent),
    name,
    fileCount: 0,
    folderCount: 0,
    createdBy: null,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    ...over,
  }
}

/** Interviews (2025 (March), 2024), archive, Zebra; given out of order. */
const TREE: KnowledgeFolder[] = [folder(5, 'Zebra'), folder(3, '2025', 1), folder(1, 'Interviews', null, { fileCount: 3 }), folder(4, '2024', 1), folder(2, 'archive'), folder(6, 'March', 3)]

/** A chain five levels deep: L1 › L2 › L3 › L4 › L5. */
const CHAIN: KnowledgeFolder[] = [1, 2, 3, 4, 5].map((n) => folder(10 + n, `L${n}`, n === 1 ? null : 10 + n - 1))

function file(over: Partial<KnowledgeFile> = {}): KnowledgeFile {
  return {
    id: id(900),
    projectId: PROJECT,
    name: 'interview-ann.md',
    kind: 'file',
    status: 'ready',
    currentVersion: 1,
    contentType: 'text/markdown',
    sizeBytes: 1024,
    description: null,
    refused: null,
    failedReason: null,
    createdBy: null,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    documentId: null,
    folderId: null,
    source: null,
    readingReport: [], pictures: 0,
    languages: [],
    language: null,
    documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null,
    personalData: null, replacedBy: null, reading: null, attachedTo: null, attachedFiles: 0,
    ...over,
  }
}

function rowProps(over: Partial<FileRowProps> = {}): FileRowProps {
  const none = () => undefined
  return {
    file: file(),
    orgId: ORG,
    canManage: true,
    locale: 'en',
    addedBy: 'Eddie Editor',
    expanded: false,
    versions: null,
    confirmingDelete: false,
    busy: false,
    onToggleVersions: none,
    onRetry: none,
    onAskDelete: none,
    onDelete: none,
    onCancelDelete: none,
    ...over,
  }
}

describe('the tree', () => {
  test('parents before their folders, each level by name in any case and with numbers in order', () => {
    expect(orderFolders(TREE).map((f) => f.name)).toEqual(['archive', 'Interviews', '2024', '2025', 'March', 'Zebra'])
    expect(childrenOf(TREE, null).map((f) => f.name)).toEqual(['archive', 'Interviews', 'Zebra'])
    expect(childrenOf(TREE, id(1)).map((f) => f.name)).toEqual(['2024', '2025'])
    // a folder whose parent is not in the list (a stale answer) shows at the top rather than nowhere
    expect(childrenOf([folder(7, 'Lost', 99)], null).map((f) => f.name)).toEqual(['Lost'])
  })

  test("a closed folder's folders do not show; rows carry their level and place among their siblings", () => {
    const closed = visibleFolderRows(TREE, new Set())
    expect(closed.map((r) => [r.folder.name, r.level, r.posinset, r.setsize, r.hasChildren, r.expanded])).toEqual([
      ['archive', 1, 1, 3, false, false],
      ['Interviews', 1, 2, 3, true, false],
      ['Zebra', 1, 3, 3, false, false],
    ])
    const open = visibleFolderRows(TREE, new Set([id(1), id(3)]))
    expect(open.map((r) => `${r.level}:${r.folder.name}`)).toEqual(['1:archive', '1:Interviews', '2:2024', '2:2025', '3:March', '1:Zebra'])
    // a folder that is open but has no folders is not marked open
    expect(visibleFolderRows(TREE, new Set([id(2)]))[0]!.expanded).toBe(false)
  })

  test('paths, levels and heights', () => {
    expect(folderPath(TREE, id(6))).toEqual(['Interviews', '2025', 'March'])
    expect(folderPath(TREE, null)).toEqual([])
    expect(folderPath(TREE, id(99))).toEqual([])
    expect(ancestorsOf(TREE, id(6))).toEqual([id(3), id(1)])
    expect(folderDepth(TREE, id(1))).toBe(1)
    expect(folderDepth(CHAIN, id(15))).toBe(5)
    expect(folderHeight(TREE, id(1))).toBe(3)
    expect(folderHeight(TREE, id(2))).toBe(1)
    // a cycle in a stale answer ends instead of looping
    const loop = [folder(1, 'A', 2), folder(2, 'B', 1)]
    expect(folderPath(loop, id(1))).toEqual(['B', 'A'])
    expect(folderHeight(loop, id(1))).toBeGreaterThan(0)
  })

  test('a new folder goes at most five levels deep', () => {
    expect(mayAddFolderUnder(CHAIN, null)).toBe(true)
    expect(mayAddFolderUnder(CHAIN, id(14))).toBe(true)
    expect(mayAddFolderUnder(CHAIN, id(15))).toBe(false)
  })

  test('a folder never goes into itself or one of its folders, nor past five levels; nowhere it already is', () => {
    expect(folderMoveRefusal(TREE, id(1), id(1))).toBe('cycle')
    expect(folderMoveRefusal(TREE, id(1), id(6))).toBe('cycle')
    expect(folderMoveRefusal(TREE, id(3), id(1))).toBe('same')
    expect(folderMoveRefusal(TREE, id(1), null)).toBe('same')
    expect(folderMoveRefusal(TREE, id(6), null)).toBe(null)
    expect(folderMoveRefusal(TREE, id(1), id(5))).toBe(null)
    // Interviews takes three levels: under L3 it would reach level 6
    const both = [...TREE, ...CHAIN]
    expect(folderMoveRefusal(both, id(1), id(12))).toBe(null)
    expect(folderMoveRefusal(both, id(1), id(13))).toBe('tooDeep')
    expect(folderMoveTargets(TREE, id(1))).toEqual([id(2), id(5)])
    expect(folderMoveTargets(TREE, id(6))).toEqual([null, id(2), id(1), id(4), id(5)])
  })

  test('the keyboard: arrows, Home and End, Right opens then enters, Left closes then goes up', () => {
    const closed = visibleFolderRows(TREE, new Set())
    expect(folderTreeKey('ArrowDown', closed, null)).toEqual({ focus: id(2) })
    expect(folderTreeKey('ArrowUp', closed, id(2))).toEqual({ focus: null })
    expect(folderTreeKey('ArrowUp', closed, null)).toEqual({ focus: null })
    expect(folderTreeKey('End', closed, null)).toEqual({ focus: id(5) })
    expect(folderTreeKey('ArrowDown', closed, id(5))).toEqual({ focus: id(5) })
    expect(folderTreeKey('Home', closed, id(5))).toEqual({ focus: null })
    expect(folderTreeKey('ArrowRight', closed, id(1))).toEqual({ focus: id(1), expand: id(1) })
    expect(folderTreeKey('ArrowRight', closed, id(2))).toEqual({ focus: id(2) })
    const open = visibleFolderRows(TREE, new Set([id(1)]))
    expect(folderTreeKey('ArrowRight', open, id(1))).toEqual({ focus: id(4) })
    expect(folderTreeKey('ArrowLeft', open, id(4))).toEqual({ focus: id(1) })
    expect(folderTreeKey('ArrowLeft', open, id(1))).toEqual({ focus: id(1), collapse: id(1) })
    expect(folderTreeKey('ArrowLeft', open, id(2))).toEqual({ focus: null })
    expect(folderTreeKey('a', open, id(2))).toBe(null)
  })

  test("a folder's name: the file name's rules, at most 100 characters; other scripts and emoji are names too", () => {
    expect(folderNameKey('Interviews')).toBe(null)
    expect(folderNameKey('  Interviews  ')).toBe(null)
    expect(folderNameKey('インタビュー 🎤')).toBe(null)
    expect(folderNameKey('x'.repeat(100))).toBe(null)
    expect(folderNameKey('x'.repeat(101))).toBe('specs.knowledge.folders.errors.nameInvalid')
    expect(folderNameKey('')).toBe('specs.knowledge.folders.errors.nameInvalid')
    expect(folderNameKey('   ')).toBe('specs.knowledge.folders.errors.nameInvalid')
    expect(folderNameKey('a/b')).toBe('specs.knowledge.folders.errors.nameInvalid')
    expect(folderNameKey('a\\b')).toBe('specs.knowledge.folders.errors.nameInvalid')
    expect(folderNameKey('Reports\u202Efdp')).toBe('specs.knowledge.folders.errors.nameInvalid')
    expect(en('specs.knowledge.folders.errors.nameInvalid', { max: 100 })).toBe('Give the folder a name of up to 100 characters, without / or \\, control characters or text-direction characters.')
  })
})

describe("a folder's refusals in words", () => {
  const words = (code: PlatformErrorCode, details?: Record<string, unknown>, status = 409) => {
    const problem = knowledgeProblem(new PlatformApiError({ status, code, message: 'x', ...(details ? { details } : {}) }))
    return en(problem.key, { max: 5, ...problem.values })
  }

  test('not empty, a cycle, too deep, the limit, a name taken, and the kill switch', () => {
    expect(words('folder_not_empty', { files: 3, folders: 0 })).toBe('This folder still holds files or folders. Move or delete them first.')
    expect(words('tree_invalid', { reason: 'cycle' })).toBe('A folder cannot go into itself or into one of its own folders.')
    expect(words('tree_invalid', { reason: 'too_deep', max: 5 })).toBe('Folders go at most 5 levels deep.')
    expect(words('limit_reached', { limit: 'knowledge_folders', max: 500 }, 422)).toBe('There are as many folders here as there can be (500). Delete a folder before adding another.')
    expect(words('name_taken', { field: 'name' })).toBe('Another folder there has this name.')
    expect(words('feature_disabled', { flag: 'specs.knowledge_folders' }, 403)).toBe('Knowledge folders are turned off for now. The folders and the files in them still show.')
    // the other knowledge refusals keep their words
    expect(words('feature_disabled', { flag: 'specs.knowledge' }, 403)).toBe(en('specs.knowledge.errors.disabled'))
    expect(words('limit_reached', { limit: 'knowledge_project_files', max: 1000 }, 422)).toBe(en('specs.knowledge.errors.limitReached'))
  })
})

describe('what the page shows', () => {
  test('the tree: All files first, each folder a treeitem with its level, place and count; names are text', () => {
    const folders = [...TREE, folder(8, SCRIPT, null, { fileCount: 1 })]
    const html = render(<FolderTree folders={folders} selected={id(3)} onSelect={() => undefined} canManage onDropFile={() => undefined} onDropFolder={() => undefined} onRefused={() => undefined} />)
    expect(html).toContain('role="tree"')
    expect(html).toContain(`aria-label="${en('specs.knowledge.folders.tree')}"`)
    expect(textOf(html)).toStartWith('All files')
    // the folder shown (2025) is selected, its parent open so it shows, and it alone is in the tab order
    expect(html).toMatch(/data-knowledge-folder="00000000-0000-4000-8000-000000000003"[^>]*/)
    expect(html).toMatch(/aria-level="3"[^>]*aria-posinset="2"[^>]*aria-setsize="2"[^>]*aria-selected="true"[^>]*tabindex="0"/)
    expect(html).toMatch(/aria-level="2"[^>]*aria-posinset="3"[^>]*aria-setsize="4"[^>]*aria-selected="false"[^>]*aria-expanded="true"[^>]*data-knowledge-folder="00000000-0000-4000-8000-000000000001"/)
    // All files is the root the folders sit under, always open
    expect(html).toMatch(/aria-level="1"[^>]*aria-selected="false"[^>]*aria-expanded="true"[^>]*data-knowledge-folder-all=""/)
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1)
    expect(textOf(html)).toContain('Interviews 3 files')
    expect(textOf(html)).toContain(`${SCRIPT} 1 file`)
    expect(html).not.toContain('<script>')
    expect(html).toContain('draggable="true"')
  })

  test("a reader's tree takes no drags", () => {
    const html = render(<FolderTree folders={TREE} selected={null} onSelect={() => undefined} canManage={false} onDropFile={() => undefined} onDropFolder={() => undefined} onRefused={() => undefined} />)
    expect(html).not.toContain('draggable="true"')
    expect(html).toMatch(/data-knowledge-folder-all=""/)
    expect(html).toMatch(/aria-selected="true"[^>]*tabindex="0"/)
  })

  test('the actions: New folder at the top; Rename, Move… and Delete for the folder shown; no new folder past five levels', () => {
    const none = async () => ({ ok: true as const })
    const props = { onCreate: none, onRename: none, onMove: none, onDelete: none }
    const top = textOf(render(<FolderActions folders={TREE} selected={null} {...props} />))
    expect(top).toBe('New folder')
    const shown = render(<FolderActions folders={TREE} selected={id(1)} {...props} />)
    expect(textOf(shown)).toBe('New folder here Rename Move… Delete')
    expect(shown).toContain('aria-label="Rename the folder Interviews"')
    expect(shown).toContain('aria-label="Delete the folder Interviews"')
    const deepest = render(<FolderActions folders={CHAIN} selected={id(15)} {...props} />)
    expect(deepest).toMatch(/data-knowledge-folder-new=""[^>]*|disabled=""[^>]*data-knowledge-folder-new/)
    expect(textOf(deepest)).toContain('Folders go at most 5 levels deep.')
  })

  test('the selected folder actions and New folder trigger share the same popover', () => {
    const none = async () => ({ ok: true as const })
    const selected = id(1)
    const html = render(
      <FolderActions folders={TREE} selected={selected} onCreate={none} onRename={none} onMove={none} onDelete={none} renderTree={(renderActions, newFolderButton) => (
        <>{newFolderButton}<FolderTree folders={TREE} selected={selected} onSelect={() => undefined} canManage onDropFile={() => undefined} onDropFolder={() => undefined} onRefused={() => undefined} renderActions={renderActions} /></>
      )} />,
    )
    const tree = html.slice(html.indexOf('<ul'), html.indexOf('</ul>'))
    const row = tree.match(/<li\b[^>]*aria-selected="true"[^>]*>[\s\S]*?<\/li>/)?.[0] ?? ''
    expect(row).toContain('aria-label="Rename the folder Interviews"')
    expect(row).toContain('aria-label="Move the folder Interviews"')
    expect(row).toContain('aria-label="Delete the folder Interviews"')
    expect(row).toContain('lucide-trash-2')
    expect(tree).not.toContain('data-knowledge-folder-new')
    expect(textOf(html.slice(0, html.indexOf('<ul')))).toBe('New folder')
    const popoverId = html.match(/id="([^"]+)" popover="auto"/)?.[1]
    expect(popoverId).toBeDefined()
    expect(html.split(`aria-controls="${popoverId}"`).length - 1).toBe(4)
  })

  test("a file's Move… form lists No folder and every folder but its own, by path", () => {
    const html = render(<MoveToFolder folders={TREE} fileName="interview-ann.md" current={id(1)} busy={false} error={null} onMove={() => undefined} onCancel={() => undefined} />)
    const options = [...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])
    expect(options).toEqual(['Choose…', 'No folder', 'archive', 'Interviews / 2024', 'Interviews / 2025', 'Interviews / 2025 / March', 'Zebra'])
    expect(html).toContain('aria-label="Move interview-ann.md to a folder"')
    const filed = render(<MoveToFolder folders={TREE} fileName="a.md" current={null} busy error="Another folder there has this name." onMove={() => undefined} onCancel={() => undefined} />)
    expect(filed).not.toContain('>No folder<')
    expect(filed).toContain('role="alert"')
    expect(filed).toContain('Moving…')
  })

  test("a file's row: its folder path in All files; Move… and dragging for people who may change files", () => {
    const html = render(<FileRow {...rowProps({ file: file({ folderId: id(3) }), folderPath: ['Interviews', '2025'], folders: TREE, onMove: () => undefined })} />)
    expect(textOf(html)).toContain('In Interviews / 2025')
    expect(html).toContain('draggable="true"')
    expect(html).toContain('aria-label="Move interview-ann.md to a folder"')
    const reader = render(<FileRow {...rowProps({ canManage: false, folderPath: ['Interviews'], folders: TREE, onMove: () => undefined })} />)
    expect(textOf(reader)).toContain('In Interviews')
    expect(reader).not.toContain('draggable')
    expect(reader).not.toContain('data-knowledge-file-move=""')
    // with no folders yet there is nothing to move it to
    const bare = render(<FileRow {...rowProps({ folders: [], onMove: () => undefined })} />)
    expect(bare).not.toContain('data-knowledge-file-move=""')
    const open = render(<FileRow {...rowProps({ folders: TREE, onMove: () => undefined, movingOpen: true })} />)
    expect(open).toContain('data-knowledge-file-move-form=""')
  })

  test("a search hit names its file's folders", () => {
    const hits: KnowledgeHit[] = [
      { fileId: id(900), name: 'interview-ann.md', version: 1, projectId: PROJECT, folderPath: ['Interviews', '2025'], headingPath: ['Pains'], snippet: 'Slow exports', score: 1 },
      { fileId: id(901), name: 'glossary.md', version: 1, projectId: null, folderPath: [], headingPath: [], snippet: 'A word', score: 0.5 },
    ]
    const html = render(<SearchHits hits={hits} query="exports" />)
    expect(textOf(html)).toContain('interview-ann.md In Interviews / 2025 Pains Slow exports')
    expect((html.match(/data-knowledge-hit-folder/g) ?? []).length).toBe(1)
  })
})

describe('an upload into a folder', () => {
  test('the upload names the folder shown; without one it names none', async () => {
    const bodies: unknown[] = []
    const client = {
      call: async (route: string, input: { body?: unknown }) => {
        if (route.endsWith('.upload')) bodies.push(input.body)
        return { files: [], uploads: [] }
      },
    }
    const picked = { name: 'a.md', size: 1, type: 'text/markdown', slice: () => new Blob(['a']) }
    const deps = { client: client as never, hash: async () => '0'.repeat(64), put: async () => undefined }
    await uploadKnowledgeFiles(deps, { orgId: ORG, projectId: PROJECT }, [picked], { folderId: id(1) })
    await uploadKnowledgeFiles(deps, { orgId: ORG, projectId: PROJECT }, [picked], { folderId: null })
    expect(bodies).toEqual([
      { files: [{ name: 'a.md', contentType: 'text/markdown', sizeBytes: 1, sha256: '0'.repeat(64) }], folderId: id(1) },
      { files: [{ name: 'a.md', contentType: 'text/markdown', sizeBytes: 1, sha256: '0'.repeat(64) }] },
    ])
  })
})

describe("an agent's proposal to move knowledge", () => {
  const notes: AgentChatTarget = { type: 'knowledge_file', id: id(900), label: 'interview-ann.md' }
  const interviews: AgentChatTarget = { type: 'knowledge_folder', id: id(1), label: 'Interviews' }

  test('it says the folder it goes in, or that it leaves every folder, and the confirmation says the same', () => {
    const into: AgentChatProposal = { id: 'p1', kind: 'move', summary: 's', target: notes, to: interviews, applied: null }
    const out: AgentChatProposal = { id: 'p2', kind: 'move', summary: 's', target: interviews, to: null, applied: null }
    expect(proposalLine(into, en)).toBe('Move interview-ann.md into the knowledge folder Interviews')
    expect(proposalLine(out, en)).toBe('Move Interviews to the top of the knowledge files')
    expect(confirmCopy(into as ConfirmedProposal, en)).toMatchObject({ title: 'Move “interview-ann.md”?', description: 'It goes into the knowledge folder Interviews, with everything it holds.', danger: false })
    expect(confirmCopy(out as ConfirmedProposal, en).description).toBe("It goes to the top of the project's knowledge files, in no folder.")
  })
})
