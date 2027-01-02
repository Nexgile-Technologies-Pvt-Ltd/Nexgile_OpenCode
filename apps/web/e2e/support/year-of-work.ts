/**
 * A workspace that somebody used for a long time: chats, a workstream with its threads and a long chat, and changed files, all with names as people
 * give them (`nameOf`). Nobody can type a year of work in a test, so it is written where the app keeps it, in the workspace's own container, which
 * then starts anew and reads it. Only where runners are containers (`runners.ts`).
 */
import { execFileSync } from 'node:child_process'
import type { TestOrg } from './fixtures.ts'
import { nameOf, slugOf } from './full-org.ts'
import { containerOf, killAndStart } from './killed-runner.ts'

const APP = '/data/config/workspaces/cloud/.nexgile'
const HOUR = 3_600_000

/** What of it a test wants: so many chats, and so many questions in the chat of the workstream, each with the thread that it started. */
export interface YearOfWork { chats: number; questions: number; changedFiles: readonly string[] }

export const chatOf = (n: number): string => `270101-year-${n}`
/** The name of a chat: every one has the word "Kassenbuch", so that a search finds all. The first six are flagged. */
export const chatNameOf = (n: number): string => `${nameOf(n, 84)} Kassenbuch ${n}`

/** Writes the work into the workstream `slug` of a workspace that runs, and comes back when it runs again. */
export async function fillWithWork(org: TestOrg, workspaceId: string, slug: string, { chats, questions, changedFiles }: YearOfWork): Promise<void> {
  const inside = (script: string, input = ''): string =>
    execFileSync('docker', ['exec', '-i', '--user', '10001:10001', containerOf(workspaceId), 'bun', '-e', script], { input, encoding: 'utf8', maxBuffer: 1 << 26 })
  const project = JSON.parse(inside(`process.stdout.write(await Bun.file('${APP}/projects/${slug}/config.json').text())`)) as { id: string; workingDirectory: string }
  const now = Date.now()
  const when = (hoursAgo: number): string => new Date(now - hoursAgo * HOUR).toISOString()
  const lines = (all: readonly object[]): string => `${all.map((one) => JSON.stringify(one)).join('\n')}\n`

  const files: Record<string, string> = {}
  for (let n = 0; n < chats; n++) {
    const last = now - (n + 1) * HOUR
    files[`${APP}/sessions/${chatOf(n)}/session.jsonl`] = lines([
      {
        id: chatOf(n), name: chatNameOf(n), workspaceRootPath: APP, sdkCwd: project.workingDirectory, workingDirectory: project.workingDirectory, projectId: project.id,
        createdAt: last - 60_000, lastUsedAt: last, lastMessageAt: last, messageCount: 2, lastMessageRole: 'assistant', lastFinalMessageId: `m-${n}-2`, preview: nameOf(n),
        sessionStatus: 'todo', labels: [], isFlagged: n < 6, hasUnread: false, enabledSourceSlugs: [], permissionMode: 'ask', connectionLocked: false,
        tokenUsage: { inputTokens: 1_000, outputTokens: 1_000, totalTokens: 2_000, contextTokens: 0, costUsd: 0.01 },
      },
      { id: `m-${n}-1`, type: 'user', content: `${nameOf(n)}?`, timestamp: last - 60_000 },
      { id: `m-${n}-2`, type: 'assistant', content: `The file \`src/${slugOf(n)}.ts\` says it.`, timestamp: last },
    ])
  }
  const order = Array.from({ length: questions }, (_, n) => n)
  files[`${APP}/projects/${slug}/threads/threads.json`] = JSON.stringify({
    version: 1,
    threads: order.map((n) => ({
      id: `thr_${n}`, title: nameOf(n, 76), task: nameOf(n), isolation: 'worktree', waitsFor: [], doneWhen: [nameOf(n + 1)], labels: [], startMode: 'manual', state: 'review_ready',
      createdAt: when(questions - n + 1), startedAt: when(questions - n + 1), folder: project.workingDirectory, branch: `nexgile/${slugOf(n)}`,
      lastReport: { at: when(questions - n), report: { outcome: 'finished', summary: nameOf(n), asked: nameOf(n), did: nameOf(n + 1), assumed: [], couldNotReach: [], doneWhen: [] } },
    })),
  })
  files[`${APP}/projects/${slug}/threads/chat.jsonl`] = lines(order.flatMap((n) => [
    { id: `msg_u${n}`, at: when(questions - n + 1), kind: 'user_message', text: `Question ${n + 1} of the year?`, files: [] },
    { id: `msg_c${n}`, at: when(questions - n + 1), kind: 'thread_card', threadId: `thr_${n}`, replyTo: `msg_u${n}`, title: nameOf(n, 76) },
    { id: `msg_r${n}`, at: when(questions - n), kind: 'coordinator_message', text: `Answer ${n + 1} of the year.\n\n| File | Lines |\n| --- | --- |\n| ${slugOf(n)}.ts | ${n} |`, replyTo: `msg_u${n}` },
  ]))
  for (const file of changedFiles) files[`${project.workingDirectory}/${file}`] = 'export const changed = true\n'

  inside(`import { mkdirSync, writeFileSync } from 'node:fs'; import { dirname } from 'node:path'
    for (const [file, text] of Object.entries(JSON.parse(await Bun.stdin.text()))) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }`, JSON.stringify(files))
  await killAndStart(org, workspaceId)
}
