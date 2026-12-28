/**
 * LRN-5: what the tests of deciding about a proposal share, on top of the world of LRN-4 (learning-world.ts): the co-editing service, through
 * which a skill's text changes, and the runner of the agent jobs, played by the test (`play.answer`).
 */
import { createJobQueue } from '@nexgile/db'
import { SkillTryView, type AcceptSkillProposalBody, type SkillProposal } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { until } from '../../../../test/helpers/agent-runs.ts'
import { createFakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB } from '../../agent-jobs/service.ts'
import { applyServerChange, startCollab } from '../../collab/index.ts'
import { FOLLOW_UP, learningWorld, NOTE, ok, type Project } from './learning-world.ts'

const ENGINE_WS = 'engine-ws-skill-try'

export async function decidingWorld(tag: string) {
  const x = await learningWorld(tag)
  const { w, A, P, org } = x
  const collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })

  /** The agent of the tries: what it answers a request with, or why it does not; every request, in order. */
  const play = {
    answer: ((_: SpecAgentJobRequest) => ({ reply: 'An answer.' })) as (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | Promise<Partial<SpecAgentJobResult>>,
    requests: [] as SpecAgentJobRequest[],
    config: { ...w.config.specsAgent, personJobsPerHour: 1000, orgDailyCostUsd: 1000, orgConcurrentJobs: 10 } as SpecsAgentConfig,
    off: new Set<string>(),
  }
  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    play.requests.push(req)
    const sessionId = `session-try-${play.requests.length}`
    const finish = (answer: Partial<SpecAgentJobResult>) => runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId: req.jobId, sessionId, ok: true, usage: { model: 'scripted', inputTokens: 900, outputTokens: 90, costUsd: 0.01 }, ...answer }])
    setTimeout(() => void Promise.resolve(play.answer(req)).then(finish, () => finish({ ok: false, error: 'turn_failed' })), 5)
    return { sessionId, ...(req.mcp ? { toolsReachable: true } : {}) }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  const no = async () => {
    throw new Error('each project of this test has its agent workspace')
  }
  configureAgentJobs({
    ...agentJobsEnvOf(w.deps),
    config: play.config,
    flagEnabled: (flag) => !play.off.has(flag),
    runnerCalls: runner.deps,
    runners: { ...agentJobsEnvOf(w.deps).runners, createAgentWorkspace: no, setAgentWorkspaceRepositories: async () => ({ added: [], removed: [] }) } as never,
    waitPollMs: 25,
    flagPollMs: 100,
  })
  const registry = new JobRegistry()
  registerAgentJobJobs(registry)
  const queue = createJobQueue(w.t.db)

  const post = (p: Project, id: string, what: string, who: Person, body: unknown = {}): Promise<Answer> => w.call(who, 'POST', `${org}/spec-projects/${p.id}/skill-proposals/${id}/${what}`, body)
  const self = {
    ...x,
    play,
    accept: async (p: Project, id: string, who: Person = P.editor, body?: AcceptSkillProposalBody) => post(p, id, 'accept', who, body ?? { revision: (await x.proposal(p, id, who)).revision ?? undefined }),
    goBack: (p: Project, id: string, who: Person = P.editor) => post(p, id, 'go-back', who),
    recommend: (p: Project, id: string, who: Person, recommend = true) => post(p, id, 'recommend', who, { recommend }),
    send: (p: Project, id: string, who: Person = P.editor) => post(p, id, 'send', who),
    tryIt: (p: Project, id: string, who: Person = P.editor) => post(p, id, 'try', who),
    async tried(p: Project, id: string, who: Person = P.editor): Promise<SkillTryView> {
      const r = await w.call(who, 'GET', `${org}/spec-projects/${p.id}/skill-proposals/${id}/try`)
      if (r.status !== 200) throw new Error(`the try answered ${r.status} ${r.text}`)
      return SkillTryView.parse(r.body)
    },
    /** What waits for the agent is asked and answered. */
    async work(): Promise<void> {
      for (;;) {
        const jobs = await queue.claim('test-worker', [DISPATCH_JOB], 20, 60)
        if (jobs.length === 0) return
        for (const job of jobs) {
          await registry.get(DISPATCH_JOB)!.handler(job.payload, {
            jobId: job.id,
            kind: DISPATCH_JOB,
            orgId: job.orgId,
            attempt: job.attempt,
            maxAttempts: job.maxAttempts,
            log: w.deps.logger,
            signal: new AbortController().signal,
            db: w.t.db,
            queue,
            now: () => new Date(w.clock.now),
          })
          await queue.complete(job.id, 'test-worker')
        }
        await agentJobWaitsIdle()
      }
    },
    /** A project with the eleven chats and its automation, and the proposals `changes` made in one night of it (three at most). */
    async withProposals(...changes: Array<(p: Project) => Promise<Record<string, unknown>> | Record<string, unknown>>) {
      const p = await x.project()
      await x.elevenChats(p)
      const automationId = await x.improve(p)
      return { p, automationId, ids: await self.night(p, automationId, changes) }
    },
    async night(p: Project, automationId: string, changes: ReadonlyArray<(p: Project) => Promise<Record<string, unknown>> | Record<string, unknown>>): Promise<string[]> {
      const at = await x.proposing(await x.start(automationId))
      const ids: string[] = []
      const says = ['People asked to add what a failure leads to.', 'Values came without a unit, nearly each time.', 'Nobody could say why something was decided.']
      for (const [i, change] of changes.entries()) {
        const r = ok(await x.propose(at.turn, { ...(changes.length > 1 ? { saw: says[i] } : {}), places: at.places, ...(await change(p)) }))
        ids.push(r.structuredContent.proposal)
      }
      await x.runs.end(at.second)
      return ids
    },
    /** What the skill holds, in the database, and what its versions are, the oldest first. */
    async versionsOf(skillId: string) {
      return (await w.t.admin`
        select id, kind, name, markdown, restored_from_version_id as "from", created_by as "by" from spec_document_versions where document_id = ${skillId} order by created_at, id`) as Array<{ id: string; kind: string; name: string | null; markdown: string; from: string | null; by: string | null }>
    },
    /** Somebody writes in the skill, in the editor; the text is in the database afterwards. */
    async write(skillId: string, markdown: string, who: Person = P.mia): Promise<void> {
      const revision = async () => ((await w.t.admin`select revision::int as r from spec_documents where id = ${skillId}`) as Array<{ r: number }>)[0]!.r
      const before = await revision()
      await applyServerChange(A, skillId, { kind: 'api', actorUserId: who.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
      await until(revision, (r) => r > before, 'the text to be written')
    },
    auditOf: async (id: string) => ((await w.t.admin`select action from audit_events where target_id = ${id} order by occurred_at, id`) as Array<{ action: string }>).map((r) => r.action.replace('specs.skill_proposal.', '')),
    async close(words: readonly string[]) {
      configureAgentJobs(null)
      await agentJobWaitsIdle()
      await collab.close()
      await x.close(words)
    },
  }
  return self
}
export type DecidingWorld = Awaited<ReturnType<typeof decidingWorld>>
export { FOLLOW_UP, NOTE }
export type { SkillProposal }
