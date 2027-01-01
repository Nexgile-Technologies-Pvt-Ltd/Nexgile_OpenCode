/**
 * "Why?" beside a rule of a feature document (DBR-3.2, docs/specs/rule-evidence.md): asking, reading the stored answer and
 * keeping its reason as a source.
 *
 * - **Asking** starts the agent job of kind.ts, one at a time for a rule. A whole answer that is younger than a day, of a
 *   rule whose words and evidence are the same, is answered again without a job.
 * - **Reading**: every answer names the repositories it was read from. While the organisation limits the agent to what
 *   the person can open at the Git host (BRN-4), an answer from a repository they cannot open is not there for them.
 * - **Keeping** writes a source of the kind `change`: the words that give the reason, and where they stand.
 *
 * Kill switches: `specs.rule_why`, and `specs.rule_evidence`, without which no rule has lines of code.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, RULE_WHY_NAMED_MAX, type RuleWhy } from '@nexgile/platform-client'
import type { Principal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { personScopeCheck, type PersonScope, type PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, createAgentJobWith, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { documentActionsOf } from '../authz.ts'
import { featureWithRules } from '../feature-rules.ts'
import { namedWords } from '../named-words.ts'
import { attachSource, changeSource, hasSource, readerOf, requirementSourcesEnv, sourcesOn, SourceRefused, type CheckedSource, type RequirementSourcesEnv } from '../requirement-sources.ts'
import type { CheckableRule } from '../rule-certainty.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { RuleCode } from './collect.ts'
import { codeOfRule, EXPLAIN_RULE_KIND, jobsOfRule, RULE_WHY_FLAG, ruleInText, type WhyJob } from './store.ts'

/** How long a whole answer is given again without a job. */
export const WHY_FRESH_MS = 24 * 3_600_000

