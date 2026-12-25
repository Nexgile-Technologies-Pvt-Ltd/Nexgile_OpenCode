import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { captureFileBaselineForTool, readFileBaseline, resolveToolFilePath } from '../file-baselines.ts'
import { getSessionPath } from '../../sessions/storage.ts'
import { applyReviewAction, getTurnReview, ReviewActionError } from '../turn-review.ts'
import { seenReview } from '../seen.ts'

let root: string
let workspace: string
let project: string
const sessionId = '260101-test-session'

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'turn-review-'))
  workspace = join(root, 'workspace')
  project = join(root, 'project')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(project, { recursive: true })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** Simulate one agent tool call: snapshot (PreToolUse), then the tool writes the file. */
async function agentWrites(toolCallId: string, relPath: string, content: string | Buffer, toolName = 'Write') {
  await captureFileBaselineForTool({
    workspaceRootPath: workspace,
    sessionId,
    toolName,
    toolCallId,
    input: { file_path: relPath },
    workingDirectory: project,
  })
  writeFileSync(join(project, relPath), content)
}

const read = (relPath: string) => readFileSync(join(project, relPath), 'utf-8')
const request = (toolCallIds: string[]) => ({ sessionPath: getSessionPath(workspace, sessionId), toolCallIds })

describe('file baselines', () => {
  it('resolves relative and absolute tool paths', () => {
    expect(resolveToolFilePath({ path: 'a/b.txt' }, project)).toBe(join(project, 'a/b.txt'))
    const absolute = resolve(project, 'x.ts')
    expect(resolveToolFilePath({ file_path: absolute }, project)).toBe(absolute)
    expect(resolveToolFilePath({ file_path: 'rel.ts' }, undefined)).toBeNull()
    expect(resolveToolFilePath({}, '/work')).toBeNull()
  })

  it('captures content before the change, only once per tool call, and only for file tools', async () => {
    writeFileSync(join(project, 'a.txt'), 'before\n')
    await agentWrites('call-1', 'a.txt', 'after\n', 'Edit')
    // A repeated PreToolUse for the same call keeps the first snapshot.
    await captureFileBaselineForTool({ workspaceRootPath: workspace, sessionId, toolName: 'Edit', toolCallId: 'call-1', input: { path: 'a.txt' }, workingDirectory: project })
    const baseline = await readFileBaseline(getSessionPath(workspace, sessionId), 'call-1')
    expect(baseline).toMatchObject({ existed: true, content: 'before\n', filePath: join(project, 'a.txt') })

    expect(await captureFileBaselineForTool({ workspaceRootPath: workspace, sessionId, toolName: 'Bash', toolCallId: 'call-2', input: { file_path: 'a.txt' }, workingDirectory: project })).toBeNull()
  })

  it('records that a file did not exist yet', async () => {
    await agentWrites('call-new', 'new.txt', 'hello\n')
    expect(await readFileBaseline(getSessionPath(workspace, sessionId), 'call-new')).toMatchObject({ existed: false, content: null })
  })
})

