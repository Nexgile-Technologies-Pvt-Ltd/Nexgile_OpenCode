/**
 * RUL-6: the agent job `feature_second_look`: an agent writes down the rules that the code of a feature has, without
 * knowing that somebody did so before, and the two sets are compared (docs/specs/second-look.md).
 *
 * - Only `startLook` (service.ts) creates it; SAG-01's create route does not list the kind. The turn reads a checkout of
 *   one repository of the project, as the person who asked.
 * - The prompt says nothing of the rules that are there, and which files not to open (`buildSecondLookPrompt`).
 * - The lines the answer names are compared with the files (`checkCodeSources`); lines that the quote does not stand in
 *   are looked for once more where it does, and dropped when it stands nowhere.
 * - `compareRules` pairs the rules, by their lines of code first and by their words then. The result is the job's report.
 *   Nothing in the document changes: a person takes over what they want. Where a rule that people confirmed is
 *   contradicted, an open point about it is proposed (points.ts).
 * - A weakness in the code goes to the project's security contacts and into no rule (`../job-weaknesses.ts`).
 */
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { compareRules, COMPARED_RULES_MAX, type ComparedRule } from '@nexgile/spec-model/rule-comparison'
import { buildSecondLookPrompt, parseSecondLookReply, type SecondLookCode } from '@nexgile/spec-model/second-look'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { AgentJobTargetGone, invalidTarget } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { cutText } from '../feature-rechecks/findings.ts'
import { suggestionsOf } from '../feature-rechecks/store.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { reportJobWeaknesses } from '../job-weaknesses.ts'
import { rulesOfFeature, wordingKey } from '../rule-certainty.ts'
import { checkCodeSources, type CodeOutcome } from '../rule-evidence/check.ts'
import { projectWritingStandard } from '../templates.ts'
import type { SecondLookEnv } from './env.ts'
import { codeOfFeature, linesOfRules, placesIn, titlesAround } from './places.ts'
import { contradicts, raisePoint } from './points.ts'
import { fitPairs, newestResult, reportOf, SECOND_LOOK_KIND, type SecondLookReport, type StoredPair } from './store.ts'

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
/** Comparing the lines of a whole answer with their files, which are read once each. */
const LINES_BUDGET_MS = 60_000
/** Characters of a rule that a report keeps. */
const RULE_CHARS = 1_000

/** What `onResult` needs from the time the prompt was made. */
interface LookContext {
  /** What holds documents in the repository: no evidence is taken from there. */
  documents: string[]
}

/** A piece of evidence whose lines are the file's. `text` null: the host did not answer, so nobody has compared them. */
export interface CheckedPiece {
  path: string
  from: number
  to: number
  text: string | null
}

/** The lines that an answer names, by the piece that names them; those that are not in the code are left out. */
export async function checkedPieces<P extends SecondLookCode>(env: Pick<SecondLookEnv, 'evidence'>, who: { orgId: string; projectId: string; userId: string }, repository: string, commit: string, pieces: readonly P[]): Promise<Map<P, CheckedPiece>> {
  const check = { ...env.evidence, budgetMs: LINES_BUDGET_MS }
  const ask = (pieces: readonly SecondLookCode[]) => checkCodeSources(check, { ...who, byAgent: true }, pieces.map((c) => ({ repository, path: c.path, lineFrom: c.from, lineTo: c.to, commit, quote: c.quote })))
  const out = new Map<P, CheckedPiece>()
  const keep = (piece: P, outcome: CodeOutcome) => {
    if ('code' in outcome) out.set(piece, { path: outcome.code.path, from: outcome.code.lineFrom, to: outcome.code.lineTo, text: outcome.code.text })
  }
  const again: Array<{ piece: P; asked: SecondLookCode }> = []
  for (const [i, outcome] of (await ask(pieces)).entries()) {
    const piece = pieces[i]!
    keep(piece, outcome)
    // an agent counts lines wrong now and then: the quote says which it read
    const near = 'refused' in outcome ? [...(outcome.refused.places ?? [])].sort((a, b) => Math.abs(a.from - piece.from) - Math.abs(b.from - piece.from))[0] : undefined
    if (near) again.push({ piece, asked: { ...piece, from: near.from, to: near.to } })
  }
  if (again.length > 0) for (const [i, outcome] of (await ask(again.map((a) => a.asked))).entries()) keep(again[i]!.piece, outcome)
  return out
}

