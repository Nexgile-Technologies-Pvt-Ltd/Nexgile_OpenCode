/** The page **Bring your setup** (CLI-9): how entries become lines, their words, and what the browser reads of a home folder. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { lookAtSetup } from '@nexgile/shared/setup-import'
import { SETUP_KINDS, SETUP_NOTES, type SetupItem, type SetupLook, type SetupNote } from '@nexgile/shared/setup-import/types'
import en from '@nexgile/shared/i18n/locales/en.json'
import { SETUPS, writeFiles } from '../../../../../../shared/src/setup-import/__tests__/homes'
import { canTake, groupItems, highlightsOf, isTicked, keysOf, matches } from '../groups'
import { filesOfDrop, filesOfField, homeOfFiles, homeOfSentFile, systemOf, TooManyFilesError } from '../picked-files'
import { becomesText, highlightText, kindTitle, namesText, noteText, problemText, titleOf, type NoteWords, type Translate } from '../words'

setupI18n()
const t = i18n.t.bind(i18n) as unknown as Translate
const words: NoteWords = { action: id => `<${id}>`, key: hotkey => hotkey.toUpperCase() }
const made: string[] = []
afterAll(() => { for (const folder of made) rmSync(folder, { recursive: true, force: true }) })
const folder = (): string => { const path = mkdtempSync(join(tmpdir(), 'bring-setup-')); made.push(path); return path }

const item = (given: Partial<SetupItem> & Pick<SetupItem, 'kind' | 'name'>): SetupItem => ({
  id: `${given.scope ?? 'person'}:claude:${given.kind}:${given.name}`, scope: 'person', tool: 'claude', from: `~/.claude/${given.name}`, becomes: `~/ours/${given.name}`, state: 'new', isTicked: true, notes: [], print: 'p', ...given,
})
const lookOf = (tools: Array<keyof typeof SETUPS>): SetupLook => {
  const [home, shop, config] = [folder(), folder(), folder()]
  for (const tool of tools) { writeFiles(home, SETUPS[tool].home, shop); writeFiles(shop, SETUPS[tool].repository, shop) }
  return lookAtSetup({ projectRoot: shop, homeDir: home, configDir: config, workspaceRoot: join(config, 'one'), platform: 'linux', keys: { platform: 'linux', actions: { 'chat.stopProcessing': 'escape', 'app.commandPalette': 'mod+k' } } }).look
}

describe('lines of the table', () => {
  test('every entry is in exactly one line, in the order of the kinds, the repository before the person', () => {
    const { items } = lookOf(Object.keys(SETUPS) as Array<keyof typeof SETUPS>)
    const { groups, here, left } = groupItems(items)
    const shown = [...groups.flatMap(group => group.items), ...here, ...left.flatMap(line => line.items)]
    expect(shown.map(entry => entry.id).sort()).toEqual(items.map(entry => entry.id).sort())
    const places = groups.map(group => SETUP_KINDS.indexOf(group.kind) * 2 + (group.scope === 'repository' ? 0 : 1))
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(groups.every(group => group.takeable.every(canTake))).toBe(true)
  })

  test('nothing gives no line, and one entry gives one', () => {
    expect(groupItems([])).toEqual({ groups: [], here: [], left: [] })
    expect(groupItems([item({ kind: 'command', name: 'fix' })]).groups).toHaveLength(1)
  })

  test('a tick is what the look offers, until a person changes it; what cannot be taken over is never ticked', () => {
    const one = item({ kind: 'command', name: 'fix' })
    expect(isTicked(one, new Map())).toBe(true)
    expect(isTicked(one, new Map([[one.id, false]]))).toBe(false)
    expect(isTicked({ ...one, state: 'cannot' }, new Map([[one.id, true]]))).toBe(false)
  })

  test('the search finds a name, a file and what would run, with all of its words', () => {
    const hook = item({ kind: 'hook', name: 'claude.stop.1', from: '~/.claude/settings.json', text: './scripts/format.sh' })
    for (const [query, isFound] of [['FORMAT', true], ['settings format', true], ['/fix', false]] as const) expect(matches(hook, query)).toBe(isFound)
    expect(matches(item({ kind: 'command', name: 'fix' }), '/fix')).toBe(true)
  })

  test('keys are counted for sources that can be taken over', () => {
    const source = item({ kind: 'source', name: 'a', secrets: [{ place: 'env', name: 'A' }, { place: 'env', name: 'B' }] })
    expect(keysOf([source, { ...source, state: 'cannot' }, item({ kind: 'source', name: 'b' })])).toBe(2)
  })
})

describe('words', () => {
  test('what the target picture says, in its words', () => {
    const { groups } = groupItems([
      item({ kind: 'instructions', scope: 'repository', name: 'claude-AGENTS', from: 'AGENTS.md' }),
      item({ kind: 'instructions', scope: 'repository', name: 'claude-api', from: '.claude/rules/api.md', paths: ['src/api/**'] }),
      ...['release', 'changelog', 'seed'].map(name => item({ kind: 'command', name })),
      item({ kind: 'command', name: 'lint-fix', state: 'exists', isTicked: false }),
      item({ kind: 'hook', name: 'claude.posttooluse.1', part: 'PostToolUse', when: 'afterEdit', text: './scripts/format.sh', isOff: true, isTicked: false }),
      item({ kind: 'permission', name: 'Allow everything', state: 'cannot', isTicked: false, rights: 'fewer', notes: [{ key: 'becomesAsk', params: { rule: 'Allow everything' } }] }),
    ].map(entry => (entry.kind === 'permission' ? { ...entry, state: 'same' as const } : entry)))
    const text = groups.map(group => [kindTitle(t, group.kind, group.items.length), namesText(t, group.items), becomesText(t, group, false), ...highlightsOf(group).map(highlight => highlightText(t, highlight, words))])
    expect(text).toEqual([
      ['Instructions', 'AGENTS.md, api.md for src/api/**', 'Instructions of the repository, 1 rule with its paths'],
      ['4 commands', '/release, /changelog, /seed, /lint-fix', 'Your own commands', '/lint-fix exists here: keep ours'],
      ['1 hook', 'after each edit: ./scripts/format.sh', 'A hook, switched off'],
      ['Permissions', 'Allow everything', '“Allow everything” becomes ask', 'Fewer rights than there'],
    ])
  })

  test('a cloud workspace has no person of its own: the same line names the workspace', () => {
    const [group] = groupItems([item({ kind: 'command', name: 'fix' })]).groups
    expect(becomesText(t, group!, true)).toBe('Commands of this workspace')
  })

  test('keys of the keyboard: how many, which one has another use, and actions by their names', () => {
    const taken: SetupNote = { key: 'keyTaken', params: { key: 'mod+k', action: 'app.commandPalette' } }
    const [group] = groupItems([item({ kind: 'key', name: 'a' }), item({ kind: 'key', name: 'b', isTicked: false, notes: [taken] })]).groups
    expect(becomesText(t, group!, false)).toBe('1 of 2')
    expect(highlightsOf(group!).map(highlight => highlightText(t, highlight, words))).toEqual(['MOD+K has another use here'])
    expect(noteText(t, taken, words)).toBe('MOD+K runs “<app.commandPalette>” here. A tick gives it the new use.')
  })

  test('a long hook is cut in the short list only, and one without a known moment is named by its event', () => {
    const hook = item({ kind: 'hook', name: 'x', part: 'errorOccurred', when: 'other', text: `echo ${'a'.repeat(200)}\necho two` })
    expect(titleOf(t, hook)).toBe(`on errorOccurred: echo ${'a'.repeat(200)}`)
    expect(namesText(t, [hook])).toHaveLength(60)
    expect(namesText(t, [hook])).toEndWith('…')
  })

  test('every reason that a look gives for the six tools has its sentence, with every value in it', () => {
    const { items } = lookOf(Object.keys(SETUPS) as Array<keyof typeof SETUPS>)
    for (const entry of items) {
      for (const note of entry.notes) {
        const text = noteText(t, note, words)
        expect(text, `${entry.id} ${note.key}`).not.toMatch(/settings\.bringSetup|\{\{|undefined/)
      }
      expect(titleOf(t, entry)).not.toMatch(/settings\.bringSetup|\{\{|undefined/)
    }
  })

  test('every reason and every problem of the module has words', () => {
    const texts = en as Record<string, string>
    for (const key of SETUP_NOTES) expect(texts[`settings.bringSetup.notes.${key}`] ?? texts[`settings.bringSetup.notes.${key}_other`], key).toBeString()
    for (const reason of ['changed', 'gone', 'locked', 'full', 'failed', 'noRight'] as const) expect(problemText(t, { id: 'x', reason, detail: 'the disk is full' })).not.toContain('settings.')
  })
})

describe('a home folder in the browser', () => {
  const picked = (path: string, text: string | Uint8Array) => ({ path, file: new File([text as BlobPart], path.split('/').at(-1)!) })
  const there = { name: 'shop' }

  test('keys leave no trace, chats and sign-ins are not read, and a picked `.claude` is the same as a dropped home folder', async () => {
    const files = [
      picked('.claude/commands/fix.md', 'Repair $ARGUMENTS'),
      picked('.claude/settings.json', JSON.stringify({ env: { API_KEY: 'made-up-key-1234567890' } })),
      picked('.claude/.credentials.json', '{"token":"made-up-key-1234567890"}'),
      picked('.claude/projects/-made-up-shop/chat.jsonl', '{"text":"made-up-key-1234567890"}'),
      picked('.cursor/mcp.json', JSON.stringify({ mcpServers: { a: { url: 'https://a.example.com', headers: { Authorization: 'Bearer made-up-key-1234567890' } } } })),
    ]
    const home = await homeOfFiles(files, there)
    expect(JSON.stringify(home)).not.toContain('made-up-key')
    expect(home.files.map(file => file.path)).toContain('.claude/commands/fix.md')
    expect(home.files.some(file => file.path.endsWith('.jsonl') && file.text)).toBe(false)
    const inHome = await homeOfFiles(files.map(({ path, file }) => ({ path: `made-up-person/${path}`, file })), there)
    expect(inHome.files.map(file => file.path)).toEqual(home.files.map(file => file.path))
  })

  test('a file of 5 MB is named and not read; the same path is read once', async () => {
    const big = picked('.claude/commands/big.md', new Uint8Array(5 * 1024 * 1024))
    big.file.arrayBuffer = () => { throw new Error('read') }
    const home = await homeOfFiles([big, picked('.claude/commands/a.md', 'one'), picked('.claude/commands/a.md', 'two')], there)
    expect(home.files).toEqual([{ path: '.claude/commands/big.md', size: 5 * 1024 * 1024, left: 'tooBig' }, expect.objectContaining({ path: '.claude/commands/a.md', text: 'one' })])
  })

  test('the plugins of a person are one name, not a thousand', async () => {
    const home = await homeOfFiles(Array.from({ length: 1000 }, (_, index) => picked(`.claude/plugins/cache/market/tools/${index}.json`, '{}')), there)
    expect(home.files).toEqual([{ path: '.claude/plugins/cache/market/tools/0.json', size: 2, left: 'unknown' }])
  })

  test('a whole home folder with too many files is refused in one sentence, not read for minutes', () => {
    expect(() => filesOfField({ length: 60_001 } as ArrayLike<File>)).toThrow(TooManyFilesError)
  })

  test('dropped folders: every file of a tool, and nothing of its chats, caches or plugins', async () => {
    const visited: string[] = []
    const entry = (path: string, tree: unknown): FileSystemEntry => {
      const name = path.split('/').at(-1)!
      if (typeof tree === 'string') return { isFile: true, name, file: (done: (file: File) => void) => done(new File([tree], name)) } as unknown as FileSystemEntry
      // As a browser does: the names come in parts, and an empty answer says that it was all
      const inner = Object.entries(tree as Record<string, unknown>).map(([key, value]) => entry(`${path}/${key}`, value))
      return { isFile: false, name, createReader: () => { visited.push(path); return { readEntries: (done: (list: FileSystemEntry[]) => void) => done(inner.splice(0, 1)) } } } as unknown as FileSystemEntry
    }
    const files = await filesOfDrop([entry('.claude', {
      commands: { 'a.md': 'a', deep: { 'b.md': 'b' } }, 'CLAUDE.md': 'hello', plugins: { 'installed_plugins.json': '{}', cache: { market: { tools: { 'c.md': 'c' } } } },
      projects: { '-made-up-shop': { 'chat.jsonl': '{}', memory: { 'MEMORY.md': 'm' }, 'tool-results': { 'x.txt': 'x' } } },
    }), null])
    expect(files.map(file => file.path).sort()).toEqual(['.claude/CLAUDE.md', '.claude/commands/a.md', '.claude/commands/deep/b.md', '.claude/plugins/installed_plugins.json', '.claude/projects/-made-up-shop/memory/MEMORY.md'])
    expect(visited).not.toContain('.claude/plugins/cache/market')
    expect(visited).not.toContain('.claude/projects/-made-up-shop/tool-results')
  })

  test('the file of the terminal program, and files that are none', async () => {
    const setup = { files: [{ path: '.claude/CLAUDE.md', size: 2, text: 'hi' }], platform: 'darwin' }
    expect(await homeOfSentFile(new File([JSON.stringify({ setup })], 'my-setup.json'))).toEqual(setup as never)
    for (const text of ['', '{', '[]', 'null', '{"setup":{}}', '{"setup":{"files":[1]}}', JSON.stringify(setup)]) expect(await homeOfSentFile(new File([text], 'x.json'))).toBeNull()
  })

  test('the system of a browser', () => {
    expect(systemOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('win32')
    expect(systemOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_5)')).toBe('darwin')
    expect(systemOf('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux')
  })
})
