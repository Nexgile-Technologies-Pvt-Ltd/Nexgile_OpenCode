/**
 * Which commits changed some lines, asked of repositories built for it: a first commit, a rename, a split file, a
 * formatting commit, merges, a revert, a partial and a shallow clone. Each answer is the commits by their texts.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeFolderNow } from '@nexgile/shared/utils/remove-folder'
import { codeHistory, type CodeHistory, type CodeHistoryQuestion, type LinesAt } from '../history.ts'
import { BuiltRepository, git } from './repository.ts'

// Each of these starts dozens of programs, and Windows needs long to start one
setDefaultTimeout(30_000)

/** Git 2.45 and later end a time in UTC with "Z" (macOS has such a one), the ones before with "+00:00". */
const midnight = (day: string): string => expect.stringMatching(new RegExp(`^${day}T00:00:00(Z|\\+00:00)$`))

let repo: BuiltRepository
beforeEach(() => { repo = new BuiltRepository() })
afterEach(() => repo.remove())

const FILE = 'src/terms.ts'
const terms = (limit: number | string, extra = '') => `${extra}export function dueDate(invoice) {
  const limit = ${limit}
  return addDays(invoice.date, limit)
}
`
const ask = (file: string, from: number, to = from, more: Partial<CodeHistoryQuestion> = {}) => codeHistory({ root: repo.path, file, range: { from, to }, now: null, mayRead: () => true, ...more })
async function found(...args: Parameters<typeof ask>): Promise<CodeHistory> {
  const history = await ask(...args)
  if ('problem' in history) throw new Error(JSON.stringify(history))
  return history
}
const texts = (history: CodeHistory) => history.changes.map(change => change.message)
const shown = (at: LinesAt | null) => at && at.version.lines.slice(at.from - 1, at.to).join('\n')

