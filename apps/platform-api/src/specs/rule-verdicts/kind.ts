/**
 * OLD-3: the agent jobs `check_rules` and `rewrite_rules` (`@nexgile/spec-model/rule-verdicts`, docs/specs/rule-verdicts.md).
 *
 * - Only the work of a recovery run creates them (work.ts); SAG-01's create route does not list the kinds.
 * - A reader gets some rules with the code they rest on and what stands around it, and nothing else: no tool, no memory, and no
 *   word of who wrote the rules or how often they were read. Whoever writes rules again gets the last reader's reason too.
 * - The code is read from the Git host when the prompt is made, with credentials masked, and kept nowhere. A rule whose code
 *   cannot be had, or that the person who started the run may not open, leaves the job and says so.
 * - An answer counts for each rule that has the words it was asked about. A rule that it leaves out is asked about again.
 */
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { buildCheckRulesPrompt, buildRewriteRulesPrompt, parseCheckRulesReply, parseRewriteRulesReply, type RuleReading, type RuleToCheck } from '@nexgile/spec-model/rule-verdicts'
import type { OrgTx } from '@nexgile/db'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { givenModel } from '../recovery/step-models.ts'
import { readRun } from '../recovery/store.ts'
import { codeRepositories } from '../rule-evidence/check.ts'
import { projectWritingStandard } from '../templates.ts'
import { uuidArray } from '../work-items/rules.ts'
import { codeOfRules, neededCode, RuleCodeFiles, type RuleCode } from './code.ts'
import { withReading, withRewriting } from './course.ts'
import type { RuleVerdictsEnv } from './env.ts'
import { setAnswered, verdictJobOf, verdictsByIds, writeVerdicts, type VerdictJobRow, type VerdictRow } from './store.ts'

export const VERDICT_KINDS = { check: 'check_rules', rewrite: 'rewrite_rules' } as const
export type VerdictStep = keyof typeof VERDICT_KINDS

interface VerdictReport extends Record<string, unknown> {
  kind: (typeof VERDICT_KINDS)[VerdictStep]
  runId: string
  counts: { rules: number; answered?: number }
}

/** What `onResult` needs from the time the prompt was made. */
interface Asked {
  runId: string
  /** The rules by their keys in the prompt. */
  rules: Map<string, VerdictRow>
  commits: RuleCode['commits']
  files: RuleCodeFiles | null
}

/** Rules whose code is not there for the agent leave the run's work: nobody can check them, or a person has to look. */
const withoutCode = (row: VerdictRow, why: 'code_gone' | 'no_access' | 'hidden'): VerdictRow => ({ ...row, state: why === 'code_gone' ? 'person' : 'skipped', reason: why, tries: 0 })

/** Whether people confirmed the words that a rule has now. */
async function confirmedOf(tx: OrgTx, rows: readonly VerdictRow[]): Promise<Set<string>> {
  const ids = rows.flatMap((r) => (r.ruleId === null ? [] : [r.ruleId]))
  if (ids.length === 0) return new Set()
  const found = await tx.named('specs.rule_verdicts.confirmed')<{ id: string; key: string }>`
    select id, confirmed_key as key from feature_rules where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and confirmed_key is not null`
  const keys = new Map(found.map((f) => [f.id, f.key]))
  return new Set(rows.flatMap((r) => (r.ruleId !== null && keys.get(r.ruleId) === r.wordingKey ? [r.id] : [])))
}

