/**
 * The check "Against standards" (GRD-4, docs/agents/checks-by-a-model.md): the model of the area reads a text and says which sentence is against a rule in words,
 * a ready one of a law or one that somebody has written. It stands behind our own checks, so what they hide is hidden from this model too, and beside the
 * servers of the company: it waits for none of them, and none of them for it.
 */
import { createHash } from 'node:crypto'
import { type Follow, type JudgedRules, notJudgedWords, type QuestionId, severityOfQuestion } from '@nexgile/agent-spec/content-rules'
import { CONTENT_PLACES, type ContentPlace } from '../../contracts/index.ts'
import { tableOf } from '../follows.ts'
import type { OutsideCheck, OutsideCheckAnswer } from '../outside-checks.ts'
import type { ContentPolicy } from '../policy.ts'
import { type AskToJudge, isForGood, judge, type Judgement, type JudgeParts, LONGEST_MS } from './judge.ts'
import { JUDGED_CHECK } from './name.ts'
import type { FoundSentence } from './question.ts'
import { ownKey, ruleOfOwn, ruleOfQuestion, type RuleToJudge } from './rules.ts'

const digest = (of: unknown): string => createHash('sha256').update(JSON.stringify(of)).digest('hex')

/** What is asked in this place. */
export function rulesAt({ questions, own }: JudgedRules, place: ContentPlace): RuleToJudge[] {
  return [...questions.filter(({ places }) => places.includes(place)).map(ruleOfQuestion), ...own.filter(({ places }) => places.includes(place)).map(ruleOfOwn)]
}

/** What follows when a rule is broken, by its severity. */
function followsOf(policy: ContentPolicy, place: ContentPlace): Follow[] {
  const table = tableOf(policy)
  const { questions, own } = policy.judged!
  return [...questions.filter(({ places }) => places.includes(place)).map(({ id }) => table[severityOfQuestion(id, policy.severity?.of)]), ...own.filter(({ places }) => places.includes(place)).map(({ severity }) => table[severity])]
}

/** What a found sentence is for the rules of the area. */
export function findingOf(policy: ContentPolicy, texts: readonly string[], { rule, text, start, end, words, why }: FoundSentence): NonNullable<OutsideCheckAnswer['rules']>[number] {
  const own = policy.judged!.own.find(({ name }) => ownKey(name) === rule.key)
  const question = own ? null : policy.judged!.questions.find(({ id }) => id === rule.key)!
  const severity = own ? own.severity : severityOfQuestion(rule.key as QuestionId, policy.severity?.of)
  const { asks } = policy.severity ?? { asks: null }
  return {
    name: rule.name, follow: tableOf(policy)[severity], reason: why === '' ? null : why, text,
    judged: { question: question?.id ?? null, rule: rule.rule, sets: [...(question?.sets ?? [])], severity, sentence: texts[text]!.slice(start, end), words: words && texts[text]!.slice(words.start, words.end), ...(asks && { asks }) },
  }
}

/** The same text is asked about again after a restart, after a yes of a person and when an agent tries once more. So the answer stays for a while, in the memory of this program alone. */
const KEPT = { most: 300, ms: 10 * 60_000 } as const
/** And what a single text of a talk was judged to be: each turn of an agent sends all of the talk to its model again. */
const KEPT_TEXTS = 3_000

/** What was judged a moment ago, the oldest forgotten first. */
class Kept<Value> {
  private readonly of = new Map<string, { until: number; value: Value }>()
  constructor(private readonly most: number) {}

  get(key: string): Value | null {
    const known = this.of.get(key)
    return known && known.until > Date.now() ? known.value : null
  }

  set(key: string, value: Value): void {
    this.of.delete(key)
    this.of.set(key, { until: Date.now() + KEPT.ms, value })
    if (this.of.size > this.most) this.of.delete(this.of.keys().next().value!)
  }
}