describe('codeHistory', () => {
  it('gives the changes of lines newest first, back to the first commit that has them', async () => {
    const first = repo.commit('Add terms', { [FILE]: terms(30) })
    repo.commit('Something else', { 'README.md': 'x\n' })
    const second = repo.commit('PAY-1204: Pay within 37 days\n\nThe law gives public buyers a week more.', { [FILE]: terms(37) })
    const history = await found(FILE, 2)
    expect(texts(history)).toEqual(['PAY-1204: Pay within 37 days\n\nThe law gives public buyers a week more.', 'Add terms'])
    expect(history).toMatchObject({ total: 2, end: 'first', passedOver: [], uncommitted: false, commit: second, fetchedKb: 0 })
    expect(history.changes.map(({ commit, date, how, before, after }) => [commit, date, how, shown(before), shown(after)])).toEqual([
      [second, midnight('2020-01-04'), 'changed', '  const limit = 30', '  const limit = 37'],
      [first, midnight('2020-01-02'), 'added', null, '  const limit = 30'],
    ])
  })

  it('says nothing of commits that only changed what is around the lines', async () => {
    repo.commit('Add terms', { [FILE]: terms(30) })
    repo.commit('Lines above', { [FILE]: terms(30, '// one\n// two\nimport { addDays } from "./days"\n') })
    expect(await found(FILE, 5)).toMatchObject({ total: 1, passedOver: [] })
  })

  it('passes over a commit that only formatted them', async () => {
    repo.commit('Add terms', { [FILE]: 'export function dueDate(invoice) {\n\treturn addDays(invoice.date, "37", true)\n}\n' })
    const formatted = repo.commit('Format', { [FILE]: "export function dueDate(invoice) {\n  return addDays(\n    invoice.date,\n    '37',\n    true,\n  );\n}\n" })
    const history = await found(FILE, 2, 6)
    expect(texts(history)).toEqual(['Add terms'])
    expect(history.passedOver).toEqual([{ commit: formatted, date: midnight('2020-01-03'), why: 'formatted' }])
    // the lines before it are the one line they were
    expect(history.changes[0]!.after).toMatchObject({ from: 2, to: 2 })
  })

  it('passes over the commits that .git-blame-ignore-revs names', async () => {
    repo.commit('Add terms', { [FILE]: terms(30) })
    const upper = repo.commit('Upper case', { [FILE]: terms(30).replaceAll('limit', 'LIMIT') })
    repo.commit('Ignore it', { '.git-blame-ignore-revs': `# the new way to write constants\n${upper} # all of it\nnot a commit\n` })
    const history = await found(FILE, 2)
    expect(texts(history)).toEqual(['Add terms'])
    expect(history.passedOver).toMatchObject([{ commit: upper, why: 'ignored' }])
  })

  it('goes on under the old names of a file, also when the same commit changed the lines', async () => {
    repo.commit('Add terms', { 'lib/old.ts': terms(30) })
    const moved = repo.commit('Move', { 'lib/old.ts': null, 'src/billing/old.ts': terms(30) })
    repo.commit('Move and change', { 'src/billing/old.ts': null, [FILE]: terms(37) })
    const history = await found(FILE, 2)
    expect(texts(history)).toEqual(['Move and change', 'Add terms'])
    expect(history.changes[0]!.before).toMatchObject({ file: 'src/billing/old.ts', from: 2, to: 2 })
    expect(history.changes[1]!.after.file).toBe('lib/old.ts')
    expect(history.passedOver).toMatchObject([{ commit: moved, why: 'moved' }])
  })

  it('goes on in the file that lines were cut from, and at their place before in the same file', async () => {
    const other = Array.from({ length: 30 }, (_, i) => `export const setting${i} = ${i}`).join('\n')
    repo.commit('Add billing', { 'src/billing.ts': `${other}\n${terms(30)}` })
    repo.commit('Pay within 37 days', { 'src/billing.ts': `${other}\n${terms(37)}` })
    repo.commit('Terms first', { 'src/billing.ts': `${terms(37)}${other}\n` })
    repo.commit('Split billing', { 'src/billing.ts': `${other}\n`, [FILE]: terms(37) })
    const history = await found(FILE, 1, 4)
    expect(texts(history)).toEqual(['Pay within 37 days', 'Add billing'])
    expect(history.changes[0]!.before).toMatchObject({ file: 'src/billing.ts', from: 31, to: 34 })
    expect(history.passedOver.map(one => one.why)).toEqual(['moved', 'moved'])
  })

  it('does not take a short line for the same one in another file', async () => {
    repo.commit('Others', { 'src/a.ts': 'const total = 5\nreturn total\n', 'src/b.ts': 'x\n' })
    repo.commit('Add terms', { [FILE]: 'function a() {\n  return total\n}\n', 'src/b.ts': 'y\n', 'src/a.ts': 'const total = 6\nreturn total\n' })
    expect(texts(await found(FILE, 2))).toEqual(['Add terms'])
  })

  it('follows the side of a merge that the lines came from', async () => {
    repo.commit('Add terms', { [FILE]: terms(30) })
    repo.git('checkout', '-q', '-b', 'change')
    repo.commit('Pay within 37 days', { [FILE]: terms(37) })
    repo.git('checkout', '-q', 'main')
    repo.commit('A note', { [FILE]: `${terms(30)}// a note\n` })
    repo.git('merge', '-q', '--no-ff', '-m', 'Merge the change', 'change')
    repo.commit('After it', { [FILE]: `${readFileSync(join(repo.path, FILE), 'utf8')}// more\n` })
    expect(texts(await found(FILE, 2))).toEqual(['Pay within 37 days', 'Add terms'])
  })

  describe('a repository that was joined as a folder', () => {
    /** `git subtree add` and `pull` without the command, which a small Git leaves out: a merge that puts the other side into a folder. */
    const join_ = (message: string, folder: string, side: string) => {
      repo.git('merge', '-q', '--no-ff', '--no-commit', '-s', 'ours', '--allow-unrelated-histories', side)
      if (existsSync(join(repo.path, folder))) repo.git('rm', '-q', '-r', folder)
      repo.git('read-tree', `--prefix=${folder}/`, '-u', side)
      return repo.commit(message)
    }
    const old = 'core/src/terms.ts'
    beforeEach(() => {
      repo.commit('Billing begins', { [old]: terms(30), 'README.md': 'Billing\n' })
      repo.commit('PAY-1204: Pay within 37 days', { [old]: terms(37) })
      repo.git('branch', 'billing')
      repo.git('checkout', '-q', '--orphan', 'all')
      repo.git('rm', '-q', '-r', '-f', '.')
      repo.commit('One repository for all', { 'README.md': 'All\n' })
    })

    it('goes on in its own history, where the file has no such folder', async () => {
      const joined = join_('Add billing/', 'billing', 'billing')
      repo.commit('Later', { [`billing/${old}`]: `// later\n${terms(37)}` })
      const history = await found(`billing/${old}`, 3)
      expect(texts(history)).toEqual(['PAY-1204: Pay within 37 days', 'Billing begins'])
      expect(history.changes.map(change => change.after.file)).toEqual([old, old])
      expect(history).toMatchObject({ end: 'first', passedOver: [{ commit: joined, why: 'moved' }] })
    })

    it('names the commit of the other repository that a later merge brought, not the merge', async () => {
      join_('Add billing/', 'billing', 'billing')
      repo.git('checkout', '-q', '-f', 'billing')
      repo.commit('PAY-1300: Pay within 45 days', { [old]: terms(45) })
      repo.git('checkout', '-q', '-f', 'all')
      join_('Merge billing again', 'billing', 'billing')
      expect(texts(await found(`billing/${old}`, 2))).toEqual(['PAY-1300: Pay within 45 days', 'PAY-1204: Pay within 37 days', 'Billing begins'])
    })

    it('does not take another file of the same name for it, and ends where the agent may not read', async () => {
      join_('Add billing/', 'billing', 'billing')
      repo.git('checkout', '-q', '-b', 'docs')
      repo.commit('A page', { 'docs/README.md': 'How we bill\nBilling\nin three steps\nand no more\n' })
      repo.git('checkout', '-q', 'all')
      repo.commit('Something else', { 'x.txt': 'x\n' })
      repo.git('merge', '-q', '--no-ff', '--no-commit', 'docs')
      const merge = repo.commit('Merge the page', { 'docs/README.md': 'How we bill\nBilling\nin four steps\nand no more\n' })
      const history = await found('docs/README.md', 3)
      expect(texts(history)).toEqual(['Merge the page', 'A page'])
      expect(history.changes[0]!.commit).toBe(merge)
      expect(await found(`billing/${old}`, 2, 2, { mayRead: path => path !== old })).toMatchObject({ changes: [], end: 'hidden' })
    })
  })

  /** Commits on top of `main`, written in one go: thousands of them take a second. */
  const pour = (commands: string[]) => {
    const run = spawnSync('git', ['fast-import', '--quiet', '--force'], { cwd: repo.path, input: `${commands.join('\n')}\n`, encoding: 'utf8' })
    if (run.status !== 0) throw new Error(run.stderr)
    repo.git('reset', '-q', '--hard', 'main')
  }
  const written = (ref: string, mark: number, text: string, lines: string[]) => [
    `commit refs/heads/${ref}`, `mark :${mark}`, `committer Paula Person <paula@acme.test> ${1_600_000_000 + mark * 60} +0000`, `data ${Buffer.byteLength(text)}`, text, ...lines,
  ]

  it('finds a change that lies behind thousands of merges of other work', async () => {
    repo.commit('Add terms', { [FILE]: terms(30) })
    repo.commit('Pay within 37 days', { [FILE]: terms(37) })
    const commands: string[] = []
    let tip = repo.git('rev-parse', 'HEAD')
    for (let n = 1; n <= 3_200; n += 2) {
      const inline = [`M 100644 inline docs/${n % 50}.md`, 'data 5', String(10_000 + n)]
      commands.push(...written('side', n, 'Docs', [`from ${tip}`, ...inline]), ...written('main', n + 1, 'Merge docs', [`from ${tip}`, `merge :${n}`, ...inline]))
      tip = `:${n + 1}`
    }
    pour(commands)
    // the file changes after them too: the search has to go past all the merges
    repo.commit('A note', { [FILE]: `${terms(37)}// a note\n` })
    expect(await found(FILE, 2)).toMatchObject({ end: 'first', changes: [{ message: 'Pay within 37 days' }, { message: 'Add terms' }] })
  }, 60_000)

  it('says that it stopped, and not that a commit brought the lines, when the file has more versions than it looks at', async () => {
    repo.commit('Add terms', { [FILE]: terms(37) })
    const commands: string[] = []
    let tip = repo.git('rev-parse', 'HEAD')
    for (let n = 1; n <= 1_600; n++) {
      const text = `${terms(37)}// ${n}\n`
      commands.push(...written('main', n, `Version ${n}`, [`from ${tip}`, `M 100644 inline ${FILE}`, `data ${Buffer.byteLength(text)}`, text]))
      tip = `:${n}`
    }
    pour(commands)
    expect(await found(FILE, 2)).toMatchObject({ end: 'size', total: 0 })
  }, 60_000)

  it('names a merge that itself changed the lines', async () => {
    repo.commit('Add terms', { [FILE]: terms(30) })
    repo.git('checkout', '-q', '-b', 'change')
    repo.commit('Pay within 37 days', { [FILE]: terms(37) })
    repo.git('checkout', '-q', 'main')
    repo.commit('Pay within 45 days', { [FILE]: terms(45) })
    spawnSync('git', ['merge', '--no-commit', 'change'], { cwd: repo.path })
    repo.commit('Merge: 40 days, as both teams agreed', { [FILE]: terms(40) })
    const history = await found(FILE, 2)
    expect(texts(history)[0]).toBe('Merge: 40 days, as both teams agreed')
    expect(shown(history.changes[0]!.after)).toBe('  const limit = 40')
    expect(texts(history).at(-1)).toBe('Add terms')
  })

  it('goes on before a commit that took the lines away, when a later one put them back', async () => {
    repo.commit('Add terms', { [FILE]: terms(30) })
    repo.commit('Pay within 37 days', { [FILE]: terms(37) })
    repo.commit('Remove terms', { [FILE]: null })
    repo.commit('Bring terms back', { [FILE]: terms(37) })
    expect(texts(await found(FILE, 2))).toEqual(['Bring terms back', 'Pay within 37 days', 'Add terms'])
  })

  it('gives the newest and the oldest ten of many changes', async () => {
    for (let n = 1; n <= 30; n++) repo.commit(`Limit ${n}`, { [FILE]: terms(n) })
    const history = await found(FILE, 2)
    expect(history.total).toBe(30)
    expect(texts(history)).toEqual([...Array.from({ length: 10 }, (_, i) => `Limit ${30 - i}`), ...Array.from({ length: 10 }, (_, i) => `Limit ${10 - i}`)])
  })

  it('finds the limit among 200 commits, moved twice and formatted once since', async () => {
    const at = { path: 'src/terms.ts', limit: 30, tabs: true }
    for (let n = 1; n <= 200; n++) {
      let message = `Change ${n}`
      const files: Record<string, string | null> = {}
      if (n === 40) [at.limit, message] = [37, 'PAY-1204: Pay within 37 days']
      if (n === 90) [at.tabs, message] = [false, 'Format everything']
      if (n === 60 || n === 130) {
        files[at.path] = null
        at.path = n === 60 ? 'src/invoices/terms.ts' : 'packages/invoices/src/due-date.ts'
        message = `Move to ${at.path}`
      }
      const text = terms(at.limit).replaceAll('  ', at.tabs ? '\t' : '  ')
      repo.commit(message, { ...files, [at.path]: `${text}// revision ${[60, 90, 130].includes(n) ? n - 1 : n}\n` })
    }
    const history = await found(at.path, 2)
    expect(texts(history)).toEqual(['PAY-1204: Pay within 37 days', 'Change 1'])
    expect(history.passedOver.map(one => one.why)).toEqual(['moved', 'formatted', 'moved'])
  }, 60_000)

  describe('of a checkout with changes that are not committed', () => {
    beforeEach(() => {
      repo.commit('Add terms', { [FILE]: terms(30) })
    })

    it('counts the lines as the file has them now', async () => {
      const now = `// new\n${terms(30)}`
      expect(await found(FILE, 3, 3, { now })).toMatchObject({ range: { from: 2, to: 2 }, uncommitted: false, total: 1 })
      expect(await found(FILE, 3, 3, { now: `// new\n${terms(37)}` })).toMatchObject({ range: { from: 2, to: 2 }, uncommitted: true, total: 1 })
      expect(await ask(FILE, 1, 1, { now })).toEqual({ problem: 'not_committed' })
      expect(await ask(FILE, 6, 6, { now })).toEqual({ problem: 'lines_outside', lines: 5 })
      expect(await ask('src/other.ts', 1, 1, { now })).toEqual({ problem: 'not_committed' })
    })
  })

  it('refuses what has no lines or no history', async () => {
    expect(await ask(FILE, 1)).toEqual({ problem: 'no_history' })
    symlinkSync('/etc/hostname', join(repo.path, 'link.ts'))
    repo.commit('Files', { [FILE]: terms(30), 'logo.ts': 'a\0b\n', 'empty.ts': '', 'large.ts': 'x'.repeat(6 * 1024 * 1024) })
    expect(await ask(FILE, 5)).toEqual({ problem: 'lines_outside', lines: 4 })
    expect(await ask(FILE, 3, 5)).toEqual({ problem: 'lines_outside', lines: 4 })
    expect(await ask('empty.ts', 1)).toEqual({ problem: 'lines_outside', lines: 0 })
    expect(await ask('src/none.ts', 1)).toEqual({ problem: 'not_found' })
    expect(await ask('src', 1)).toEqual({ problem: 'not_a_file' })
    expect(await ask('link.ts', 1)).toEqual({ problem: 'not_a_file' })
    expect(await ask('logo.ts', 1)).toEqual({ problem: 'binary' })
    expect(await ask('large.ts', 1)).toEqual({ problem: 'too_large' })
    // a path is a path, whatever signs it has
    expect(await ask('src/*.ts', 1)).toEqual({ problem: 'not_found' })
    expect(await ask(':(glob)src/**', 1)).toEqual({ problem: 'not_found' })
    expect(await ask('--output=x', 1)).toEqual({ problem: 'not_found' })
  })

  it('reads names and texts in any script', async () => {
    const file = 'src/条件 für «Zahlung» 🧾.ts'
    repo.commit('Zahlungsziel: 30 Tage', { [file]: 'const 上限 = 30 // Tage\n' })
    repo.commit('支付期限 37 天 🧾', { [file]: 'const 上限 = 37 // Tage\n' })
    const history = await found(file, 1)
    expect(texts(history)).toEqual(['支付期限 37 天 🧾', 'Zahlungsziel: 30 Tage'])
    expect(shown(history.changes[0]!.before)).toBe('const 上限 = 30 // Tage')
  })

  it('stops where the lines come from a file that may not be read', async () => {
    repo.commit('Secret', { 'private/terms.ts': terms(30) })
    repo.commit('Publish', { 'private/terms.ts': null, [FILE]: terms(30) })
    repo.commit('Pay within 37 days', { [FILE]: terms(37) })
    const asked: string[] = []
    const mayRead = (path: string) => { asked.push(path); return !path.startsWith('private/') }
    const history = await found(FILE, 2, 2, { mayRead })
    expect(texts(history)).toEqual(['Pay within 37 days'])
    expect(history.end).toBe('hidden')
    expect(asked).toEqual([FILE, 'private/terms.ts'])
    expect(await ask('private/terms.ts', 1, 1, { mayRead })).toEqual({ problem: 'hidden' })
  })

  it('starts none of the programs that a repository\'s own settings name', async () => {
    repo.commit('Add terms', { [FILE]: terms(30), '.gitattributes': '*.ts diff=mine filter=mine\n' })
    repo.commit('Pay within 37 days', { [FILE]: terms(37) })
    const ran = join(repo.path, '.git', 'ran')
    const program = join(repo.path, '.git', 'program')
    writeFileSync(program, `#!/bin/sh\necho "$0 $*" >> "${ran}"\ncat\n`)
    chmodSync(program, 0o755)
    for (const setting of ['core.fsmonitor', 'core.pager', 'pager.log', 'diff.external', 'diff.mine.textconv', 'diff.mine.command', 'filter.mine.smudge', 'gpg.program', 'core.sshCommand', 'credential.helper']) repo.git('config', setting, program)
    repo.git('config', 'log.showSignature', 'true')
    expect(texts(await found(FILE, 2))).toEqual(['Pay within 37 days', 'Add terms'])
    expect(existsSync(ran)).toBe(false)
  })
})

