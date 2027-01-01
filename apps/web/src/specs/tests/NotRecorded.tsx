/**
 * What somebody wrote about a result that the run could not take any more: it ended, or the case went to another tester,
 * between the form and Save. Nobody else sees these words, so they stay in sight, to copy or to log as a bug, until the
 * person puts them away.
 */
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { TestResult } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { CopyButton } from '../feedback/connect/parts'
import { RESULT_KEYS } from './runs-model'

export interface NotRecordedProps {
  result: TestResult
  comment: string
  /** The bug that was to be filed with the result (**Report & file bug**): its title and its description, when they are not the comment. */
  bug: { title: string; description: string } | null
  hasEnded: boolean
  /** Absent for somebody who may not file bugs. */
  onLogBug?(): void
  onPutAway(): void
}

/** The written words as one text, in the order of the form. */
export function wordsOf({ comment, bug }: Pick<NotRecordedProps, 'comment' | 'bug'>): string {
  const parts = [comment, bug?.title ?? '', bug && bug.description.trim() !== comment.trim() ? bug.description : '']
  return parts.map((part) => part.trim()).filter(Boolean).join('\n\n')
}

export function NotRecorded({ result, comment, bug, hasEnded, onLogBug, onPutAway }: NotRecordedProps) {
  const { t } = useTranslation()
  const written = useRef<HTMLPreElement>(null)
  const words = wordsOf({ comment, bug })
  return (
    <section className="flex flex-col gap-3 rounded-md border border-border p-3" aria-label={t('specs.tests.execution.notRecorded.title')} data-execution-not-recorded={result}>
      <Notice>
        {t(hasEnded ? 'specs.tests.execution.notRecorded.ended' : 'specs.tests.execution.notRecorded.notYours')}
        {words && <> {t('specs.tests.execution.notRecorded.still')}</>}
      </Notice>
      <p className="text-label-sm"><span className="font-medium">{t('specs.tests.execution.result')}:</span> {t(RESULT_KEYS[result])}</p>
      {words && (
        <pre
          ref={written}
          tabIndex={0}
          role="region"
          aria-label={t('specs.tests.execution.notRecorded.words')}
          dir="auto"
          className="max-h-60 min-w-0 overflow-y-auto rounded-md bg-sunken px-3 py-2 font-sans text-label-sm whitespace-pre-wrap outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent"
          data-execution-kept-words=""
        >{words}</pre>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {words && <CopyButton words={words} label={t('common.copy')} copiedLabel={t('specs.tests.execution.notRecorded.copied')} codeOf={() => written.current} />}
        {onLogBug && result !== 'pass' && <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onLogBug} data-execution-kept-bug="">{t('specs.tests.bugs.logBug')}</SecondaryButton>}
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onPutAway} data-execution-put-away="">{t('specs.tests.execution.notRecorded.putAway')}</SecondaryButton>
      </div>
    </section>
  )
}
