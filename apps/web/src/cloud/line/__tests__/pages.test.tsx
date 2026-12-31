/** TIM-4: the card of work that waits in line on the pages that show this work: in the place of their own words, with one button that takes it out. In the running app: `specs-agent-line.e2e.ts`. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactElement } from 'react'
import type { MySetupHandover, WorkspaceLine, WorkspaceWorkRef } from '@nexgile/platform-client'
import { HandedOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import { AnalyzePanelView } from '../../../specs/agent/AnalyzePanel'
import { CheckPanelView } from '../../../specs/agent/CheckPanel'
import { RunDetailView, runWorkInLine } from '../../../specs/automations/AutomationRunPage'
import { ComparisonView } from '../../../specs/compare-systems/ComparisonPage'
import { ThemeProposalsPanel } from '../../../specs/feedback/ThemeProposalsPanel'
import { RunNotes } from '../../../specs/items/run/RunNotes'
import { DescribeDrawings } from '../../../specs/knowledge/FilePictures'
import { SessionPanel } from '../../../specs/lost-programs/parts'
import { RestsView } from '../../../specs/open-points/RestsOnIt'
import { SecondLookView } from '../../../specs/second-look/SecondLookPage'
import { AgentRunPanel } from '../../../specs/tests/RunWithAgent'
import { Conversation } from '../../../studio/assistant/Conversation'
import { useJobInLine, waitingJob } from '../JobInLine'
import { lineStoreFor } from '../line-store'
import { AT, lineClient, lineOf, ORG, PROJECT, switchTo, waiting } from './fixtures'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ID = id(7)
const noop = () => undefined
beforeEach(() => switchTo(true))
afterAll(() => switchTo(null))

/** The pages ask with the client of the tab: its answer is there before they are drawn. */
async function lineIs(line: WorkspaceLine, project: string | null = PROJECT): Promise<void> {
  const real = platform.call
  platform.call = lineClient({ 'workspaces.line': [line], 'specs.projects.workspaceLine': [line] }).client.call
  try {
    await lineStoreFor(platform, ORG, project).load()
  } finally {
    platform.call = real
  }
}
const inOrg = (node: ReactElement) => render(<HandedOrg handover={{ orgId: ORG, slug: 'acme', orgName: 'Acme', step: 'git' } as unknown as MySetupHandover}>{node}</HandedOrg>)
const job = (over: object = {}) => ({ id: ID, projectId: PROJECT, status: 'queued', kind: 'draft', target: 'requirements', createdAt: AT, startedAt: null, finishedAt: null, errorCode: null, costUsd: null, result: null, suggestionCount: 0, skippedCount: 0, guessCount: 0, requestedBy: null, requestedByName: null, ...over })
const JOB: WorkspaceWorkRef = { type: 'job', projectId: PROJECT, jobId: ID }
const props = <T extends (p: never) => unknown>(p: object) => p as unknown as Parameters<T>[0]

const automation = { id: id(20), projectId: PROJECT, name: 'Nightly', action: { type: 'webhook', url: 'https://hooks.acme.test' }, trigger: { type: 'manual' }, triggers: [], runAs: null }
const automationRun = { id: id(21), status: 'running', createdAt: AT, startedAt: AT, finishedAt: null, costUsd: null, errorCode: null, triggerSummary: { type: 'manual' }, chainDepth: 0, test: false, agentJobId: ID, threadRef: null, effectivePermissions: null, webhookStatus: null, reason: null }