describe('codeHistory in a partial clone', () => {
  const objects = (path: string): number => readdirSync(path, { recursive: true, withFileTypes: true }).reduce((sum, entry) => sum + (entry.isFile() ? statSync(join(entry.parentPath, entry.name)).size : 0), 0)
  const leftBehind = () => readdirSync(tmpdir()).filter(name => name.startsWith('nexgile-code-history-'))
  const LOCAL = ['-c', 'protocol.file.allow=always']
  let clone: string

  beforeEach(() => {
    for (let n = 1; n <= 40; n++) repo.commit(n === 20 ? 'Pay within 37 days' : `Change ${n}`, { [FILE]: `${terms(n < 20 ? 30 : 37)}${Array.from({ length: 200 }, (_, i) => `// ${n * i}`).join('\n')}\n` })
  })
  afterEach(() => removeFolderNow(join(clone, '..')))

  it('answers as a whole clone does, and does not make the clone larger', async () => {
    clone = repo.clone('--filter=blob:none')
    const before = objects(join(clone, '.git', 'objects'))
    const folders = leftBehind()
    const missing = () => git(clone, ['rev-list', '--objects', '--all', '--missing=print']).split('\n').filter(line => line.startsWith('?')).length
    expect(missing()).toBe(39)
    const history = await found(FILE, 2, 2, { root: clone, fetchSettings: LOCAL })
    expect(texts(history)).toEqual(['Pay within 37 days', 'Change 1'])
    expect(history.fetchedKb).toBeGreaterThan(0)
    expect([objects(join(clone, '.git', 'objects')), missing()]).toEqual([before, 39])
    expect(leftBehind()).toEqual(folders)
  }, 60_000)

  it('says that old contents cannot be fetched, and not that the lines are new', async () => {
    clone = repo.clone('--filter=blob:none')
    git(clone, ['remote', 'set-url', 'origin', `file://${repo.path}-gone`])
    const history = await found(FILE, 2, 2, { root: clone, fetchSettings: LOCAL })
    expect(history).toMatchObject({ end: 'unreachable', total: 0, changes: [] })
  }, 60_000)

  it('says that a shallow clone has no more commits', async () => {
    clone = repo.clone('--depth=5')
    expect(await found(FILE, 2, 2, { root: clone })).toMatchObject({ end: 'shallow', total: 1 })
  }, 60_000)

  it('stops with what it found when the time is up', async () => {
    clone = repo.clone()
    const stop = new AbortController()
    stop.abort()
    expect(await ask(FILE, 2, 2, { root: clone, signal: stop.signal })).toEqual({ problem: 'time' })
  }, 60_000)

  it('answers from a linked worktree, as threads work in', async () => {
    clone = repo.clone('--filter=blob:none')
    const tree = join(clone, '..', 'thread')
    git(clone, ['worktree', 'add', '-q', '-b', 'thread', tree, 'HEAD~10'])
    mkdirSync(join(tree, 'src'), { recursive: true })
    const history = await found(FILE, 2, 2, { root: tree, fetchSettings: LOCAL })
    expect(texts(history)).toEqual(['Pay within 37 days', 'Change 1'])
  }, 60_000)
})