const mask = (text: string) => cutText(redactSecretsInText(text), RULE_CHARS)

/** Suggestions of an earlier look that still wait: the same words are not offered a second time. */
async function carrySuggestions(env: SecondLookEnv, orgId: string, documentId: string, jobId: string, pairs: StoredPair[]): Promise<void> {
  const waiting = await env.db.withOrg(
    orgId,
    async (tx) => {
      const before = ((await newestResult(tx, documentId, jobId))?.report.pairs ?? []).filter((p) => p.suggestionId !== null && p.second)
      const states = await suggestionsOf(tx, before.map((p) => p.suggestionId!))
      return before.filter((p) => states.get(p.suggestionId!) === 'pending')
    },
    { name: 'specs.second_look.carry' },
  )
  const taken = pairs.filter((p) => p.second && (p.first === null || p.difference !== null))
  const rule = (p: StoredPair): ComparedRule => ({ text: p.second!.text, code: p.second!.code.map((c) => ({ repository: null, ...c })) })
  for (const { first, second, difference } of compareRules(waiting.map(rule), taken.map(rule))) {
    if (first === null || second === null || difference !== null || waiting[first]!.first?.ruleId !== taken[second]!.first?.ruleId) continue
    taken[second]!.suggestionId = waiting[first]!.suggestionId
  }
}