/** Each page with work that has not begun: its own words, its own button, and the name of the work. */
const PAGES: ReadonlyArray<{ name: string; work: WorkspaceWorkRef; node(): ReactElement; words: string; stop?: string; keepsStop?: true; project?: null }> = [
  { name: 'a check', work: JOB, words: 'Queued', node: () => <CheckPanelView {...props<typeof CheckPanelView>({ job: job({ kind: 'check' }), proposals: [], specs: [], specId: id(3), busy: false, canDecide: true, deciding: null, problem: null, acceptedAll: null, onSpec: noop, onStart: noop, onClose: noop, onAcceptAll: noop })} />, keepsStop: true },
  { name: 'an analysis', work: JOB, words: 'Queued', node: () => <AnalyzePanelView {...props<typeof AnalyzePanelView>({ job: job({ kind: 'analyze_requirements' }), canStart: true, busy: false, problem: null, onStart: noop, onGo: noop, onShowSuggestion: noop })} />, keepsStop: true },
  { name: 'a comparison', work: JOB, words: 'The agent is comparing', stop: 'data-compare-stop', node: () => <ComparisonView {...props<typeof ComparisonView>({ orgId: ORG, orgSlug: 'acme', busy: false, onCompare: noop, onStop: noop, onTakeOut: noop, onDelete: noop, comparison: { id: id(4), systems: [], job: { ...job(), at: AT, mayStop: true }, comparedAt: null, comparedByName: null, rows: [], left: [], moreLeft: 0, enabled: true, mayChange: true, mayCompare: false } })} /> },
  { name: 'a second look', work: JOB, words: 'reads', stop: 'data-look-stop', node: () => <SecondLookView {...props<typeof SecondLookView>({ look: { state: 'reading', jobId: ID, startedAt: AT, startedBy: null, errorCode: null, costUsd: 0, result: null, approved: false, enabled: true, mayStart: false, mayStop: true }, place: { orgSlug: 'acme', projectId: PROJECT, projectKey: 'SHOP', href: '/' }, busy: false, onTake: noop, onStart: noop, onStop: noop })} /> },
  { name: 'themes', work: JOB, words: 'The agent', stop: 'data-suggest-cancel', node: () => <ThemeProposalsPanel {...props<typeof ThemeProposalsPanel>({ orgSlug: 'acme', projectKey: 'SHOP', state: { job: job(), proposals: [], deciding: new Set(), problem: null, busy: false }, canTriage: true, canCancel: true, onAccept: noop, onReject: noop, onAcceptAll: noop, onCancel: noop })} /> },
  { name: 'pictures', work: JOB, words: 'The agent', node: () => <DescribeDrawings {...props<typeof DescribeDrawings>({ data: { pictures: [], agent: { allowed: true, enabled: true, readiness: { ready: true }, job: job() } }, settingsHref: '/', busy: false, problem: null, setup: null, onDescribe: noop })} /> },
  { name: 'what rests on an assumption', work: JOB, words: 'The agent', node: () => <RestsView {...props<typeof RestsView>({ at: { orgSlug: 'acme', projectKey: 'SHOP' }, projectId: PROJECT, rests: { requirements: [], designs: [], items: [], job: { ...job(), documents: [], followUps: [], suggestions: 0, skipped: 0, by: null, byName: null, at: AT } }, wrong: true, mayEdit: true, mayMakeItems: true, agentOn: true, busy: false, problem: null, onRetry: null, onChanges: noop, onFollowUp: noop })} /> },
  { name: 'a walk', work: { type: 'program', projectId: PROJECT, programId: id(5), sessionId: ID }, words: 'The agent starts', stop: 'data-lost-stop', node: () => <SessionPanel {...props<typeof SessionPanel>({ projectId: PROJECT, program: { id: id(5), kind: 'web', session: { id: ID, status: 'queued', error: null, screens: 0, tries: 0, costUsd: 0, maxCostUsd: 5, createdAt: AT, startedBy: null }, mayStart: false, mayEdit: true, onProduction: false, enabled: true }, busy: false, onStart: noop, onStop: noop })} /> },
  { name: 'a test run', work: { type: 'test_run', projectId: PROJECT, testRunId: id(6), agentRunId: ID }, words: '', stop: 'data-agent-stop', node: () => <AgentRunPanel {...props<typeof AgentRunPanel>({ projectId: PROJECT, answer: { mayStop: true, agentRun: { id: ID, runId: id(6), status: 'queued', errorCode: null, done: 0, executionIds: [], currentExecutionId: null, costUsd: 0, maxCostUsd: 20, startedBy: null, stoppedBy: null, createdAt: AT, results: {} } }, orgSlug: 'acme', keyOf: () => null, stopping: false, problem: null, onStop: noop })} /> },
  { name: 'an automation', work: JOB, words: '', node: () => <RunDetailView {...props<typeof RunDetailView>({ orgSlug: 'acme', projectKey: 'SHOP', run: automationRun, automation, orgPause: null, work: { job: job(), specSlug: null, cloudRun: null }, onRead: noop })} /> },
]
/** The buttons that stop these stand beside the card. */
const BESIDE: typeof PAGES = [
  { name: 'a task in the cloud', work: { type: 'cloud_run', projectId: PROJECT, runId: ID }, words: '', node: () => <RunNotes {...props<typeof RunNotes>({ client: platform, orgId: ORG, orgSlug: 'acme', projectKey: 'SHOP', now: Date.parse(AT), run: { id: ID, projectId: PROJECT, status: 'queued', heldBy: null, waitsFor: [], changes: [], startedAt: null, errorCode: null, errorMessage: null, statusSync: 'on', mode: 'build', createdAt: AT, updatedAt: AT } })} /> },
  { name: "Studio's assistant", project: null, work: { type: 'studio', studioProjectId: id(8), chatId: id(9), messageId: ID }, words: '', node: () => <Conversation {...({ place: { orgId: ORG, projectId: id(8), chatId: id(9) }, messages: [{ id: ID, role: 'assistant', status: 'streaming', text: '', error: null, questions: null, reading: null, documents: null, proposals: null, note: null, answers: null, createdAt: AT }], isSending: false, versionPath: () => '', onAnswer: noop, onGoOn: noop, proposals: null } as unknown as ComponentProps<typeof Conversation>)} /> },
]