export interface RuleWhyEnv {
  db: Db
  now: () => number
  jobs: () => AgentJobsEnv
  sources: RequirementSourcesEnv
  personScope: PersonScopeCheck
  flagEnabled: (who: { orgId: string; userId: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export function ruleWhyEnv(deps: AppDeps): RuleWhyEnv {
  return {
    db: deps.db,
    now: deps.now,
    // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
    jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
    sources: requirementSourcesEnv(deps),
    personScope: personScopeCheck({ db: deps.db, git: deps.git }),
    flagEnabled: (who) => deps.flags.isEnabled(RULE_WHY_FLAG, who) && deps.flags.isEnabled('specs.rule_evidence', who),
  }
}

/** Who asks, where. */
export interface WhyAsked {
  principal: Principal
  actor: SpecsChangeActor
  orgId: string
  documentId: string
  ruleId: string
}

interface Seen {
  projectId: string
  rule: CheckableRule
  /** The rule's lines of code that the person may have the agent read, and whether there are others. */
  pieces: RuleCode[]
  hidden: boolean
  /** The newest answer, or question at work, that is theirs to see. */
  job: WhyJob | null
  why: RuleWhy
}

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const mayRead = (scope: PersonScope | null, repositoryId: string) => !scope || scope.readable.has(repositoryId.toLowerCase())

/** The reason of an answer as a source of the rule: the words that give it, under the name of the text they stand in. */
function reasonSource(job: WhyJob): CheckedSource | null {
  const { answer, connectionId } = job.report
  if (answer?.outcome !== 'reason' || !answer.source || !answer.change) return null
  const { source, change } = answer
  const name = [source.name, source.title].filter(Boolean).join(' ')
  return changeSource({ connectionId: connectionId ?? null, name, date: change.date, url: source.url, quote: source.quote })
}

/** A person's rights on the document; 404 without any. The route's `authorize` has checked that they have a role on its project. */
async function rightsOf(tx: OrgTx, { principal, documentId }: WhyAsked): Promise<{ edit: boolean; suggest: boolean }> {
  const access = await documentActionsOf(tx, principal, documentId)
  if (!access) throw new ApiError('not_found')
  return { edit: access.actions.has('specs.document.edit'), suggest: access.actions.has('specs.document.suggest') }
}

/** What the document names for the rule besides its code, the newest first. */
async function namedFor(tx: OrgTx, { principal, documentId }: WhyAsked, projectId: string, rule: CheckableRule): Promise<Pick<RuleWhy, 'named'>> {
  const named = rule.anchor === null ? [] : await namedWords(tx, readerOf(principal), { id: documentId, projectId }, rule.anchor, RULE_WHY_NAMED_MAX)
  return named.length === 0 ? {} : { named }
}

/** The person's own view of a rule: 409 once the rule is not in the text. */
async function see(tx: OrgTx, env: RuleWhyEnv, asked: WhyAsked, scope: PersonScope | null, projectId: string): Promise<Seen> {
  const rule = await ruleInText(tx, projectId, asked.documentId, asked.ruleId)
  if (!rule) throw conflict('not_in_text', 'This rule is no longer in the text.')
  const rights = await rightsOf(tx, asked)
  const all = await codeOfRule(tx, rule)
  const pieces = all.filter((p) => mayRead(scope, p.repository.gitRepositoryId))
  const job = (await jobsOfRule(tx, rule.id)).find((j) => j.report.repositories?.every((id) => mayRead(scope, id))) ?? null
  const answer = job?.report.answer ?? null
  const asking = job !== null && !isFinalAgentJobStatus(job.status)
  const outdated = answer !== null && (job!.report.textKey !== rule.textKey || job!.report.evidenceKey !== rule.evidenceKey)
  const fresh = answer !== null && !outdated && answer.notRead.length === 0 && env.now() - job!.createdAt.getTime() < WHY_FRESH_MS
  const source = job && reasonSource(job)
  const kept = source !== null && rule.anchor !== null && (await hasSource(tx, asked.documentId, rule.anchor, source))
  return {
    projectId,
    rule,
    pieces,
    hidden: all.length > pieces.length,
    job,
    why: {
      ruleId: rule.id,
      state: job === null ? 'none' : asking ? 'asking' : answer ? 'answered' : 'failed',
      askedAt: job?.createdAt.toISOString() ?? null,
      jobId: job?.id ?? null,
      errorCode: job && !asking && !answer ? (job.errorCode ?? 'turn_failed') : null,
      answer,
      outdated,
      canAsk: rights.suggest && pieces.length > 0 && !asking && !fresh,
      canKeep: rights.edit && source !== null && !outdated && !kept && sourcesOn(env.sources, tx.orgId, asked.actor.userId),
      kept,
      ...(await namedFor(tx, asked, projectId, rule)),
    },
  }
}

/** The document's project and what the person may have the agent read there: asked before the transaction that uses it, for the Git host may be asked. */
async function scopeOf(env: RuleWhyEnv, asked: WhyAsked): Promise<PersonScope | null> {
  const { orgId, documentId, actor } = asked
  if (!env.flagEnabled({ orgId, userId: actor.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: RULE_WHY_FLAG } })
  const projectId = await env.db.withOrg(orgId, async (tx) => (await featureWithRules(tx, documentId, new Date(env.now()))).projectId, { userId: actor.userId, name: 'specs.rule_why.project' })
  return env.personScope({ orgId, projectId, userId: actor.userId })
}

/** The stored answer, without asking anybody. */
export async function readWhy(env: RuleWhyEnv, asked: WhyAsked): Promise<Pick<Seen, 'projectId' | 'why'>> {
  const scope = await scopeOf(env, asked)
  return env.db.withOrg(
    asked.orgId,
    async (tx) => see(tx, env, asked, scope, (await featureWithRules(tx, asked.documentId, new Date(env.now()))).projectId),
    { userId: asked.actor.userId, name: 'specs.rule_why.read' },
  )
}

/** Asks why. Answers the question at work, or a whole answer of today, in place of a second one. */
export async function askWhy(env: RuleWhyEnv, asked: WhyAsked): Promise<Pick<Seen, 'projectId' | 'why'>> {
  const { orgId, documentId, ruleId, actor } = asked
  const scope = await scopeOf(env, asked)
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const { projectId } = await featureWithRules(tx, documentId, new Date(env.now()))
      // two presses at once: the second waits here, and finds the first one's job
      await tx.named('specs.rule_why.lock')`select id from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId} and id = ${ruleId} for no key update`
      const seen = await see(tx, env, asked, scope, projectId)
      if (seen.why.state === 'asking') return seen
      if (!(await rightsOf(tx, asked)).suggest) throw new ApiError('forbidden')
      if (seen.pieces.length === 0) {
        throw seen.hidden
          ? conflict('repository_not_read', 'You cannot open the repository of this rule at its Git host, so the agent does not read it for you.')
          : conflict('no_code_evidence', 'No line of code of a connected repository is named for this rule.')
      }
      if (!seen.why.canAsk) return seen
      await createAgentJobWith(env.jobs(), tx, { projectId, kind: EXPLAIN_RULE_KIND, ruleWhy: { documentId, ruleId }, requestedBy: actor.userId, source: 'person', ...(actor.meta ? { meta: actor.meta } : {}) })
      return see(tx, env, asked, scope, projectId)
    },
    { userId: actor.userId, name: 'specs.rule_why.ask' },
  )
}

/** Keeps the reason of an answer as a source of the rule. Twice is fine. */
export async function keepReason(env: RuleWhyEnv, asked: WhyAsked, jobId: string): Promise<Pick<Seen, 'projectId' | 'why'>> {
  const { principal, actor, orgId, documentId } = asked
  const scope = await scopeOf(env, asked)
  /** The answer as it is now: the rule may have changed, and another answer may have come. */
  const reason = async (tx: OrgTx): Promise<{ seen: Seen; source: CheckedSource }> => {
    const seen = await see(tx, env, asked, scope, (await featureWithRules(tx, documentId, new Date(env.now()))).projectId)
    if (seen.job?.id !== jobId || !seen.why.answer) throw conflict('answered_again', 'This rule was asked about again. Read the new answer first.')
    const source = reasonSource(seen.job)
    if (!source) throw conflict('no_reason', 'This answer has no reason that could be kept.')
    if (seen.why.outdated) throw conflict('outdated', 'The rule has other words, or other lines of code, than when this was answered. Ask again.')
    return { seen, source }
  }
  const { seen } = await env.db.withOrg(orgId, reason, { userId: actor.userId, name: 'specs.rule_why.keep_check' })
  if (!seen.why.kept) {
    try {
      // `outdated` compared the evidence, which a rule has at its place only
      await attachSource(env.sources, principal, actor, orgId, documentId, { anchor: seen.rule.anchor!, suggestionId: null }, () => Promise.resolve(async (tx) => (await reason(tx)).source))
    } catch (err) {
      // a second press at the same time
      if (!(err instanceof SourceRefused && err.problem === 'already_there')) throw err
    }
  }
  return readWhy(env, asked)
}

