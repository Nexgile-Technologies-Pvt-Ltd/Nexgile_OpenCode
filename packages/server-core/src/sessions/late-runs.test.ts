import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AutomationSystem } from '@nexgile/shared/automations'
import { createPage } from '@nexgile/shared/pages'
import { SessionManager, createManagedSession } from './SessionManager.ts'

/** RUN-08: what becomes of a scheduled time that passed while the workspace was not running. */
describe('scheduled times that passed', () => {
  const DUE = Date.parse('2027-01-03T02:00:00Z')
  let root: string
  let sm: SessionManager
  let system: AutomationSystem
  let started: string[]
  const historyFile = () => join(root, 'automations-history.jsonl')
  const history = () => (existsSync(historyFile()) ? readFileSync(historyFile(), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [])
  const write = (...lines: unknown[]) => writeFileSync(historyFile(), lines.map(line => `${typeof line === 'string' ? line : JSON.stringify(line)}\n`).join(''))

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'late-runs-'))
    const task = (id: string, timezone?: string) => ({ id, cron: '0 2 * * *', ...(timezone ? { timezone } : {}), actions: [{ type: 'prompt', prompt: `${id} $NEXGILE_LOCAL_DATE` }] })
    writeFileSync(join(root, 'automations.json'), JSON.stringify({ version: 2, automations: { SchedulerTick: [task('nightly', 'UTC'), task('kolkata', 'Asia/Kolkata'), task('london', 'Europe/London')] } }))
    started = []
    sm = new SessionManager()
    ;(sm as any).persistSession = () => {}
    ;(sm as any).waitForSessionsLoaded = async () => {}
    sm.setEventSink(() => {})
    system = new AutomationSystem({ workspaceRootPath: root, workspaceId: 'ws', onPromptsReady: prompts => { started.push(...prompts.map(({ prompt }) => prompt)) } })
    sm.automationSystems.set(root, system)
  })
  afterEach(async () => {
    await system.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('run late, each for its own time', async () => {
    await sm.runLate([{ matcherId: 'nightly', due: DUE }, { matcherId: 'kolkata', due: Date.parse('2027-01-02T20:30:00Z') }, { matcherId: 'of-another-workspace', due: DUE }])
    expect(started).toEqual(['nightly 2027-01-03', 'kolkata 2027-01-03'])
  })

  it('not when the task had its turn before the runner was killed: a run, or a start that a limit held back', async () => {
    write(
      { id: 'nightly', ts: DUE + 900, ok: true, prompt: 'nightly' },
      { id: 'london', ts: DUE + 400, ok: true, skipped: 'At its limit' },
      'a line that was cut of',
      { id: 'kolkata', ts: DUE - 86_400_000, ok: true, prompt: 'kolkata' },
    )
    await sm.runLate([{ matcherId: 'nightly', due: DUE }, { matcherId: 'london', due: DUE }])
    expect(started).toEqual([])
    await sm.runLate([{ matcherId: 'kolkata', due: Date.parse('2027-01-02T20:30:00Z') }])
    expect(started).toEqual(['kolkata 2027-01-03'])
  })

  it('not when its chat began, though the history had no time to say so', async () => {
    const chat = createManagedSession({ id: 'chat-1', name: 'Nightly' }, { id: 'ws', name: 'W', rootPath: root, createdAt: 0 } as never, { messagesLoaded: true })
    chat.triggeredBy = { automationId: 'nightly', timestamp: DUE + 200 }
    sm.sessions.set('chat-1', chat)
    await sm.runLate([{ matcherId: 'nightly', due: DUE }])
    expect(started).toEqual([])
    // The next night it is late again
    await sm.runLate([{ matcherId: 'nightly', due: DUE + 86_400_000 }])
    expect(started).toEqual(['nightly 2027-01-04'])
  })

  it('a page whose time passed is refreshed too', async () => {
    const { slug } = createPage(root, { name: 'Open pull requests', kind: 'live', content: '<p>x</p>', refresh: { cron: '0 * * * *', script: 'refresh.ts' } })
    system.reloadPageRefreshMatchers()
    const asked: Array<Record<string, unknown>> = []
    system.eventBus.on('SchedulerTick', payload => { asked.push({ ...payload }) })
    await sm.runLate([{ matcherId: `page:${slug}`, due: DUE }])
    expect(asked).toEqual([expect.objectContaining({ utcTime: new Date(DUE).toISOString(), lateFor: [`page:${slug}`] })])
    expect(started).toEqual([])
  })

  it('stand in the history of the task when they were left out, by the clock of the task, and hold no late run back', async () => {
    await sm.noteLeftOut([{ matcherId: 'nightly', due: '2026-12-31T02:00:00.000Z', count: 3 }, { matcherId: 'kolkata', due: '2026-12-31T20:30:00.000Z', count: 1 }])
    expect(history().map(({ id, ok, skipped }) => ({ id, ok, skipped }))).toEqual([
      { id: 'nightly', ok: true, skipped: 'Left out 3 times, from Thu 31 Dec 2026, 02:00 (UTC) on: the workspace was not running' },
      { id: 'kolkata', ok: true, skipped: 'Left out on Fri 1 Jan 2027, 02:00 (Asia/Kolkata): the workspace was not running' },
    ])
    await sm.runLate([{ matcherId: 'nightly', due: DUE }])
    expect(started).toEqual(['nightly 2027-01-03'])
  })
})
