/**
 * THR-22 (#163): what a thread asks the person to approve, as its Overview row, card and pane say
 * it; which asks **Allow for this thread** may answer; what Thread approvals never covers; and how
 * asks bring a snoozed thread back and reach the coordinator's wake.
 */
import { describe, expect, it } from 'bun:test'
import enMessages from '../../i18n/locales/en.json'
import type { ThreadAsk, ThreadRecord } from '../types.ts'
import { threadRecordSchema } from '../types.ts'
import {
  askCoveredByAllowForThread,
  ownBranchPushCommands,
  sameAsks,
  THREAD_ASK_ANSWERS,
  threadAskLine,
  threadAskReason,
  threadCommandNeverCovered,
  threadOwnBranches,
  threadQuestionNow,
  threadWaitNow,
} from '../approvals.ts'
import { needsYouKeys, newSnooze, snoozeHolds } from '../overview.ts'
import { threadState } from '../state.ts'
import { buildCoordinatorWake, threadReportEventText } from '../wake.ts'

const en = enMessages as Record<string, string>
const ask = (over: Partial<ThreadAsk> = {}): ThreadAsk => ({ id: 'req_1', at: '2026-11-10T10:00:00.000Z', kind: 'bash', tool: 'Bash', command: 'npm test', ...over })

function thread(over: Partial<ThreadRecord> = {}): ThreadRecord {
  return {
    id: 'thr_1', title: 'Fix login', task: 'Fix it', createdAt: '2026-11-10T09:00:00.000Z', lastActivityAt: '2026-11-10T09:30:00.000Z',
    folder: '/repo', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], sessionId: 's1', running: true, ...over,
  } as ThreadRecord
}

describe('ask lines', () => {
  it('says what the thread asks, by kind, with a key that exists', () => {
    expect(threadAskLine(ask())).toMatchObject({ key: 'threads.ask.line.run', detail: 'npm test' })
    expect(threadAskLine(ask({ kind: 'file_write', tool: 'Write', command: '/repo/a.ts' }))).toMatchObject({ key: 'threads.ask.line.edit', detail: '/repo/a.ts' })
    expect(threadAskLine(ask({ kind: 'mcp_mutation', tool: 'mcp__linear__create_issue', command: undefined }))).toMatchObject({ key: 'threads.ask.line.use', detail: 'mcp__linear__create_issue' })
    expect(threadAskLine(ask({ kind: 'admin_approval', command: 'sudo apt install jq' })).key).toBe('threads.ask.line.admin')
    expect(threadAskLine(ask({ kind: 'other', command: undefined, description: 'Switch to Code mode' })).detail).toBe('Switch to Code mode')
    // The one tool of an API has the same name for every call: the thread says which call it is
    expect(threadAskLine(ask({ kind: 'api_mutation', tool: 'mcp__shop__api_shop', command: 'POST /refunds/7' }))).toMatchObject({ key: 'threads.ask.line.use', whole: 'shop POST /refunds/7' })
    expect(threadAskLine(ask({ kind: 'api_mutation', tool: 'mcp__shop__api_shop', command: undefined })).whole).toBe('mcp__shop__api_shop')
    for (const kind of ['bash', 'file_write', 'mcp_mutation', 'api_mutation', 'admin_approval', 'supervised_review', 'other']) {
      expect(en[threadAskLine(ask({ kind })).key]).toBeTruthy()
    }
    for (const key of ['threads.ask.approve', 'threads.ask.allowThread', 'threads.ask.deny', 'threads.ask.more_other', 'threads.ask.answerFailed']) expect(en[key]).toBeTruthy()
  })

  it('cuts a long command to one line for a list, and keeps the whole of it for the card with Approve', () => {
    const command = `echo ${'x'.repeat(400)}\nls`
    const { detail, whole } = threadAskLine(ask({ command }))
    expect(whole).toBe(command)
    expect(detail.length).toBe(200)
    expect(detail.endsWith('…')).toBe(true)
    expect(detail).not.toContain('\n')
  })

  it('gives the reason of an ask, and none when its description only repeats the tool and the command', () => {
    const deletes = 'Always asks (permanent deletion) · Permanently deletes /repo/Old.java'
    expect(threadAskReason(ask({ command: 'rm Old.java', description: deletes }))).toBe(deletes)
    expect(threadAskReason(ask({ kind: 'mcp_mutation', tool: 'mcp__chat__post', command: undefined, description: 'Always asks (rule: mcp__chat) · mcp__chat__post' }))).toBe('Always asks (rule: mcp__chat)')
    expect(threadAskReason(ask({ command: 'git push -u origin main', description: 'Auto (pushes, or loses git history or work) · Execute: git push -u origin main' }))).toBe('Auto (pushes, or loses git history or work)')
    for (const same of [
      ask(),
      ask({ description: 'npm test' }),
      ask({ description: 'Execute: npm test' }),
      ask({ kind: 'file_write', tool: 'Write', command: '/repo/a.ts', description: 'Write: /repo/a.ts' }),
      ask({ kind: 'mcp_mutation', tool: 'mcp__chat__post', command: undefined, description: 'MCP: chat/post' }),
      ask({ kind: 'api_mutation', tool: 'mcp__shop__api_shop', command: 'POST /refunds/7', description: 'API: shop POST /refunds/7' }),
      ask({ kind: 'supervised_review', command: undefined, description: '3 changed files' }),
      ask({ kind: 'other', command: undefined, description: 'Switch to Code mode' }),
    ]) expect(threadAskReason(same)).toBeUndefined()
  })

  it('lets Allow for this thread answer neither admin prompts, reviews nor the always-ask class', () => {
    expect(askCoveredByAllowForThread(ask())).toBe(true)
    expect(askCoveredByAllowForThread(ask({ kind: 'admin_approval' }))).toBe(false)
    expect(askCoveredByAllowForThread(ask({ kind: 'supervised_review' }))).toBe(false)
    expect(askCoveredByAllowForThread(ask({ alwaysAsk: 'deletion' }))).toBe(false)
    expect(THREAD_ASK_ANSWERS).toEqual(['approve', 'allow_thread', 'deny'])
  })

  it('compares lists by their asks', () => {
    expect(sameAsks(undefined, [])).toBe(true)
    expect(sameAsks([ask()], [ask({ command: 'other text' })])).toBe(true)
    expect(sameAsks([ask()], [ask({ id: 'req_2' })])).toBe(false)
  })
})