describe('turn review', () => {
  it('shows the turn\'s changes per file, from the first baseline to the file on disk', async () => {
    writeFileSync(join(project, 'a.txt'), 'one\ntwo\nthree\nfour\n')
    await agentWrites('c1', 'a.txt', 'ONE\ntwo\nthree\nfour\n', 'Edit')
    await agentWrites('c2', 'a.txt', 'ONE\ntwo\nthree\nFOUR\n', 'Edit')
    await agentWrites('c3', 'b.txt', 'created\n')

    const review = await getTurnReview(request(['c1', 'c2', 'c3', 'untracked']))
    expect(review.untrackedToolCallIds).toEqual(['untracked'])
    expect(review.files).toHaveLength(2)
    const [a, b] = review.files
    expect(a).toMatchObject({ status: 'modified', toolCallIds: ['c1', 'c2'], baselineContent: 'one\ntwo\nthree\nfour\n', additions: 2, deletions: 2 })
    expect(a!.hunks).toHaveLength(2)
    expect(b).toMatchObject({ status: 'added', baselineExisted: false, additions: 1 })
    expect(review.pendingHunks).toBe(3)
  })

  it('rejecting a hunk restores that part of the file on disk and keeps the rest', async () => {
    writeFileSync(join(project, 'a.txt'), 'one\ntwo\nthree\nfour\n')
    await agentWrites('c1', 'a.txt', 'ONE\ntwo\nthree\nFOUR\n', 'Edit')
    const review = await getTurnReview(request(['c1']))
    const [first] = review.files[0]!.hunks

    const after = await applyReviewAction(request(['c1']), { type: 'reject', scope: 'hunk', filePath: join(project, 'a.txt'), hunkId: first!.id })
    expect(read('a.txt')).toBe('one\ntwo\nthree\nFOUR\n')
    expect(after.files[0]!.hunks).toHaveLength(1)
    expect(after.files[0]!.hunks[0]!.newLines).toEqual(['FOUR\n'])
  })

  it('accepting a hunk keeps the file and removes it from the pending changes, across reloads', async () => {
    writeFileSync(join(project, 'a.txt'), 'one\ntwo\n')
    await agentWrites('c1', 'a.txt', 'ONE\ntwo\nthree\n', 'Edit')
    const review = await getTurnReview(request(['c1']))
    const [first] = review.files[0]!.hunks
    await applyReviewAction(request(['c1']), { type: 'accept', scope: 'hunk', filePath: join(project, 'a.txt'), hunkId: first!.id })
    expect(read('a.txt')).toBe('ONE\ntwo\nthree\n')
    const reloaded = await getTurnReview(request(['c1']))
    expect(reloaded.files[0]!.hunks.map(h => h.newLines)).toEqual([['three\n']])

    // Rejecting the rest only undoes the remaining change.
    await applyReviewAction(request(['c1']), { type: 'reject', scope: 'all' })
    expect(read('a.txt')).toBe('ONE\ntwo\n')
    expect((await getTurnReview(request(['c1']))).pendingHunks).toBe(0)
  })

  it('rejecting a file the turn created deletes it; rejecting a modified file restores it', async () => {
    writeFileSync(join(project, 'a.txt'), 'original\n')
    await agentWrites('c1', 'a.txt', 'rewritten\n')
    await agentWrites('c2', 'new.txt', 'brand new\n')

    await applyReviewAction(request(['c1', 'c2']), { type: 'reject', scope: 'file', filePath: join(project, 'new.txt') })
    expect(existsSync(join(project, 'new.txt'))).toBe(false)
    await applyReviewAction(request(['c1', 'c2']), { type: 'reject', scope: 'file', filePath: join(project, 'a.txt') })
    expect(read('a.txt')).toBe('original\n')
    const review = await getTurnReview(request(['c1', 'c2']))
    expect(review.pendingHunks).toBe(0)
    expect(review.files.map(f => f.status)).toEqual(['unchanged', 'unchanged'])
  })

  it('rejecting the only hunk of a created file deletes it', async () => {
    await agentWrites('c1', 'n.txt', 'x\ny\n')
    const review = await getTurnReview(request(['c1']))
    await applyReviewAction(request(['c1']), { type: 'reject', scope: 'hunk', filePath: join(project, 'n.txt'), hunkId: review.files[0]!.hunks[0]!.id })
    expect(existsSync(join(project, 'n.txt'))).toBe(false)
  })

  it('Accept All keeps every change and clears the review; Reject All restores every file', async () => {
    writeFileSync(join(project, 'a.txt'), 'a\n')
    writeFileSync(join(project, 'b.txt'), 'b\n')
    await agentWrites('c1', 'a.txt', 'A\n')
    await agentWrites('c2', 'b.txt', 'B\n')
    await agentWrites('c3', 'c.txt', 'C\n')

    const accepted = await applyReviewAction(request(['c1', 'c2', 'c3']), { type: 'accept', scope: 'all' })
    expect(accepted.pendingHunks).toBe(0)
    expect([read('a.txt'), read('b.txt'), read('c.txt')]).toEqual(['A\n', 'B\n', 'C\n'])

    // A later turn's review is independent of this one's accepted state.
    await agentWrites('d1', 'a.txt', 'AA\n')
    await agentWrites('d2', 'c.txt', 'CC\n')
    await applyReviewAction(request(['d1', 'd2']), { type: 'reject', scope: 'all' })
    expect([read('a.txt'), read('c.txt')]).toEqual(['A\n', 'C\n'])
  })

  it('refuses a stale hunk and files outside the turn', async () => {
    writeFileSync(join(project, 'a.txt'), 'a\n')
    await agentWrites('c1', 'a.txt', 'A\n')
    await expect(applyReviewAction(request(['c1']), { type: 'reject', scope: 'hunk', filePath: join(project, 'a.txt'), hunkId: 'nope' }))
      .rejects.toBeInstanceOf(ReviewActionError)
    await expect(applyReviewAction(request(['c1']), { type: 'reject', scope: 'file', filePath: '/etc/passwd' }))
      .rejects.toBeInstanceOf(ReviewActionError)
  })
})

