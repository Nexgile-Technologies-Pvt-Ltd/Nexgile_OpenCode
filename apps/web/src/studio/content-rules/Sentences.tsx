/**
 * Whether every sentence of the text has a source (SAF-5, docs/agents/sources-of-answers.md#try-it): what the agent has read, and below it each sentence with
 * the place that says it.
 */
import { useId, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { titleLine } from '@nexgile/agent-spec/claims'
import { STUDIO_RULE_TRY_LIMITS as L } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { PickFile } from '../as-file/PickFile'
import { Sentences, SentencesCount } from '../sentences/Sentences'
import { endOfTried, piecesOfTried, triedLines } from '../sentences/words'
import { Card, Refused } from './parts'
import { TEXT_FIELD, tryProblem } from './try-words'
import type { TakenFile, useFile } from './use-file'
import type { Answered } from './use-try'

/** Below what stands there already. Each page has a line with its name, so that a sentence can say on which one its source is. */
export function withFile(t: TFunction, read: string, { name, text, starts }: TakenFile): string {
  const file = name.replace(/(?<=\S)\.[^.\s]{1,8}$/u, '')
  const parts = starts.length === 0
    ? [{ title: file, words: text }]
    : starts.map((from, at) => ({ title: t('studio.contentRules.try.read.page', { name: file, number: at + 1 }), words: text.slice(from, starts[at + 1]) }))
  return [read.trimEnd(), ...parts.flatMap(({ title, words }) => (words.trim() === '' ? [] : [`${titleLine(title)}\n${words.trim()}`]))].filter((part) => part !== '').join('\n\n')
}

export const readProblem = (t: TFunction, read: string): string | null => (read.length > L.readChars ? t('studio.contentRules.try.read.long', { max: formatNumber(L.readChars) }) : null)

export function ReadCard({ field, form, read, problem, file, full, onChange, onCheck }: {
  field: RefObject<HTMLTextAreaElement>
  form: string
  read: string
  problem: string | null
  file: ReturnType<typeof useFile>
  /** The file that found no room. */
  full: string | null
  onChange(read: string): void
  onCheck(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <Card title={t('studio.contentRules.try.read.title')} name="read">
      <p id={`${id}-about`} className="text-label-sm text-secondary wrap-anywhere">{t('studio.contentRules.try.read.about', { line: titleLine(t('studio.contentRules.try.read.name')) })}</p>
      <textarea
        ref={field} form={form} rows={4} dir="auto" value={read} aria-label={t('studio.contentRules.try.read.title')} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-problem` : `${id}-about`}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return
          event.preventDefault()
          onCheck()
        }}
        className={`${TEXT_FIELD} min-h-24`} data-rules-try-read=""
      />
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-read-problem="">{problem}</p>}
      <PickFile hint={t('studio.contentRules.try.read.hint', { max: formatBytes(L.fileBytes) })} disabled={file.reading !== null} onFiles={([one]) => { if (one) void file.take(one) }}>{t('studio.contentRules.try.read.choose')}</PickFile>
      <p role="status" className="text-label-sm text-secondary wrap-anywhere empty:sr-only">{file.reading !== null ? t('studio.contentRules.try.file.reading', { name: file.reading }) : full !== null && t('studio.contentRules.try.read.full', { name: full, max: formatNumber(L.readChars) })}</p>
      <Refused error={file.error} problemOf={tryProblem} />
    </Card>
  )
}

/** `isOld`: the text or a choice is another one by now. `children`: where a Runtime is asked. */
export function SentencesCard({ of, isOld, children }: { of: Answered | null; isOld: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  const title = t('studio.sentences.title')
  const sentences = of?.answer.tried.sentences
  const isEmpty = !of || of.asked.read.trim() === ''
  const end = sentences ? endOfTried(sentences) : null
  return (
    <Card title={title} name="sentences" aside={sentences && end !== 'nothing' && <SentencesCount held={sentences.held} claims={sentences.claims} isGood={end === 'enough'} />}>
      {isEmpty && <p className="text-label-sm text-secondary" data-rules-no-sentences={of ? 'not-given' : 'not-tried'}>{t(of ? 'studio.contentRules.try.sentences.missing' : 'studio.contentRules.try.sentences.nothing')}</p>}
      {!isEmpty && isOld && <p className="text-label-sm text-secondary" data-rules-sentences-old="">{t('studio.contentRules.try.old')}</p>}
      {!isEmpty && !sentences && <p className="text-label-sm" data-rules-no-sentences="too-old">{t('studio.contentRules.try.sentences.tooOld')}</p>}
      {of && sentences && (
        <>
          {end !== 'nothing' && <Sentences key={`${of.in?.area} ${of.asked.text} ${of.asked.read}`} label={title} pieces={piecesOfTried(t, sentences)} isHere={sentences.without === 'not_here'} />}
          {triedLines(t, sentences).map((line) => <p key={line} className="text-label-sm text-secondary" data-sentences-end={end}>{line}</p>)}
        </>
      )}
      {children}
    </Card>
  )
}