describe('never covered', () => {
  it('flags merges, force-pushes, ref-changing pushes and branch deletion', () => {
    const words = (line: string) => line.split(' ')
    for (const line of ['git merge main', 'git pull', 'git -C /repo pull origin main', 'gh pr merge 3 --squash', 'git push --force', 'git push -f origin x', 'git push --force-with-lease',
      'git push origin +x', 'git push origin :x', 'git push origin HEAD:main', 'git push --delete origin x', 'git push --mirror', 'git branch -D x', 'git branch -d x', 'git branch --delete x', '/usr/bin/git push --force']) {
      expect({ line, flagged: threadCommandNeverCovered(words(line)) }).toEqual({ line, flagged: true })
    }
    for (const line of ['git push origin feature', 'git push -u origin feature', 'git status', 'git branch --show-current', 'git branch new-one', 'gh pr view 3', 'npm test']) {
      expect({ line, flagged: threadCommandNeverCovered(words(line)) }).toEqual({ line, flagged: false })
    }
  })

  it('pushes its own branch only as a command of its own, to origin', () => {
    expect(ownBranchPushCommands('nexgile/thread-a/b')).toEqual(['git push origin nexgile/thread-a/b', 'git push -u origin nexgile/thread-a/b', 'git push --set-upstream origin nexgile/thread-a/b'])
  })

  // HND-07: auto mode lets the reviewer decide only the landing push of one of these
  it("its own branches: its branch and one in each more repository, never one named like its base, and its worktrees", () => {
    expect(threadOwnBranches({ branch: 'nexgile/thread-a/b', base: 'origin/main', worktree: '/w/a' })).toEqual({ branches: ['nexgile/thread-a/b'], worktrees: ['/w/a'] })
    expect(threadOwnBranches({
      branch: 'nexgile/thread-a/b',
      base: 'origin/main',
      worktree: '/w/a',
      repos: [
        { folder: '/p/api', worktree: '/w/api', branch: 'nexgile/thread-a/b-api', base: 'origin/develop' },
        { folder: '/p/web', worktree: '/w/web', branch: 'nexgile/thread-a/b', base: 'origin/main' },
      ],
    })).toEqual({ branches: ['nexgile/thread-a/b', 'nexgile/thread-a/b-api'], worktrees: ['/w/a', '/w/api', '/w/web'] })
    expect(threadOwnBranches({})).toEqual({ branches: [], worktrees: [] })
    expect(threadOwnBranches({ branch: 'main', base: 'origin/main' }).branches).toEqual([])
    expect(threadOwnBranches({ branch: 'develop', base: 'refs/heads/develop' }).branches).toEqual([])
  })
})

