/**
 * OLD-6: the agent jobs of a change of words (`@nexgile/spec-model/word-changes-prompt`, docs/specs/terms.md, "Change a word everywhere"):
 *
 * - `check_sentences`: a quick model reads sentences in which a word was exchanged, and puts their grammar in order.
 * - `reword_rules`: an agent writes rules again with other words, or as a person says that rules are to be written.
 * - `check_new_words`: another agent reads the new words beside the code that the rules rest on, as OLD-3 does (`rule-verdicts`).
 *
 * Only the work of a change creates them (work.ts); SAG-01's create route does not list the kinds. An agent gets its prompt and nothing
 * else (`noFiles`): what a rule asks for is not done. What it answers is kept beside the old words, and no document changes: a person
 * looks at it and puts it in. An answer counts only for a text that still waits for it.
 */
import type { OrgTx } from '@nexgile/db'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { buildCheckRulesPrompt, parseCheckRulesReply } from '@nexgile/spec-model/rule-verdicts'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { buildReadSentencesPrompt, buildRewordRulesPrompt, parseWordChangesReply } from '@nexgile/spec-model/word-changes-prompt'
import { quickModelOf } from '../agent-chat/models.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { codeRepositories } from '../rule-evidence/check.ts'
import { codeOfRules, RuleCodeFiles, type RuleCode } from '../rule-verdicts/code.ts'
import { decidingLines, rulesWithCode } from '../rule-verdicts/evidence.ts'
import type { VerdictRow } from '../rule-verdicts/store.ts'
import { projectWritingStandard } from '../templates.ts'
import { toPerson, withCheck, withReading, withRewriting } from './course.ts'
import type { WordChangesEnv } from './env.ts'
import { tokensOf } from './estimate.ts'
import { jobOf, readChange, setAnswered, setAsked, textsByIds, writeTexts, type JobRow, type TextRow, type WordStep } from './store.ts'

export const WORD_CHANGE_KINDS = { read: 'check_sentences', write: 'reword_rules', check: 'check_new_words' } as const satisfies Record<WordStep, string>

interface WordsReport extends Record<string, unknown> {
  kind: (typeof WORD_CHANGE_KINDS)[WordStep]
  changeId: string
  counts: { texts: number; answered?: number }
}

/** What `onResult` needs from the time the prompt was made. */
interface Asked {
  changeId: string
  /** The texts by their keys in the prompt, with the words they had then. */
  texts: Map<string, TextRow>
}

/** The words that an agent is shown: before a rule is written again its old ones, then its new ones. */
const wordsShown = (step: WordStep, t: TextRow) => ruleWords(step === 'write' ? t.before : t.after!)

