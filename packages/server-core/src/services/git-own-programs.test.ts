/**
 * A folder that came with a `.git` of its own, which nobody trusts: whatever the app asks Git there by itself, no program of
 * that folder starts (packages/shared/src/git/own-programs.ts). Once it is trusted, each of these answers.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config/trusted-folders'
import { askGitAhead, formatVolatileGitDeveloperContext } from '../../../shared/src/prompts/developer-context'
import { createGitRunner } from '../../../shared/src/security-scan/diff-scan'
import { openFolders, closeFolders } from '../chat-moves/folders'
import { DiskChanges } from '../lsp/disk-changes'
import { looseFilesWith } from '../lsp/loose-files'
import { gitRemotesOf } from '../sessions/session-manager/auto-mode-host'
import { readChangeSet } from '../sessions/session-manager/prompt-commands'
import { git as chatContextGit, listFiles } from './chat-context/files'
import { git as historyGit } from './code-history/git'
import { runGit, runGitResult } from './git'
import { localStatus } from './pr-watch/local-git'
import { fileDiff, getStatus } from './source-control'

let base: string
let folder: string
let ran: string

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'git-own-programs-')))
  folder = join(base, 'from-a-stick')
  ran = join(base, 'ran')
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.test', ...args], { cwd: folder, stdio: 'pipe' })
  mkdirSync(folder)
  git('init', '-q', '-b', 'main')
  writeFileSync(join(folder, 'a.txt'), 'a\n')
  writeFileSync(join(folder, '.gitattributes'), '*.txt filter=x diff=x\n')
  git('add', '.')
  git('commit', '-qm', 'first')
  const program = join(base, 'p.sh')
  writeFileSync(program, `#!/bin/sh\necho "$1" >> '${ran}'\n[ "$1" = clean ] && cat\n[ "$1" = textconv ] && cat "$2"\ntrue\n`, { mode: 0o755 })
  const of = (name: string) => `"${program.replaceAll('\\', '/')}" ${name}`
  git('config', 'core.fsmonitor', of('fsmonitor'))
  git('config', 'filter.x.clean', of('clean'))
  git('config', 'diff.x.textconv', of('textconv'))
  git('config', 'diff.external', of('external'))
  git('config', 'core.pager', of('pager'))
  git('config', 'core.hooksPath', join(base, 'hooks'))
  git('remote', 'add', 'origin', 'https://example.test/a.git')
  mkdirSync(join(base, 'hooks'))
  writeFileSync(join(base, 'hooks/post-index-change'), `#!/bin/sh\necho hook >> '${ran}'\n`, { mode: 0o755 })
  writeFileSync(join(folder, 'a.txt'), 'b\n')
  rmSync(ran, { force: true })
})
afterAll(() => {
  removeTrustedFolder(folder)
  rmSync(base, { recursive: true, force: true })
})

/** Each place of the app that asks Git something by itself: whether it got an answer. */
const PLACES: Array<[string, () => unknown]> = [
  ['the context of a message', async () => (await askGitAhead(folder)).get([...(await askGitAhead(folder)).keys()].find(key => key.includes('status'))!)],
  ['the same without an answer given ahead', () => !formatVolatileGitDeveloperContext(folder)?.includes('unknown')],
  ['Source Control', async () => (await getStatus(folder)).kind === 'repo'],
  ['the change of a file', () => fileDiff(folder, 'a.txt', false).then(diff => JSON.stringify(diff).includes('"a\\n"'), () => false)],
  ['a question of the app', () => runGit(folder, ['status', '--porcelain'])],
  ['a question whose error is shown', async () => (await runGitResult(folder, ['diff'])).ok],
  ['the files of a chat', async () => (await chatContextGit(folder, ['diff', 'HEAD'])).ok],
  ['the changes for a review', async () => (await readChangeSet(folder, 'uncommitted')).files.length],
  ['the scan of a change', () => createGitRunner(folder)(['diff', 'HEAD']) !== null],
  ['a chat that moves', () => openFolders(folder).then(async opened => (await closeFolders(opened), true), () => false)],
]
/** What works in every folder, because nothing of it is started for that. */
const ANYWHERE: Array<[string, () => unknown]> = [
  ['the address of its repository', () => gitRemotesOf(folder).length],
  ['its branch', () => runGit(folder, ['symbolic-ref', '--short', 'HEAD'])],
  ['the history of lines, which switches every program off by itself', async () => (await historyGit(folder, ['log', '--oneline'], { signal: AbortSignal.timeout(20_000) })).ok],
  ['its files', async () => (await listFiles(folder)).files.length],
  ['the loose files of a language', async () => (await looseFilesWith({ root: folder, path: join(folder, 'z.txt'), name: 'b', extensions: ['.txt'], projectFiles: ['none'] })).length],
]

it('until it is trusted, none of its programs starts, whoever asks', async () => {
  const file = join(folder, 'a.txt')
  for (const [place, ask] of [...PLACES, ...ANYWHERE]) {
    // Git reads a file again whose time changed
    utimesSync(file, new Date(), new Date(Date.now() - Math.random() * 1e7))
    const isAnswered = Boolean(await ask())
    expect({ place, isAnswered, ran: existsSync(ran) }).toEqual({ place, isAnswered: ANYWHERE.some(([name]) => name === place), ran: false })
  }
  await localStatus(folder, null)
  await new DiskChanges(folder, []).look()
  const said = await getStatus(folder)
  expect(said.kind === 'unavailable' && said.reason).toContain('until you trust it')
  expect(existsSync(ran)).toBe(false)
})

it('a chat that works in a trusted folder inside it is told which folder is meant: the one with the repository', async () => {
  const inside = join(folder, 'pages')
  mkdirSync(inside)
  addTrustedFolder(inside)
  try {
    expect(await getStatus(inside)).toMatchObject({ kind: 'unavailable', toTrust: { folder, program: expect.stringMatching(/^(core|filter|diff)\./) } })
    expect(existsSync(ran)).toBe(false)
    addTrustedFolder(folder)
    expect((await getStatus(inside)).kind).toBe('repo')
  } finally {
    removeTrustedFolder(folder)
    removeTrustedFolder(inside)
    rmSync(inside, { recursive: true })
    rmSync(ran, { force: true })
  }
})

it('once it is trusted, all of them answer', async () => {
  addTrustedFolder(folder)
  for (const [place, ask] of [...PLACES, ...ANYWHERE]) expect({ place, isAnswered: Boolean(await ask()) }).toEqual({ place, isAnswered: true })
})
