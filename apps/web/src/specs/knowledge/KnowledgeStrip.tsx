/** KNW-1: what stands above whatever is open in the middle: how far an upload is, what became of it, and what went wrong. */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { LoadingStatus } from '../../shell/LoadingState'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { orgKnowledgePath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { AddedWithoutText, isWithoutText, LeftOutFiles, SameFiles, UnsentFiles } from './AddedFiles'
import { stillWorking } from './model'
import { REMOVED_ANCHOR } from './removal-model'
import { AddingStrip } from './adding/AddingStrip'
import { Elsewhere } from './adding/AddingList'
import { SHORT_LIST } from './adding/line'
import type { KnowledgeUpload } from './useKnowledgeUpload'

/** So many of the added files are named; the others stand in the tree. */
const NAMED = 5

/** What was just done, with the way back or on. */
export interface StripNews {
  words: string
  action?: { label: string; run(): void }
}

export interface KnowledgeStripProps {
  orgSlug: string
  /** The line of the place, and what a few files of it are told as. */
  uploads: Pick<KnowledgeUpload, 'line' | 'now' | 'elsewhere' | 'forgetLost' | 'progress' | 'leftOut' | 'unsent' | 'unplaced'>
  /** The page with the list of all of them. */
  listHref: string
  /** That page is open: it says everything of them itself. */
  isListOpen: boolean
  problem: SpecsProblem | null
  /** The files that were added, as they are now. */
  added: readonly KnowledgeFile[]
  /** The ids of those that are a new version of a file that was there. */
  updated: ReadonlySet<string>
  /** The file that was just deleted for legal reasons. */
  erased: string | null
  hrefOf(file: Pick<KnowledgeFile, 'id'>): string
  onShow(file: KnowledgeFile): void
  /** The person has seen what became of the upload. */
  onSeen(): void
  /** What is being done that takes a moment. */
  working: string | null
  news: StripNews | null
  onNewsSeen(): void
}

export function KnowledgeStrip({ orgSlug, uploads, listHref, isListOpen, problem, added, updated, erased, hrefOf, onShow, onSeen, working, news, onNewsSeen }: KnowledgeStripProps) {
  const { t } = useTranslation()
  const erasedNote = useRef<HTMLParagraphElement>(null)
  const { line, now, elsewhere, forgetLost, progress, leftOut, unsent, unplaced } = uploads
  const isShort = !isListOpen && now.entries.length <= SHORT_LIST && now.later === 0
  // what had the focus is gone: the message with the way to the list has it
  useEffect(() => {
    if (erased !== null) erasedNote.current?.focus()
  }, [erased])
  const reading = added.filter((file) => stillWorking([file])).length
  const without = added.filter(isWithoutText)
  const fine = added.filter((file) => !isWithoutText(file))
  // the message about added files has the button that closes all of it
  const isAlone = added.length === 0 && line.isOver()
  const isNew = added.filter((file) => !updated.has(file.id)).length
  return (
    <div className="mb-4 flex min-w-0 flex-col gap-3 font-sans text-foreground empty:hidden" data-knowledge-strip="">
      {!isListOpen && <Elsewhere elsewhere={elsewhere} onForgetLost={forgetLost} />}
      {!isListOpen && !isShort && <AddingStrip now={now} href={listHref} onClose={line.isOver() ? onSeen : null} />}
      {isShort && progress && (
        <div className="flex w-full flex-col gap-1" data-knowledge-progress="">
          <span className="text-label-sm">{t(progress.phase === 'hashing' ? 'specs.knowledge.add.hashing' : 'specs.knowledge.add.sending', { percent: progress.percent })}</span>
          <progress className="h-2 w-full" max={100} value={progress.percent} aria-label={t('specs.knowledge.add.progress')} />
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
      <UnsentFiles unsent={unplaced} />
      {isShort && <LeftOutFiles {...leftOut} {...(isAlone ? { onSeen } : {})} />}
      {isShort && <UnsentFiles unsent={unsent} />}
      {isShort && <SameFiles files={now.entries.filter((e) => e.state === 'same')} hrefOf={hrefOf} onAnyway={() => line.addAnyway()} {...(isAlone ? { onSeen } : {})} />}
      {isShort && added.length > 0 && !progress && (
        <section aria-label={t('specs.knowledge.strip.label')} className="flex min-w-0 items-start gap-2 rounded-md border border-border bg-foreground/[0.03] py-1.5 ps-3 pe-1.5 text-label-sm" data-knowledge-added={added.length}>
          <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
            <p>
              <span className="font-medium">
                {isNew > 0 && t('specs.knowledge.strip.added', { count: isNew })}
                {isNew > 0 && isNew < added.length && ' '}
                {isNew < added.length && <span data-knowledge-added-updated={added.length - isNew}>{t('specs.knowledge.strip.updated', { count: added.length - isNew })}</span>}
              </span>
              {reading > 0 && <span data-knowledge-added-reading={reading}> {t('specs.knowledge.strip.reading', { count: reading })}</span>}
            </p>
            <ul className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 empty:hidden">
              {fine.slice(0, NAMED).map((file) => (
                <li key={file.id} className="min-w-0 wrap-anywhere"><ShellLink href={hrefOf(file)} className="underline underline-offset-2" data-knowledge-added-file="">{file.name}</ShellLink></li>
              ))}
              {fine.length > NAMED && <li>{t('specs.knowledge.strip.more', { count: fine.length - NAMED })}</li>}
            </ul>
            <AddedWithoutText files={without} isInBox onShow={onShow} />
          </div>
          <button type="button" className="frame-button shrink-0" aria-label={t('specs.knowledge.strip.close')} title={t('specs.knowledge.strip.close')} onClick={onSeen} data-knowledge-added-close=""><X aria-hidden="true" /></button>
        </section>
      )}
      {working !== null && <LoadingStatus data-knowledge-working="" data-answer-waits={undefined}>{working}</LoadingStatus>}
      {news && (
        <div className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-foreground/[0.03] py-1.5 ps-3 pe-1.5 text-label-sm" data-knowledge-news="">
          <p className="min-w-0 flex-1 wrap-anywhere">{news.words}</p>
          {news.action && <button type="button" className="min-h-6 shrink-0 rounded font-medium underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={news.action.run} data-knowledge-news-action="">{news.action.label}</button>}
          <button type="button" className="frame-button shrink-0" aria-label={t('specs.knowledge.strip.close')} title={t('specs.knowledge.strip.close')} onClick={onNewsSeen} data-knowledge-news-close=""><X aria-hidden="true" /></button>
        </div>
      )}
      {erased !== null && (
        <p ref={erasedNote} tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-knowledge-erased="">
          <span className="min-w-0 break-words">{t('specs.knowledge.removal.legal.done', { name: erased })}</span>
          <ShellLink href={`${orgKnowledgePath(orgSlug)}#${REMOVED_ANCHOR}`} className="font-medium underline underline-offset-2" data-knowledge-erased-show="">{t('specs.knowledge.removal.legal.seePlaces')}</ShellLink>
        </p>
      )}
    </div>
  )
}