describe('a thread that asks', () => {
  it('needs you, each ask its own key, so a new ask brings a snoozed thread back', () => {
    const asking = thread({ needsYou: true, asks: [ask()] })
    expect(threadState(asking)).toBe('needs_you')
    expect(needsYouKeys(asking)).toEqual(['ask:req_1'])
    const snooze = newSnooze('2026-11-10T10:01:00.000Z', undefined, needsYouKeys(asking))
    expect(snoozeHolds(snooze, needsYouKeys(asking), Date.parse('2026-11-10T11:00:00.000Z'))).toBe(true)
    const again = thread({ needsYou: true, asks: [ask(), ask({ id: 'req_2', command: 'npm run build' })] })
    expect(snoozeHolds(snooze, needsYouKeys(again), Date.parse('2026-11-10T11:00:00.000Z'))).toBe(false)
  })

  it('keeps its asks on the record, and a record whose asks cannot be read still loads', () => {
    expect(threadRecordSchema.parse(thread({ asks: [ask()], allowAll: true })).asks).toEqual([ask()])
    expect(threadRecordSchema.parse({ ...thread(), asks: 'broken' }).asks).toBeUndefined()
  })

  it("tells the coordinator what it waits on the person to approve", () => {
    const wake = buildCoordinatorWake({
      project: { name: 'Shop', goal: '', folder: '/repo', folderIsGit: true, folderTrusted: true, openPullRequests: true, maxAtOnce: 3 },
      instructions: '', memory: '', chat: [], events: [],
      threads: [thread({ needsYou: true, asks: [ask()] })],
    } as Parameters<typeof buildCoordinatorWake>[0])
    expect(wake).toContain('waits on the person to approve: npm test')
  })

  it("keeps a sub-task's ask on the record and says the sub-task asked it", () => {
    const sub = { ...ask(), id: 'req_sub', command: 'cat src/server.ts', sessionId: 'child-1', subtask: 'Reviewer' }
    expect(threadRecordSchema.parse(thread({ asks: [sub] })).asks).toEqual([sub])
    const wake = buildCoordinatorWake({
      project: { name: 'Shop', goal: '', folder: '/repo', folderIsGit: true, folderTrusted: true, openPullRequests: true, maxAtOnce: 3 },
      instructions: '', memory: '', chat: [], events: [],
      threads: [thread({ needsYou: true, asks: [ask(), sub] })],
    } as Parameters<typeof buildCoordinatorWake>[0])
    expect(wake).toContain('waits on the person to approve: npm test; cat src/server.ts (asked by its Reviewer sub-task)')
  })
})

