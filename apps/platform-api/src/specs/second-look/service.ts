/**
 * RUL-6: a second look at the code of a feature (docs/specs/second-look.md): starting it, what it found beside the rules
 * of the document, and taking rules of it over.
 *
 * - **Starting** makes the agent job of kind.ts, one for a feature at a time. It reads the repository that holds most of
 *   the feature's code, among those the person may have the agent read.
 * - **Reading**: the newest result, with what became of its rules since: other words, a suggestion that was accepted, an
 *   open point that was decided. While the organisation limits the agent to what the person can open at the Git host
 *   (BRN-4), a result from a repository they cannot open is not there for them.
 * - **Taking over** writes suggestions with the lines of code as evidence (`writeFindings`), or an open point that asks
 *   which of the two is right (points.ts). A rule that people confirmed takes no suggestion from here.
 *
 * Kill switch: `specs.second_look`. Without it nothing starts and nothing is taken over; what was found can be read.
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus, SECOND_LOOK_LIMITS, type ModelWord, type OpenPointState, type SecondLook, type SecondLookPair, type SecondLookRefusal, type TakenSecondLook, type TakeSecondLookBody } from '@nexgile/platform-client'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { opensOnDemand } from '../agent-jobs/project-repositories.ts'
import type { PersonScope } from '../agent-jobs/person-scope.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { allowedSpecsActions, documentActionsOf, findLiveProject } from '../authz.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { documentReleaseOf } from '../design-docs/document-release.ts'
import { knownRules, writeFindings, type Finding } from '../feature-rechecks/findings.ts'
import { suggestionsOf } from '../feature-rechecks/store.ts'
import { fullDepthOf } from '../full-depth.ts'
import { featureWithRules } from '../feature-rules.ts'
import { raisesPoints } from '../rule-checks/code-wrong.ts'
import { rulesOfFeature, wordingKey, type RuleCertaintyRow } from '../rule-certainty.ts'
import { codeLinesUrl, type CodeRepositoryAddress } from '../rule-evidence/rows.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { SecondLookEnv } from './env.ts'
import { codeOfFeature, repositoryToRead } from './places.ts'
import { raisePoint } from './points.ts'
import { changePairs, newestLook, newestResult, SECOND_LOOK_FLAG, SECOND_LOOK_KIND, type LookWithResult, type StoredPair } from './store.ts'

/** How long a rule that is being taken over is nobody else's; longer than writing fifty suggestions takes. */
const TAKING_MS = 120_000

/** Who asks, where. */
export interface LookAsked {
  principal: Principal
  actor: SpecsChangeActor
  orgId: string
  documentId: string
}

export interface Seen {
  projectId: string
  look: SecondLook
}

const conflict = (reason: SecondLookRefusal, message: string) => new ApiError('conflict', message, { details: { reason } })
const mayRead = (scope: PersonScope | null, gitRepositoryId: string) => !scope || scope.readable.has(gitRepositoryId.toLowerCase())

/** The document, and what the person may have the agent read: asked before the transaction that uses it, for the Git host may be asked. */
async function scopeOf(env: SecondLookEnv, { orgId, documentId, actor }: LookAsked): Promise<PersonScope | null> {
  const projectId = await env.db.withOrg(orgId, async (tx) => (await featureWithRules(tx, documentId, new Date(env.now()))).projectId, { userId: actor.userId, name: 'specs.second_look.project' })
  return env.personScope({ orgId, projectId, userId: actor.userId })
}

function requireOn(env: SecondLookEnv, { orgId, actor }: LookAsked): void {
  if (!env.flagEnabled({ orgId, userId: actor.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: SECOND_LOOK_FLAG } })
}

/** What says whether a rule of the second look can be taken over now. */
interface Now {
  rules: ReadonlyMap<string, RuleCertaintyRow>
  /** The words of every rule in the text. */
  keys: ReadonlySet<string>
  approved: boolean
  suggest: boolean
  points: boolean
  at: number
}

const nowOf = (pair: StoredPair, now: Now): 'same' | 'changed' | 'gone' => {
  const rule = pair.first && now.rules.get(pair.first.ruleId)
  return !rule ? 'gone' : wordingKey(rule.text) === pair.first!.key ? 'same' : 'changed'
}

function mayTake(pair: StoredPair, now: Now): SecondLookPair['may'] {
  if (!now.suggest || !pair.second) return []
  if (pair.first && (pair.difference === null || nowOf(pair, now) !== 'same')) return []
  const free = pair.suggestionId === null && !(pair.taking && now.at - Date.parse(pair.taking) < TAKING_MS)
  const confirmed = pair.first !== null && now.rules.get(pair.first.ruleId)!.state === 'confirmed'
  return [
    ...(free && !now.approved && !confirmed && !now.keys.has(wordingKey(pair.second.text)) ? (['suggestion'] as const) : []),
    ...(now.points && pair.first && pair.point === null ? (['point'] as const) : []),
  ]
}

