/** A sentence that a model has judged to be against a rule in words, for whoever decides about it (GRD-4). */
import { isQuestionId, nameOfQuestion } from '@nexgile/agent-spec/content'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import type { Severity } from '../words.ts'
import { SetMarks } from './parts.tsx'

export interface AgainstRuleProps {
  name: string
  /** The ready rule. Null: one that the area has written itself. */
  question: string | null
  severity: Severity
  sets: readonly string[]
  /** Null: whoever looks does not see the values. */
  sentence: string | null
  /** The words in it that weigh. */
  words: string | null
  reason: string | null
}

export function AgainstRule({ name, question, severity, sets, sentence, words, reason }: AgainstRuleProps) {
  const { t, language } = useTexts()
  return (
    <section data-rule={question ?? name} className="mt-2 rounded-lg border border-subtle p-3 first:mt-0">
      <p className="flex flex-wrap items-center gap-2">
        <SeverityMark severity={severity} />
        <span className="font-medium break-words">{t('judged.against', { rule: question !== null && isQuestionId(question) ? nameOfQuestion(question, language) : visible(name) })}</span>
        <SetMarks sets={sets} />
      </p>
      {sentence !== null && (
        <blockquote className="mt-2 border-l-2 border-subtle pl-3 break-words">
          <Quoted sentence={sentence} words={words} />
        </blockquote>
      )}
      {reason !== null && <p className="mt-2 text-label break-words text-secondary">{t('judged.against.why', { reason: visible(reason) })}</p>}
    </section>
  )
}

/** The sentence with the words that weigh in it. They stand in it as they are, else nothing of it is thick. */
function Quoted({ sentence, words }: { sentence: string; words: string | null }) {
  const at = words === null || words === '' ? -1 : sentence.indexOf(words)
  if (at < 0) return <bdi>{visible(sentence)}</bdi>
  return (
    <bdi>
      {visible(sentence.slice(0, at))}
      <strong>{visible(words!)}</strong>
      {visible(sentence.slice(at + words!.length))}
    </bdi>
  )
}
