import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureFileBaselineForTool } from '../../../review/file-baselines.ts'
import { applyReviewAction, getTurnReview } from '../../../review/turn-review.ts'
import { getSessionPath } from '../../../sessions/storage.ts'
import {
  formatRejectedEditsReason,
  runSupervisedReview,
  SUPERVISED_STOP_REASON,
  SupervisedReviewGate,
  type SupervisedReviewPrompt,
} from '../supervised-review.ts'

let root: string
let workspace: string
let project: string
const sessionId = '261109-supervised'
const sessionPath = () => getSessionPath(workspace, sessionId)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'supervised-'))
  workspace = join(root, 'workspace')
  project = join(root, 'project')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(project, { recursive: true })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** One agent Write: snapshot at PreToolUse, record the edit in its step, then write. */
async function agentWrites(gate: SupervisedReviewGate, step: string, toolCallId: string, relPath: string, content: string) {
  const baseline = await captureFileBaselineForTool({
    workspaceRootPath: workspace,
    sessionId,
    toolName: 'Write',
    toolCallId,
    input: { file_path: relPath },
    workingDirectory: project,
  })
  if (baseline) gate.recordEdit(toolCallId, step)
  writeFileSync(join(project, relPath), content)
}

const read = (relPath: string) => readFileSync(join(project, relPath), 'utf-8')

describe('SupervisedReviewGate', () => {
  it('asks for a review only in a later step, and only when Supervised mode is on', () => {
    const gate = new SupervisedReviewGate()
    gate.recordEdit('t1', 's1')
    expect(gate.needsReview('s2')).toBe(false)
    gate.setEnabled(true)
    expect(gate.needsReview('s1')).toBe(false)
    expect(gate.needsReview('s2')).toBe(true)
    gate.markReviewedBefore('s2')
    expect(gate.needsReview('s2')).toBe(false)
    expect(gate.reviewToolCallIds()).toEqual(['t1'])
  })

  it('starts each run with nothing to review', () => {
    const gate = new SupervisedReviewGate()
    gate.setEnabled(true)
    gate.recordEdit('t1', 's1')
    gate.startRun()
    expect(gate.needsReview('s2')).toBe(false)
    expect(gate.reviewToolCallIds()).toEqual([])
  })
})

describe('runSupervisedReview', () => {
  it('continues without asking when Supervised mode is off', async () => {
    const gate = new SupervisedReviewGate()
    writeFileSync(join(project, 'a.txt'), 'one\n')
    await agentWrites(gate, 's1', 't1', 'a.txt', 'two\n')
    let asked = 0
    const outcome = await runSupervisedReview({ gate, step: 's2', sessionPath: sessionPath(), ask: async () => { asked++; return true } })
    expect(outcome).toEqual({ type: 'continue' })
    expect(asked).toBe(0)
  })

  it('pauses the next step, then accepts what is left and continues', async () => {
    const gate = new SupervisedReviewGate()
    gate.setEnabled(true)
    writeFileSync(join(project, 'a.txt'), 'one\n')
    await agentWrites(gate, 's1', 't1', 'a.txt', 'two\n')
    await agentWrites(gate, 's1', 't2', 'b.txt', 'new file\n')

    // A second call of the same step does not wait.
    expect(await runSupervisedReview({ gate, step: 's1', sessionPath: sessionPath(), ask: async () => false })).toEqual({ type: 'continue' })

    const prompts: SupervisedReviewPrompt[] = []
    const outcome = await runSupervisedReview({
      gate, step: 's2', sessionPath: sessionPath(),
      ask: async (prompt) => { prompts.push(prompt); return true },
    })
    expect(outcome).toEqual({ type: 'continue' })
    expect(prompts).toHaveLength(1)
    expect(prompts[0]!.reviewToolCallIds).toEqual(['t1', 't2'])
    expect(prompts[0]!.reviewFiles).toEqual([join(project, 'a.txt'), join(project, 'b.txt')])
    expect(prompts[0]!.description).toContain('a.txt, b.txt')

    // Continuing accepted everything: nothing pending in the turn's review any more.
    const review = await getTurnReview({ sessionPath: sessionPath(), toolCallIds: ['t1', 't2'] })
    expect(review.pendingHunks).toBe(0)
    expect(read('a.txt')).toBe('two\n')
    // Reviewed once: the step after does not ask again.
    expect(gate.needsReview('s3')).toBe(false)
  })

  it('tells the agent which files the user changed when hunks were rejected', async () => {
    const gate = new SupervisedReviewGate()
    gate.setEnabled(true)
    writeFileSync(join(project, 'a.txt'), 'one\n')
    writeFileSync(join(project, 'c.txt'), 'keep\n')
    await agentWrites(gate, 's1', 't1', 'a.txt', 'two\n')
    await agentWrites(gate, 's1', 't2', 'c.txt', 'changed\n')

    const outcome = await runSupervisedReview({
      gate, step: 's2', sessionPath: sessionPath(),
      ask: async (prompt) => {
        // The user rejects the change to a.txt in the review, then continues.
        await applyReviewAction(
          { sessionPath: sessionPath(), toolCallIds: prompt.reviewToolCallIds },
          { type: 'reject', scope: 'file', filePath: join(project, 'a.txt') },
        )
        return true
      },
    })
    expect(outcome).toEqual({ type: 'block', reason: formatRejectedEditsReason([join(project, 'a.txt')]) })
    expect(read('a.txt')).toBe('one\n')
    expect(read('c.txt')).toBe('changed\n')
  })

  it('stops when the user stops', async () => {
    const gate = new SupervisedReviewGate()
    gate.setEnabled(true)
    await agentWrites(gate, 's1', 't1', 'a.txt', 'hello\n')
    const outcome = await runSupervisedReview({ gate, step: 's2', sessionPath: sessionPath(), ask: async () => false })
    expect(outcome).toEqual({ type: 'block', reason: SUPERVISED_STOP_REASON })
  })

  it('does not pause when the earlier step changed nothing', async () => {
    const gate = new SupervisedReviewGate()
    gate.setEnabled(true)
    writeFileSync(join(project, 'a.txt'), 'same\n')
    await agentWrites(gate, 's1', 't1', 'a.txt', 'same\n')
    let asked = 0
    const outcome = await runSupervisedReview({ gate, step: 's2', sessionPath: sessionPath(), ask: async () => { asked++; return true } })
    expect(outcome).toEqual({ type: 'continue' })
    expect(asked).toBe(0)
  })

  it('asks once for tool calls of the same step that arrive together', async () => {
    const gate = new SupervisedReviewGate()
    gate.setEnabled(true)
    await agentWrites(gate, 's1', 't1', 'a.txt', 'hello\n')
    let asked = 0
    let answer!: (value: boolean) => void
    const ask = () => { asked++; return new Promise<boolean>(resolve => { answer = resolve }) }
    const first = runSupervisedReview({ gate, step: 's2', sessionPath: sessionPath(), ask })
    const second = runSupervisedReview({ gate, step: 's2', sessionPath: sessionPath(), ask })
    // The review is read from the session's files before the question: wait for it to be asked, not a fixed 20 ms
    // (too short on a busy macOS runner, Tests on 49a9b2170), then 20 ms more in which a second question would come
    for (let waited = 0; asked === 0 && waited < 5_000; waited += 10) await new Promise(resolve => setTimeout(resolve, 10))
    await new Promise(resolve => setTimeout(resolve, 20))
    answer(true)
    expect(await first).toEqual({ type: 'continue' })
    expect(await second).toEqual({ type: 'continue' })
    expect(asked).toBe(1)
  })
})
