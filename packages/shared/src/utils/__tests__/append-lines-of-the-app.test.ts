/**
 * Records that grow line by line: a program that ended, or a disk that was full, in the middle of a line costs that line only. The next one used to stand behind
 * the half one, and was lost with it: a decision, a run of an automation, a call that is to be tried again (#2305).
 */
import { afterAll, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AutomationEventLogger } from '../../automations/event-logger.ts'
import { appendAutomationHistoryEntry } from '../../automations/history-store.ts'
import { RetryScheduler } from '../../automations/retry-scheduler.ts'
import { DecisionRecorder } from '../../decisions/records.ts'

const root = mkdtempSync(join(tmpdir(), 'append-lines-app-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const writers: [string, (folder: string, n: number) => Promise<unknown>][] = [
  ['events.jsonl', async (folder, n) => { const logger = new AutomationEventLogger(folder); logger.log({ type: `n${n}`, data: {} } as never); await logger.close() }],
  ['automations-history.jsonl', (folder, n) => appendAutomationHistoryEntry(folder, { id: `n${n}`, ts: n })],
  ['automations-retry-queue.jsonl', (folder, n) => new RetryScheduler({ workspaceRootPath: folder }).enqueue(`n${n}`, { type: 'webhook', url: 'https://hooks.test/' } as never, 'https://hooks.test/')],
  ['decisions.jsonl', (folder, n) => new DecisionRecorder({ path: join(folder, 'decisions.jsonl') }).append({ kind: 'followup', decisionId: `n${n}` } as never)],
]

test.each(writers)('%s', async (name, write) => {
  const folder = join(root, name)
  mkdirSync(folder)
  await write(folder, 1)
  appendFileSync(join(folder, name), '{"id":"n2","ac')
  await write(folder, 3)
  await write(folder, 4)
  const lines = readFileSync(join(folder, name), 'utf8').trim().split('\n')
  expect(lines.map(line => /n\d/.exec(line)?.[0])).toEqual(['n1', 'n2', 'n3', 'n4'])
  for (const line of lines.toSpliced(1, 1)) expect(() => JSON.parse(line)).not.toThrow()
})