async function readNow(tx: OrgTx, env: SecondLookEnv, asked: LookAsked): Promise<Now> {
  const { principal, documentId, actor } = asked
  const access = await documentActionsOf(tx, principal, documentId)
  if (!access) throw new ApiError('not_found')
  const [doc] = await tx.named('specs.second_look.lock_state')<{ approved: boolean }>`select lock = 'approved' as approved from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  const rules = await rulesOfFeature(tx, documentId)
  return {
    rules: new Map(rules.map((r) => [r.id, r])),
    // the second look reads the code and knows no values of the document
    keys: new Set(rules.flatMap((r) => [wordingKey(r.text), wordingKey(ruleWords(r.text))])),
    approved: doc?.approved === true,
    suggest: access.actions.has('specs.document.suggest') && env.flagEnabled({ orgId: tx.orgId, userId: actor.userId }),
    points: raisesPoints(env.points, tx.orgId, actor.userId),
    at: env.now(),
  }
}

async function pointStates(tx: OrgTx, projectId: string, numbers: readonly number[]): Promise<Map<number, OpenPointState>> {
  if (numbers.length === 0) return new Map()
  const rows = await tx.named('specs.second_look.points')<{ number: number; state: OpenPointState }>`
    select number, state from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and number = any(array(select value::int from jsonb_array_elements_text((${{ v: [...numbers] }}::jsonb) -> 'v')))`
  return new Map(rows.map((r) => [r.number, r.state]))
}

async function addressOf(tx: OrgTx, repositoryId: string): Promise<CodeRepositoryAddress> {
  const [row] = await tx.named('specs.second_look.repository')<CodeRepositoryAddress>`
    select r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id where c.org_id = ${tx.orgId} and c.id = ${repositoryId}`
  return row ?? { provider: null, htmlUrl: null }
}

async function resultJson(tx: OrgTx, found: LookWithResult, now: Now): Promise<NonNullable<SecondLook['result']>> {
  const { report } = found
  const stored = (report.pairs ?? []).slice(0, SECOND_LOOK_LIMITS.listed)
  const suggestions = await suggestionsOf(tx, stored.flatMap((p) => p.suggestionId ?? []))
  const points = await pointStates(tx, found.projectId, stored.flatMap((p) => p.point ?? []))
  const address = await addressOf(tx, report.repository!.id)
  const commit = report.commit ?? ''
  return {
    jobId: found.id,
    at: (found.finishedAt ?? found.createdAt).toISOString(),
    repository: report.repository!.fullName,
    commit,
    otherRepositories: (report.others ?? []).slice(0, SECOND_LOOK_LIMITS.otherRepositories),
    pairs: stored.map((p, n): SecondLookPair => {
      const state = nowOf(p, now)
      const rule = p.first && now.rules.get(p.first.ruleId)
      const status = p.suggestionId === null ? undefined : suggestions.get(p.suggestionId)
      const point = p.point === null ? undefined : points.get(p.point)
      return {
        n,
        // the report keeps the first thousand characters of a rule
        first: p.first && { ruleId: p.first.ruleId, ref: p.first.ref, text: state === 'same' ? rule!.text : p.first.text, confirmed: rule?.state === 'confirmed', now: state },
        second: p.second && {
          section: p.second.section,
          text: p.second.text,
          code: p.second.code.map((c) => ({ path: c.path, lineFrom: c.from, lineTo: c.to, url: codeLinesUrl(address, { path: c.path, lineFrom: c.from, lineTo: c.to, commit }) })),
          concluded: p.second.concluded,
        },
        by: p.by,
        difference: p.difference,
        elsewhere: p.elsewhere,
        suggestion: status ? { id: p.suggestionId!, status } : null,
        point: point ? { number: p.point!, state: point } : null,
        may: mayTake(p, now),
      }
    }),
    left: (report.left ?? 0) + (report.pairs?.length ?? 0) - stored.length,
    ...(found.model && fullDepthOf(tx.orgId) ? { model: found.model } : {}),
  }
}

/** The person's own view of the newest look (the document's rules read up to its text by `featureWithRules`). */
async function see(tx: OrgTx, env: SecondLookEnv, asked: LookAsked, scope: PersonScope | null): Promise<Seen> {
  const { documentId, actor } = asked
  const { projectId } = await featureWithRules(tx, documentId, new Date(env.now()))
  const now = await readNow(tx, env, asked)
  const newest = await newestLook(tx, documentId)
  const found = await newestResult(tx, documentId)
  const result = found && mayRead(scope, found.report.repository!.gitRepositoryId) ? await resultJson(tx, found, now) : null
  const reading = newest !== null && !isFinalAgentJobStatus(newest.status)
  const project = reading && newest.requestedBy !== actor.userId ? await findLiveProject(tx, projectId) : null
  const role = project && (await allowedSpecsActions(tx, { userId: actor.userId }, project)).role
  const failed = newest !== null && !reading && newest.status !== 'succeeded'
  return {
    projectId,
    look: {
      state: reading ? 'reading' : failed ? 'failed' : result ? 'done' : 'none',
      jobId: newest?.id ?? null,
      startedAt: newest?.createdAt.toISOString() ?? null,
      startedBy: newest?.requestedByName ?? null,
      errorCode: failed ? (newest.errorCode ?? 'turn_failed') : null,
      costUsd: newest?.costUsd ?? 0,
      result,
      approved: now.approved,
      enabled: env.flagEnabled({ orgId: tx.orgId, userId: actor.userId }),
      mayStart: now.suggest && !reading,
      mayStop: reading && (newest.requestedBy === actor.userId || role === 'owner' || role === 'admin'),
    },
  }
}

export async function readLook(env: SecondLookEnv, asked: LookAsked): Promise<Seen> {
  const scope = await scopeOf(env, asked)
  return env.db.withOrg(asked.orgId, (tx) => see(tx, env, asked, scope), { userId: asked.actor.userId, name: 'specs.second_look.read' })
}

/** Has an agent read the code again. 409 `job_running` while another agent job works on the document. */
export async function startLook(env: SecondLookEnv, asked: LookAsked, word: ModelWord = 'recommended'): Promise<Seen> {
  requireOn(env, asked)
  const { orgId, documentId, actor } = asked
  const scope = await scopeOf(env, asked)
  const jobs = env.jobs()
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const { projectId } = await featureWithRules(tx, documentId, new Date(env.now()))
      if (await documentReleaseOf(tx, documentId)) throw conflict('about_release', 'This feature is about the code of a release, and a second look reads the code as it is now.')
      const code = await codeOfFeature(tx, projectId, documentId, opensOnDemand(jobs.flagEnabled, orgId))
      if (code.repositories.length === 0) throw conflict('no_repository', 'The project has no connected repository, so there is no code to look at.')
      const read = repositoryToRead(code, (r) => mayRead(scope, r.gitRepositoryId))
      if (!read) throw conflict('repository_not_read', 'You cannot open the repository of this feature at its Git host, so the agent does not read it for you.')
      const { id, gitRepositoryId, fullName } = read.repository
      await createAgentJobWith(jobs, tx, {
        projectId,
        kind: SECOND_LOOK_KIND,
        documentId,
        secondLook: { repository: { id, gitRepositoryId, fullName }, others: read.others.slice(0, SECOND_LOOK_LIMITS.otherRepositories).map((r) => r.fullName) },
        requestedBy: actor.userId,
        source: 'person',
        ...(env.hasWords({ orgId, userId: actor.userId }) ? { model: word } : {}),
        ...(actor.meta ? { meta: actor.meta } : {}),
      })
      return see(tx, env, asked, scope)
    },
    { userId: actor.userId, name: 'specs.second_look.start' },
  )
}

const dayOf = (found: LookWithResult) => (found.finishedAt ?? found.createdAt).toISOString().slice(0, 10)

/** Takes rules of the newest look over. Each stays by itself: one that changed since, or that somebody took already, is left. */
export async function takeRules(env: SecondLookEnv, asked: LookAsked, body: TakeSecondLookBody): Promise<{ projectId: string; taken: TakenSecondLook }> {
  requireOn(env, asked)
  const { orgId, actor } = asked
  const scope = await scopeOf(env, asked)
  const places = [...new Set(body.rules)]
  /** The result the person looks at, while it is the newest one. */
  const asShown = async (tx: OrgTx): Promise<LookWithResult> => {
    const found = await newestResult(tx, asked.documentId)
    if (!found || !mayRead(scope, found.report.repository!.gitRepositoryId)) throw new ApiError('not_found')
    if (found.id !== body.jobId.toLowerCase()) throw conflict('looked_again', 'Somebody had the code read again since. Look at the new result first.')
    return found
  }
  const taken = body.as === 'point' ? await askWhichIsRight(env, asked, places, asShown) : await suggestRules(env, asked, places, asShown)
  const { projectId, look } = await env.db.withOrg(orgId, (tx) => see(tx, env, asked, scope), { userId: actor.userId, name: 'specs.second_look.taken' })
  return { projectId, taken: { taken, left: places.length - taken, look } }
}

type AsShown = (tx: OrgTx) => Promise<LookWithResult>

async function askWhichIsRight(env: SecondLookEnv, asked: LookAsked, places: readonly number[], asShown: AsShown): Promise<number> {
  const { orgId, actor, documentId } = asked
  const { found, open } = await env.db.withOrg(
    orgId,
    async (tx) => {
      await featureWithRules(tx, documentId, new Date(env.now()))
      const found = await asShown(tx)
      const now = await readNow(tx, env, asked)
      return { found, open: places.filter((n) => found.report.pairs![n] && mayTake(found.report.pairs![n]!, now).includes('point')) }
    },
    { userId: actor.userId, name: 'specs.second_look.ask' },
  )
  const look = { jobId: found.id, orgId, projectId: found.projectId, repository: found.report.repository!, commit: found.report.commit ?? '', day: dayOf(found) }
  let made = 0
  for (const n of open) if ((await raisePoint(env, look, { ...actor, source: 'person' }, n)) !== null) made++
  return made
}

async function suggestRules(env: SecondLookEnv, asked: LookAsked, places: readonly number[], asShown: AsShown): Promise<number> {
  const { orgId, actor, documentId } = asked
  const claimed = await env.db.withOrg(
    orgId,
    async (tx) => {
      const document = await featureWithRules(tx, documentId, new Date(env.now()))
      const found = await asShown(tx)
      const taking = new Date(env.now()).toISOString()
      // two presses at once: the second waits here, and finds what the first one took
      const pairs = await changePairs(tx, found.id, async (stored) => {
        const now = await readNow(tx, env, asked)
        if (now.approved) throw conflict('approved', 'This document is approved, so nothing can be suggested in it. Open it for changes first.')
        const own = places.filter((n) => stored[n] && mayTake(stored[n]!, now).includes('suggestion'))
        for (const n of own) stored[n]!.taking = taking
        return own.map((n) => ({ n, pair: stored[n]! }))
      })
      const [text] = await tx.named('specs.second_look.text')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
      const markdown = text?.markdown ?? ''
      const rules = parseFeatureRules(markdown)
      return { found, pairs: pairs ?? [], document: { id: documentId, title: document.title, markdown, approved: false }, rules, known: await knownRules(tx, documentId, rules) }
    },
    { userId: actor.userId, name: 'specs.second_look.take' },
  )
  const { found, document, rules, known } = claimed
  const repository = found.report.repository!
  const why = `A second look at the code on ${dayOf(found)} wrote this rule.`
  const findings = claimed.pairs.flatMap(({ n, pair }): Array<{ n: number; finding: Finding }> => {
    const second = pair.second!
    const [code = null, ...more] = second.code.map((c) => ({ repository: repository.fullName, ...c }))
    const said = { text: second.text, why, code, more, concluded: second.concluded }
    if (!pair.first) return [{ n, finding: { verdict: 'new', section: second.section, ...said } }]
    const rule = rules.find((r) => known.get(r.line)?.ruleId === pair.first!.ruleId)
    return rule ? [{ n, finding: { verdict: 'changed', rule, ...said } }] : []
  })
  const made = new Map<number, string>()
  let error: string | null = null
  try {
    if (findings.length > 0) {
      const written = await writeFindings(env, {
        job: { id: found.id, orgId, projectId: found.projectId },
        requestedBy: actor.userId,
        model: undefined,
        document,
        // the lines it read are of today: none of them waits for a person, as those of a recheck do
        rules: new Map([...known].map(([line, rule]) => [line, { ...rule, pieces: [] }])),
        findings: findings.map((f) => f.finding),
        commits: new Map([[repository.fullName, found.report.commit ?? '']]),
        isChosen: true,
      })
      error = written.error
      written.findings.forEach((f, i) => f.suggestionId !== null && made.set(findings[i]!.n, f.suggestionId))
    }
  } finally {
    await env.db.withOrg(
      orgId,
      (tx) =>
        changePairs(tx, found.id, (stored) => {
          for (const { n } of claimed.pairs) {
            delete stored[n]!.taking
            stored[n]!.suggestionId ??= made.get(n) ?? null
          }
        }),
      { userId: actor.userId, name: 'specs.second_look.took' },
    )
  }
  if (made.size === 0 && error !== null) throw new ApiError(error as ConstructorParameters<typeof ApiError>[0])
  return made.size
}