export function verdictKind(step: VerdictStep, envOf: () => RuleVerdictsEnv): AgentJobKind {
  const kind = VERDICT_KINDS[step]
  /** The rules of a job that still wait for it, with the words they were asked about. */
  const stillAsked = async (tx: OrgTx, mine: VerdictJobRow, asked?: ReadonlyMap<string, VerdictRow>) => {
    const before = asked && new Map([...asked.values()].map((r) => [r.id, r.wordingKey]))
    return (await verdictsByIds(tx, mine.verdictIds)).filter((r) => r.state === step && (!before || before.get(r.id) === r.wordingKey))
  }
  return {
    kind,
    automatable: false,
    modelOf: async (tx, job) => givenModel(tx, job.projectId, (await verdictJobOf(tx, job.id))?.model),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.ruleCheck) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.edit', { projectId: input.projectId })
      const { runId, rules } = input.ruleCheck
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind, runId, counts: { rules } } satisfies VerdictReport }
    },

    async buildRequest(tx, job) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.flagEnabled({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const mine = await verdictJobOf(tx, job.id)
      if (!mine) throw new AgentJobTargetGone('run_deleted')
      const rows = await stillAsked(tx, mine)
      if (rows.length === 0) throw new AgentJobTargetGone('nothing_to_check')
      const repositories = await codeRepositories(tx, projectId)
      const connected = await projectRepositories(tx, projectId)
      const { language } = await projectWritingStandard(tx, projectId)
      const context: Asked = { runId: mine.runId, rules: new Map(), commits: new Map(), files: null }
      return {
        prompt: '',
        context,
        noFiles: true,
        // the host is asked outside of the transaction
        async prepare() {
          const scope = await env.personScope({ orgId, projectId, userId: requestedBy })
          const files = new RuleCodeFiles(env, orgId, repositories, connected, scope?.readable ?? null)
          const code = await codeOfRules(files, rows)
          if (code.missing.size > 0) await env.db.withOrg(orgId, (tx) => leaveOut(env, tx, mine, step, code.missing), { name: 'specs.rule_verdicts.without_code' })
          const there = rows.filter((r) => code.of.has(r.id))
          if (there.length === 0) throw new AgentJobTargetGone('code_gone')
          Object.assign(context, { rules: new Map(there.map((r, i) => [`R${i + 1}`, r])), commits: code.commits, files } satisfies Partial<Asked>)
          const name = EARS_LANGUAGES[language].englishName
          const rules = [...context.rules].map(([key, r]): RuleToCheck => ({ key, text: r.text, under: r.under, code: code.of.get(r.id)! }))
          if (step === 'check') return buildCheckRulesPrompt({ rules, code: code.blocks, language: name })
          const readingOf = (r: VerdictRow) => {
            const { verdict, says, why } = r.versions.at(-1)!
            return { verdict: verdict ?? 'wrong', says, why } as const
          }
          return buildRewriteRulesPrompt({ rules: rules.map((r) => ({ ...r, reading: readingOf(context.rules.get(r.key)!) })), code: code.blocks, language: name })
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const asked = raw as Asked
      const { orgId, requestedBy } = job
      if (!env.flagEnabled({ orgId, ...(requestedBy ? { userId: requestedBy } : {}) })) return { error: 'feature_disabled', status: 'canceled' }
      const keys = [...asked.rules.keys()]
      const readings = step === 'check' ? parseCheckRulesReply(result.reply, keys) : null
      const texts = step === 'rewrite' ? parseRewriteRulesReply(result.reply, keys) : null
      const answered = (readings ?? texts)?.size ?? 0
      if (answered === 0) return { error: 'no_verdict', detail: 'no_rule_verdicts_block' }
      const byRule = <T>(answers: ReadonlyMap<string, T> | null) => new Map([...(answers ?? [])].map(([key, said]) => [asked.rules.get(key)!.id, said]))
      const readingOf = byRule<RuleReading>(readings)
      const textOf = byRule<string>(texts)
      // what a reader asked for is looked up once: a second reader gets it, or a person decides
      const found = new Set<string>()
      for (const row of asked.rules.values()) {
        const needs = readingOf.get(row.id)?.needs
        if (needs && !row.askedMore && asked.files && (await neededCode(asked.files, row, needs)).length > 0) found.add(row.id)
      }
      const kept = await env.db.withOrg(
        orgId,
        async (tx) => {
          await readRun(tx, asked.runId, { lock: true })
          const mine = await verdictJobOf(tx, job.id)
          if (!mine) return false
          const at = new Date(env.now())
          const rows = await stillAsked(tx, mine, asked.rules)
          const confirmed = await confirmedOf(tx, rows)
          // a rule that the answer leaves out is the work's to count (work.ts): a job can end without any answer too
          const next = rows.flatMap((r) => {
            const reading = readingOf.get(r.id)
            if (reading) return [withReading(r, reading, { at, commit: asked.commits.get(r.id) ?? null, isConfirmed: confirmed.has(r.id), found: found.has(r.id) })]
            const text = textOf.get(r.id)
            // somebody confirmed the words meanwhile: nobody writes them again
            return text === undefined ? [] : [confirmed.has(r.id) ? withReading(r, lastReading(r), { at: r.checkedAt ?? at, commit: r.commitSha, isConfirmed: true, found: false }) : withRewriting(r, text)]
          })
          await writeVerdicts(tx, next, at)
          await setAnswered(tx, mine.id, answered)
          return true
        },
        { name: 'specs.rule_verdicts.keep_answer' },
      )
      if (!kept) return { error: 'canceled', status: 'canceled' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r as VerdictReport).counts, answered } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

/** What the last reader said of the words that a rule has now. */
function lastReading(row: VerdictRow): RuleReading | null {
  const { verdict, says, why, needs } = row.versions.at(-1)!
  return verdict === null ? null : { verdict, says, why, needs }
}

async function leaveOut(env: RuleVerdictsEnv, tx: OrgTx, job: VerdictJobRow, step: VerdictStep, missing: RuleCode['missing']): Promise<void> {
  if (!(await readRun(tx, job.runId, { lock: true }))) return
  const rows = (await verdictsByIds(tx, [...missing.keys()])).filter((r) => r.state === step)
  await writeVerdicts(tx, rows.map((r) => withoutCode(r, missing.get(r.id)!)), new Date(env.now()))
}