describe('work that waits in line, on its own page', () => {
  for (const page of [...PAGES, ...BESIDE]) {
    const isBeside = BESIDE.includes(page)
    test(page.name, async () => {
      const project = page.project === null ? null : PROJECT
      await lineIs(lineOf({ mine: [waiting({ kind: 'draft', work: page.work, place: 3 })], waiting: 5 }), project)
      const html = inOrg(page.node())
      expect(textOf(html)).toMatch(/This work waits in line: place 3|Your request waits in line: place 3/)
      expect(html).toContain('data-line-who')
      expect(html.match(/data-line-out=/g)?.length ?? 0).toBe(isBeside ? 0 : 1)
      if (page.stop) expect(html).not.toContain(page.stop)

      // somebody else's, or not read yet: the page as it was
      await lineIs(lineOf({ mine: [waiting()] }), project)
      const others = inOrg(page.node())
      expect(others).not.toContain('data-line-card')
      expect(textOf(others)).toContain(page.words)
      if (page.stop) expect(others).toContain(page.stop)

      // the switch is off
      switchTo(false)
      expect(inOrg(page.node())).not.toContain('data-line')
    })
  }

  test('only a job that has not begun waits', () => {
    expect([waitingJob({ id: ID, status: 'queued' }), waitingJob({ id: ID, status: 'dispatched' }), waitingJob({ id: ID, status: 'running' }), waitingJob(null), waitingJob(undefined)]).toEqual([ID, null, null, null, null])
    const Nothing = () => <>{useJobInLine({ projectId: PROJECT, jobId: null }).live}</>
    expect(inOrg(<Nothing />)).toBe('')
  })

  test('what of an automation waits: its job, its task in the cloud, or the answer of its agent', () => {
    const chat = (status: string, text = '') => ({ chatId: id(30), chat: { status: 'ready', messages: [{ id: id(31), role: 'person' }, { id: id(32), role: 'agent', status, text }] } }) as never
    expect(runWorkInLine(PROJECT, { job: job() as never, cloudRun: null }, null)).toEqual(JOB)
    expect(runWorkInLine(PROJECT, { job: job({ status: 'running' }) as never, cloudRun: { id: ID, status: 'queued' } as never }, null)).toEqual({ type: 'cloud_run', projectId: PROJECT, runId: ID })
    expect(runWorkInLine(PROJECT, { job: null, cloudRun: { id: ID, status: 'running' } as never }, chat('streaming'))).toEqual({ type: 'chat', projectId: PROJECT, chatId: id(30), messageId: id(32) })
    for (const over of [chat('done'), chat('streaming', 'It says'), { chatId: id(30), chat: { status: 'loading' } } as never, null, undefined]) expect(runWorkInLine(PROJECT, { job: null, cloudRun: null }, over)).toBeNull()
  })
})