describe('a review that is no longer what the person saw (#1113)', () => {
  const file = () => join(project, 'late.md')
  const refused = /Nothing was accepted or rejected/

  it('keeps lines that somebody typed into the file after the review was opened', async () => {
    writeFileSync(file(), 'one\n')
    await agentWrites('call-1', 'late.md', 'one\nagent\n')
    const seen = seenReview((await getTurnReview(request(['call-1']))).files)
    writeFileSync(file(), 'one\nagent\nby hand\n')
    for (const action of [{ type: 'reject', scope: 'file', filePath: file(), seen }, { type: 'reject', scope: 'all', seen }, { type: 'accept', scope: 'all', seen }] as const) {
      await expect(applyReviewAction(request(['call-1']), action)).rejects.toThrow(refused)
    }
    expect(read('late.md')).toBe('one\nagent\nby hand\n')
    // Shown again as it is now, the same button does its work
    const shown = seenReview((await getTurnReview(request(['call-1']))).files)
    await applyReviewAction(request(['call-1']), { type: 'reject', scope: 'file', filePath: file(), seen: shown })
    expect(read('late.md')).toBe('one\n')
  })

  it('says so when another person accepted the change first', async () => {
    await agentWrites('call-1', 'late.md', '')
    await agentWrites('call-2', 'other.md', 'same\n')
    const calls = request(['call-1', 'call-2'])
    const seen = seenReview((await getTurnReview(calls)).files)
    await applyReviewAction(calls, { type: 'accept', scope: 'file', filePath: file(), seen })
    await expect(applyReviewAction(calls, { type: 'reject', scope: 'file', filePath: file(), seen })).rejects.toThrow(refused)
    expect(existsSync(file())).toBe(true)
    // The other file is still as it was shown
    await applyReviewAction(calls, { type: 'reject', scope: 'file', filePath: join(project, 'other.md'), seen })
    expect(existsSync(join(project, 'other.md'))).toBe(false)
  })
})