export function wordChangeKind(step: WordStep, envOf: () => WordChangesEnv): AgentJobKind {
  const kind = WORD_CHANGE_KINDS[step]
  const stillAsked = async (tx: OrgTx, mine: JobRow) => (await textsByIds(tx, mine.changeId, mine.textIds)).filter((t) => t.state === 'waiting' && t.step === step)
  return {
    kind,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.wordChange) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.edit', { projectId: input.projectId })
      const { changeId, texts } = input.wordChange
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind, changeId, counts: { texts } } satisfies WordsReport }
    },

    async buildRequest(tx, job, { modelWords }) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.flagEnabled({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const mine = await jobOf(tx, job.id)
      const change = mine && (await readChange(tx, mine.changeId))
      if (!change) throw new AgentJobTargetGone('change_deleted')
      const rows = await stillAsked(tx, mine)
      if (rows.length === 0) throw new AgentJobTargetGone('nothing_to_ask')
      const { language } = await projectWritingStandard(tx, projectId)
      const name = EARS_LANGUAGES[language].englishName
      const context: Asked = { changeId: change.id, texts: new Map() }
      const show = (texts: readonly TextRow[]) => {
        context.texts = new Map(texts.map((t, i) => [`R${i + 1}`, t]))
        return [...context.texts].map(([key, t]) => ({ key, text: wordsShown(step, t) }))
      }
      const size = (texts: readonly TextRow[]) => ({ n: texts.length, chars: texts.reduce((n, t) => n + t.before.length, 0) })
      if (step !== 'check') {
        const rules = show(rows)
        const prompt = step === 'read' ? buildReadSentencesPrompt({ pairs: change.words, rules }) : buildRewordRulesPrompt({ pairs: change.words, writing: change.writing, rules, language: name })
        await setAsked(tx, mine.id, tokensOf(step, size(rows), prompt.length))
        // a sentence is little work, and there are many
        const model = step === 'read' ? await quickModelOf(tx, projectId, modelWords) : null
        return { prompt, context, noFiles: true, ...(model ? { model } : {}) }
      }
      const known = new Map((await rulesWithCode(tx, projectId, [...new Set(rows.flatMap((t) => t.documentId ?? []))])).map((r) => [r.id, r]))
      const repositories = await codeRepositories(tx, projectId)
      const connected = await projectRepositories(tx, projectId)
      return {
        prompt: '',
        context,
        noFiles: true,
        // the host is asked outside of the transaction
        async prepare() {
          const scope = await env.personScope({ orgId, projectId, userId: requestedBy })
          const files = new RuleCodeFiles(env, orgId, repositories, connected, scope?.readable ?? null)
          const placed = rows.map((t): Pick<VerdictRow, 'id' | 'code' | 'needs' | 'askedMore'> => {
            const rule = t.ruleId === null ? undefined : known.get(t.ruleId)
            // the lines were named for the words that the rule has now: with others it is not the rule that was written again
            const lines = rule && rule.textKey === t.beforeKey ? decidingLines(rule.evidence) : []
            return { id: t.id, code: lines.map(({ text: _, isTest: __, ...place }) => place), needs: null, askedMore: false }
          })
          const code: RuleCode = await codeOfRules(files, placed)
          const without = rows.filter((t) => !code.of.has(t.id))
          const there = rows.filter((t) => code.of.has(t.id))
          if (without.length > 0) await env.db.withOrg(orgId, (tx) => leaveToPerson(env, tx, mine, without.map((t) => t.id)), { name: 'specs.word_changes.without_code' })
          if (there.length === 0) throw new AgentJobTargetGone('code_gone')
          const prompt = buildCheckRulesPrompt({ rules: show(there).map((r) => ({ ...r, under: underOf(context.texts.get(r.key)!), code: code.of.get(context.texts.get(r.key)!.id)! })), code: code.blocks, language: name })
          await env.db.withOrg(orgId, (tx) => setAsked(tx, mine.id, tokensOf(step, size(there), prompt.length)), { name: 'specs.word_changes.asked' })
          return prompt
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const asked = raw as Asked
      const { orgId, requestedBy } = job
      if (!env.flagEnabled({ orgId, ...(requestedBy ? { userId: requestedBy } : {}) })) return { error: 'feature_disabled', status: 'canceled' }
      const keys = [...asked.texts.keys()]
      const readings = step === 'check' ? parseCheckRulesReply(result.reply, keys) : null
      const texts = step === 'check' ? null : parseWordChangesReply(result.reply, keys)
      const answered = (readings ?? texts)?.size ?? 0
      if (answered === 0) return { error: 'no_verdict', detail: 'no_word_changes_block' }
      const kept = await env.db.withOrg(
        orgId,
        async (tx) => {
          const change = await readChange(tx, asked.changeId, { lock: true })
          const mine = change && (await jobOf(tx, job.id))
          if (!mine) return false
          const waiting = new Map((await stillAsked(tx, mine)).map((t) => [t.id, t]))
          const next = [...asked.texts].flatMap(([key, then]) => {
            const t = waiting.get(then.id)
            // a text that the answer leaves out is the work's to count (work.ts): a job can end without any answer too
            if (!t || t.afterKey !== then.afterKey || !(readings ?? texts)!.has(key)) return []
            if (step === 'check') return [withCheck(t, readings!.get(key))]
            const right = texts!.get(key)
            return [step === 'read' ? withReading(t, right, change.words) : withRewriting(t, right)]
          })
          // one that no answer could be used for is asked about again: the work counts how often (work.ts)
          await writeTexts(tx, next.filter((t) => t.state !== 'waiting' || t.step !== step), new Date(env.now()))
          await setAnswered(tx, mine.id, answered)
          return true
        },
        { name: 'specs.word_changes.keep_answer' },
      )
      if (!kept) return { error: 'canceled', status: 'canceled' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r as WordsReport).counts, answered } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

const underOf = (t: TextRow): string => (t.heading === null ? t.title : `${t.title} › ${t.heading}`)

async function leaveToPerson(env: WordChangesEnv, tx: OrgTx, job: JobRow, ids: readonly string[]): Promise<void> {
  if (!(await readChange(tx, job.changeId, { lock: true }))) return
  const rows = (await textsByIds(tx, job.changeId, ids)).filter((t) => t.state === 'waiting' && t.step === 'check')
  await writeTexts(tx, rows.map((t) => toPerson(t, 'no_code')), new Date(env.now()))
}