describe('questions from threads (G3)', () => {
  const question = { text: 'Which payment provider should checkout use?', suggestions: ['Stripe', 'PayPal'] }
  const asking = (over: Partial<ThreadRecord> = {}) => thread({
    running: false,
    lastReport: { at: '2026-11-10T10:00:00.000Z', report: { outcome: 'blocked', summary: 'Needs a provider.', asked: 'x', did: '', assumed: [], couldNotReach: [], doneWhen: [], question } },
    ...over,
  })

  it('shows the question of a blocked report under Needs you until it runs, stops or is resolved', () => {
    expect(threadQuestionNow(asking())).toEqual(question)
    expect(threadState(asking())).toBe('needs_you')
    expect(threadQuestionNow(asking({ running: true }))).toBeUndefined()
    expect(threadQuestionNow(asking({ stopped: { at: '2026-11-10T10:01:00.000Z', reason: 'person' } }))).toBeUndefined()
    expect(threadQuestionNow(asking({ resolvedAt: '2026-11-10T10:01:00.000Z' }))).toBeUndefined()
    // Answered: it does not come back when the turn after it ends without a report (it asked for a folder, say)
    const later = '2026-11-10T10:05:00.000Z'
    for (const answered of [asking({ personSaid: [{ text: 'Stripe', at: later }] }), asking({ turnStart: { at: later } })]) {
      expect(threadQuestionNow(answered)).toBeUndefined()
      expect(threadState(answered)).toBe('blocked')
    }
    // What was said before the report did not answer it
    expect(threadQuestionNow(asking({ personSaid: [{ text: 'Go on', at: '2026-11-10T09:59:00.000Z' }], turnStart: { at: '2026-11-10T09:59:00.000Z' } }))).toEqual(question)
    // A blocked report without a question stays Blocked.
    const plain = asking()
    delete plain.lastReport!.report.question
    expect(threadState(plain)).toBe('blocked')
  })

  it('keeps the question through the record schema, and drops a malformed one', () => {
    const parsed = threadRecordSchema.parse(asking())
    expect(parsed.lastReport?.report.question).toEqual(question)
    const bad = threadRecordSchema.parse({ ...asking(), lastReport: { at: '2026-11-10T10:00:00.000Z', report: { ...asking().lastReport!.report, question: { text: '' } } } })
    expect(bad.lastReport?.report.question).toBeUndefined()
  })

  it('has its card strings', () => {
    const en = enMessages as Record<string, string>
    for (const key of ['threads.question.suggested', 'threads.question.yourAnswer', 'threads.question.send', 'threads.question.sendFailed']) expect(en[key]).toBeTruthy()
  })

  it('reaches the coordinator\'s wake with its suggested answers', () => {
    const text = threadReportEventText(asking(), asking().lastReport!.report)
    expect(text).toContain('Asks the person (on its question card): Which payment provider should checkout use? Suggested answers: Stripe; PayPal')
  })

  it('EVR-1: names what it waits for now: the question with its answers, or that something else waits', () => {
    const at = '2026-11-10T10:00:00.000Z'
    expect(threadWaitNow(asking())).toEqual({ id: `question:${at}`, question })
    // the answers are a copy: nobody changes the record through them
    threadWaitNow(asking())!.question!.suggestions.push('Barter')
    expect(threadWaitNow(asking())!.question!.suggestions).toEqual(['Stripe', 'PayPal'])
    // a question without suggestions still has its text
    const open = asking()
    open.lastReport!.report.question = { text: 'Which one?' } as never
    expect(threadWaitNow(open)).toEqual({ id: `question:${at}`, question: { text: 'Which one?', suggestions: [] } })
    // the next question of the same thread is another wait
    const next = asking()
    next.lastReport!.at = '2026-11-10T11:00:00.000Z'
    expect(threadWaitNow(next)!.id).not.toBe(threadWaitNow(asking())!.id)

    // answered, gone on, stopped, resolved, or never asked: nothing
    const none: ThreadRecord[] = [asking({ personSaid: [{ text: 'Stripe', at: '2026-11-10T10:05:00.000Z' }] }), asking({ running: true }), asking({ stopped: { at, reason: 'person' } }), asking({ resolvedAt: at }), thread()]
    for (const it of none) expect(threadWaitNow(it)).toBeNull()

    // a command to allow never comes with words for an answer, also beside a question that is still open
    expect(threadWaitNow(thread({ needsYou: true, asks: [ask()] }))).toEqual({ id: 'ask:req_1', question: null })
    expect(threadWaitNow(asking({ needsYou: true, asks: [ask()] }))).toEqual({ id: 'ask:req_1', question: null })
    // a second command is another wait, and the id stays short enough for the platform's column however many there are
    expect(threadWaitNow(thread({ needsYou: true, asks: [ask(), ask({ id: 'req_2' })] }))!.id).toBe('ask:req_1|ask:req_2')
    expect(threadWaitNow(thread({ needsYou: true, asks: Array.from({ length: 60 }, (_, n) => ask({ id: `req_${n}` })) }))!.id.length).toBeLessThanOrEqual(200)
  })
})