describe('files that are not UTF-8', () => {
  const latin1 = (text: string) => Buffer.from(text, 'latin1')
  const bytes = (relPath: string) => readFileSync(join(project, relPath))

  it('puts a rejected file back byte for byte', async () => {
    writeFileSync(join(project, 'a.properties'), latin1('name=Übergröße\ncity=Köln\n'))
    await agentWrites('c1', 'a.properties', latin1('name=Übergröße\ncity=München\n'), 'Edit')
    const review = await getTurnReview(request(['c1']))
    expect(review.files[0]).toMatchObject({ reviewable: true, baselineContent: 'name=Übergröße\ncity=Köln\n', currentContent: 'name=Übergröße\ncity=München\n' })
    await applyReviewAction(request(['c1']), { type: 'reject', scope: 'file', filePath: review.files[0]!.filePath })
    expect(bytes('a.properties')).toEqual(latin1('name=Übergröße\ncity=Köln\n'))
  })

  it('puts one change back in the set of the file, also when the change took its last such character away', async () => {
    writeFileSync(join(project, 'a.properties'), latin1('city=Köln\nb\nc\nd\ne\nf\ng\nstate=on\n'))
    await agentWrites('c1', 'a.properties', 'city=Bonn\nb\nc\nd\ne\nf\ng\nstate=off\n', 'Edit')
    const review = await getTurnReview(request(['c1']))
    const file = review.files[0]!
    expect(file.hunks).toHaveLength(2)
    const after = await applyReviewAction(request(['c1']), { type: 'reject', scope: 'hunk', filePath: file.filePath, hunkId: file.hunks[0]!.id })
    expect(bytes('a.properties')).toEqual(latin1('city=Köln\nb\nc\nd\ne\nf\ng\nstate=off\n'))
    expect(after.files[0]!.hunks).toHaveLength(1)
  })

  it('keeps a file the turn turned into UTF-8 in UTF-8, and its byte order mark', async () => {
    writeFileSync(join(project, 'a.txt'), latin1('Köln\nb\nc\nd\ne\nf\ng\non\n'))
    await agentWrites('c1', 'a.txt', 'Köln\nb\nc\nd\ne\nf\ng\noff\n')
    let file = (await getTurnReview(request(['c1']))).files[0]!
    await applyReviewAction(request(['c1']), { type: 'reject', scope: 'hunk', filePath: file.filePath, hunkId: file.hunks[0]!.id })
    expect(read('a.txt')).toBe('Köln\nb\nc\nd\ne\nf\ng\non\n')

    writeFileSync(join(project, 'b.txt'), '\ufeffone\n')
    await agentWrites('c2', 'b.txt', '\ufefftwo\n')
    file = (await getTurnReview(request(['c2']))).files[0]!
    await applyReviewAction(request(['c2']), { type: 'reject', scope: 'file', filePath: file.filePath })
    expect(bytes('b.txt')).toEqual(Buffer.from('\ufeffone\n'))
  })

  it('takes an empty file as text and a binary one as not reviewable', async () => {
    writeFileSync(join(project, 'empty.txt'), '')
    await agentWrites('c1', 'empty.txt', 'now something\n')
    writeFileSync(join(project, 'x.bin'), Buffer.from([0, 1, 2, 3, 0xff, 0xfe, 0]))
    await agentWrites('c2', 'x.bin', 'text\n')
    const [empty, binary] = (await getTurnReview(request(['c1', 'c2']))).files
    expect(empty).toMatchObject({ reviewable: true, status: 'modified', additions: 1, deletions: 0 })
    expect(binary).toMatchObject({ reviewable: false, notReviewableReason: 'Binary files cannot be reviewed per change.' })
  })

  it('does not call the files of a finished thread deleted once its folder was removed', async () => {
    const configDir = process.env.NEXGILE_CONFIG_DIR
    process.env.NEXGILE_CONFIG_DIR = join(root, 'config')
    try {
      project = join(root, 'config', 'worktrees', 'thread-shop-1a2b')
      mkdirSync(project, { recursive: true })
      writeFileSync(join(project, 'a.txt'), 'one\n')
      writeFileSync(join(project, 'b.txt'), 'one\n')
      await agentWrites('c1', 'a.txt', 'two\n')
      await agentWrites('c2', 'b.txt', 'two\n')

      // One file is gone while the thread's folder is there: somebody deleted it, and that can be rejected
      rmSync(join(project, 'a.txt'))
      const [deleted] = (await getTurnReview(request(['c1', 'c2']))).files
      expect(deleted).toMatchObject({ reviewable: true, status: 'deleted' })

      rmSync(project, { recursive: true })
      const review = await getTurnReview(request(['c1', 'c2']))
      expect(review.pendingHunks).toBe(0)
      expect(review.files.map(file => [file.reviewable, file.status, file.deletions])).toEqual([[false, 'modified', 0], [false, 'modified', 0]])
      expect(review.files[0]!.notReviewableReason).toContain('working folder of this thread was removed')
      await applyReviewAction(request(['c1', 'c2']), { type: 'reject', scope: 'all' })
      expect(existsSync(project)).toBe(false)
    } finally {
      if (configDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
      else process.env.NEXGILE_CONFIG_DIR = configDir
    }
  })
})