export interface JudgedCheckOptions extends JudgeParts {
  /** The labels that the models of the agents of this area need, as for topics. */
  labelsOf?(areaId: string): Promise<readonly string[]>
  /** Whether the area has the part for it. */
  isOn?(areaId: string): boolean
  /** False: each text is judged anew, for a page on which somebody tries it. */
  remembers?: boolean
  /** What each judgement was, for the log and for a page that shows it: no word of the text. */
  onJudged?(what: { areaId: string; place: ContentPlace } & Omit<Judgement, 'found'> & { found: number }): void
}

export function judgedCheck({ labelsOf, onJudged, isOn = () => true, remembers = true, ...parts }: JudgedCheckOptions): OutsideCheck {
  const kept = new Kept<Judgement>(KEPT.most)
  const ofTexts = new Kept<Array<Omit<FoundSentence, 'text'>>>(KEPT_TEXTS)

  /** What goes to the model of an agent is the whole talk, in every turn: of it, only the texts that were not judged a moment ago are asked about. */
  async function judgeTalk(asked: AskToJudge, base: string): Promise<Judgement> {
    const keys = asked.texts.map((text) => digest([base, text]))
    const known = keys.map((key) => ofTexts.get(key))
    const judgement = await judge({ ...asked, texts: asked.texts.map((text, index) => (known[index] ? '' : text)) }, parts)
    if (judgement.notJudged === null) for (const [index, key] of keys.entries()) if (!known[index]) ofTexts.set(key, judgement.found.filter(({ text }) => text === index).map(({ text: _, ...one }) => one))
    return { ...judgement, found: known.flatMap((found, text) => (found ?? judgement.found.filter((one) => one.text === text)).map((one) => ({ ...one, text }))) }
  }

  return {
    name: JUDGED_CHECK,
    places: new Set(CONTENT_PLACES),
    timeoutMs: LONGEST_MS,
    isOwn: true,
    isBeside: true,
    isFor: (areaId, place, { judged }) => judged !== null && isOn(areaId) && rulesAt(judged, place).length > 0,
    onlyMarks: (_areaId, place, policy) => policy.judged!.away === 'go_on' && followsOf(policy, place).every((follow) => follow === 'note' || follow === 'warn'),
    whenAway: (_areaId, { judged }) => judged!.away,
    async check({ areaId, place, policy, texts: all, ofPackage, modelLabels, of, signal }): Promise<OutsideCheckAnswer> {
      const { model, most } = policy.judged!
      // "never promise a return" in the instructions of an agent breaks no rule
      const texts = ofPackage.size === 0 ? all : all.map((text, index) => (ofPackage.has(index) ? '' : text))
      const rules = rulesAt(policy.judged!, place)
      const labels = [...new Set([...modelLabels, ...((await labelsOf?.(areaId)) ?? [])])]
      const base = digest([areaId, place, model, most, rules, labels])
      const key = digest([base, texts])
      const known = remembers ? kept.get(key) : null
      let judgement = known && { ...known, calls: 0, costUsd: '0', tookMs: 0 }
      if (!judgement) {
        const asked = { areaId, place, rules, texts, labels, model, most, of, signal }
        judgement = await (remembers && place === 'to_model' ? judgeTalk(asked, base) : judge(asked, parts))
        // a model that is away or slow may be there again, and in a case of another class the model may read the same text
        if (judgement.notJudged === null || (isForGood(judgement.notJudged) && judgement.notJudged !== 'not_allowed')) kept.set(key, judgement)
        const { found, ...note } = judgement
        onJudged?.({ areaId, place, ...note, found: found.length })
      }
      const { found, notJudged, calls, costUsd, tookMs } = judgement
      return {
        judging: { asked: rules.length, calls, costUsd, tookMs, without: notJudged },
        ...(found.length > 0 && { rules: found.map((one) => findingOf(policy, texts, one)) }),
        ...(notJudged !== null && { isPartial: true, notDone: { reason: notJudgedWords(notJudged, policy.judged!.most), isForGood: isForGood(notJudged) } }),
      }
    },
  }
}