export function secondLookKind(envOf: () => SecondLookEnv): AgentJobKind {
  return {
    kind: SECOND_LOOK_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'workItemIds', 'sources'])
      if (!input.secondLook || !input.documentId) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      const [doc] = await tx.named('specs.second_look.document')<{ id: string; revision: number }>`
        select id, revision::float8 as revision from spec_documents
        where org_id = ${tx.orgId} and id = ${input.documentId} and project_id = ${input.projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null`
      if (!doc) throw invalidTarget('not_feature_document', 'documentId is not a feature document of this project.')
      const { repository, others } = input.secondLook
      return {
        specId: null,
        documentId: doc.id,
        target: null,
        baseVersions: [{ documentId: doc.id, revision: doc.revision }],
        result: { kind: SECOND_LOOK_KIND, repository, others: [...others], counts: {} } satisfies SecondLookReport,
      }
    },

    async buildRequest(tx, job, ctx) {
      const env = envOf()
      const { repository: asked } = reportOf(job.result)
      const { documentId, requestedBy } = job
      if (!env.flagEnabled({ orgId: job.orgId, ...(requestedBy ? { userId: requestedBy } : {}) })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const doc = documentId && (await syncFeatureRules(tx, documentId, new Date(env.now())))
      if (!documentId || !doc || !asked) throw new AgentJobTargetGone('document_deleted')
      const [text] = await tx.named('specs.second_look.text')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
      const code = await codeOfFeature(tx, job.projectId, documentId, ctx.openOnDemand === true)
      const repository = code.repositories.find((r) => r.id === asked.id)
      if (!repository) throw new AgentJobTargetGone('repository_gone', 'no_repository')
      const places = placesIn(code, repository)
      const { language } = await projectWritingStandard(tx, job.projectId)
      return {
        prompt: buildSecondLookPrompt({
          feature: { title: doc.title, ...(await titlesAround(tx, job.projectId, documentId)) },
          ...places,
          language: EARS_LANGUAGES[writingLanguageOf({ kind: 'feature', markdown: text?.markdown ?? '' }, [], language)].englishName,
        }),
        context: { documents: places.documents } satisfies LookContext,
        checkout: { repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${repository.fullName}`, ref: `refs/heads/${repository.defaultBranch || 'main'}` },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const { orgId, projectId, documentId, requestedBy } = job
      const { repository, others = [] } = reportOf(job.result)
      const answer = parseSecondLookReply(result.reply, raw as LookContext)
      if (!answer) return { error: 'no_verdict', detail: 'no_rules_block' }
      if (!requestedBy || !documentId || !repository) return { error: 'target_gone', detail: requestedBy ? 'document_deleted' : 'requester_deleted' }
      if (!env.flagEnabled({ orgId, userId: requestedBy })) return { error: 'feature_disabled', status: 'canceled' }
      const commit = job.baseCommit ?? result.checkout?.commit ?? null
      if (!commit || !COMMIT.test(commit)) return { error: 'turn_failed', detail: 'no_commit' }

      await reportJobWeaknesses(env.weaknesses, job, requestedBy, answer.weaknesses.map((w) => ({ ...w, repository: repository.fullName })))

      const pieces = await checkedPieces(env, { orgId, projectId, userId: requestedBy }, repository.fullName, commit, answer.rules.flatMap((r) => r.code))
      const second = answer.rules.map((r) => ({ rule: r, code: r.code.flatMap((c) => pieces.get(c) ?? []) }))
      const now = await env.db.withOrg(
        orgId,
        async (tx) => ((await syncFeatureRules(tx, documentId, new Date(env.now()))) ? { rules: await rulesOfFeature(tx, documentId), lines: await linesOfRules(tx, documentId) } : null),
        { name: 'specs.second_look.rules' },
      )
      if (!now) return { error: 'target_gone', detail: 'document_deleted' }
      const first = now.rules.slice(0, COMPARED_RULES_MAX).map((r) => ({ rule: r, code: now.lines.filter((l) => l.ruleId === r.id) }))

      const pairs = compareRules(
        first.map(({ rule, code }) => ({ text: rule.text, code: code.map((c) => ({ repository: c.repositoryId ?? c.repository, path: c.path, from: c.from, to: c.to, text: c.text })) })),
        second.map(({ rule, code }) => ({ text: rule.text, code: code.map((c) => ({ repository: repository.id, ...c })) })),
      ).map((p): StoredPair => {
        const a = p.first === null ? null : first[p.first]!
        const b = p.second === null ? null : second[p.second]!
        return {
          first: a && { ruleId: a.rule.id, ref: a.rule.ref, text: mask(a.rule.text), key: wordingKey(a.rule.text) },
          second: b && { section: b.rule.section, text: mask(b.rule.text), code: b.code.map(({ path, from, to }) => ({ path, from, to })), concluded: b.rule.concluded && redactSecretsInText(b.rule.concluded) },
          by: p.by,
          difference: p.difference,
          elsewhere: b === null && a !== null && a.code.length > 0 && a.code.every((c) => c.repositoryId !== repository.id),
          suggestionId: null,
          point: null,
        }
      })
      await carrySuggestions(env, orgId, documentId, job.id, pairs)

      const count = (of: (p: StoredPair) => boolean) => pairs.filter(of).length
      const report = fitPairs({
        kind: SECOND_LOOK_KIND,
        repository,
        others,
        counts: {
          rules: first.length,
          found: second.length,
          different: count((p) => p.difference !== null),
          onlyFirst: count((p) => p.second === null && !p.elsewhere),
          onlySecond: count((p) => p.first === null),
          same: count((p) => p.first !== null && p.second !== null && p.difference === null),
        },
        commit,
        pairs,
        left: answer.left + now.rules.length - first.length,
      })
      await saveReport(jobs, job, () => ({ ...report }))

      // no run changes what people confirmed: a contradiction is for a person to decide
      const confirmed = new Set(first.flatMap(({ rule }) => (rule.state === 'confirmed' ? [rule.id] : [])))
      const look = { jobId: job.id, orgId, projectId, repository, commit, day: new Date(env.now()).toISOString().slice(0, 10) }
      let points = 0
      for (const [n, p] of report.pairs!.entries()) {
        if (p.first && confirmed.has(p.first.ruleId) && contradicts(p) && (await raisePoint(env, look, { userId: requestedBy, source: 'agent' }, n)) !== null) points++
      }
      if (points > 0) await saveReport(jobs, job, (r) => ({ ...r, counts: { ...reportOf(r).counts, points } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}
