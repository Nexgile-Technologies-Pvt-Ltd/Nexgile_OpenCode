/** What became of the files that somebody just added: those that were not taken, and those that cannot be searched, each with the way to its reason. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCw, X } from 'lucide-react'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { StatusBadge } from './FileRow'
import type { Unsent } from './useKnowledgeUpload'

/** Whether a file is stored or read to its end and still cannot be searched. */
export const isWithoutText = (file: Pick<KnowledgeFile, 'status'>) => file.status === 'refused' || file.status === 'failed' || file.status === 'held'

/** So many names stand there; the rest are counted. */
const NAMED = 5

/** The files that the server or the network was away for: by name, until they are sent again or the person closes it. */
export function UnsentFiles({ unsent }: { unsent: Unsent | null }) {
  const { t } = useTranslation()
  if (!unsent) return null
  const { names, problem } = unsent
  return (
    <div role="alert" className="flex min-w-0 items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 py-2 ps-3 pe-1.5 text-label-sm" data-knowledge-unsent={names.length}>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <p className="font-medium">{t('specs.knowledge.unsent.title', { count: names.length })}</p>
        <ul className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
          {names.slice(0, NAMED).map((name, index) => <li key={index} className="min-w-0 wrap-anywhere">{name}</li>)}
          {names.length > NAMED && <li>{t('specs.knowledge.strip.more', { count: names.length - NAMED })}</li>}
        </ul>
        <p>{t(problem.key, problem.values)}</p>
        <button type="button" className="inline-flex min-h-6 items-center gap-1.5 rounded font-medium underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={unsent.again} data-knowledge-unsent-again=""><RotateCw aria-hidden="true" className="size-3.5" />{t('specs.knowledge.unsent.again')}</button>
      </div>
      <button type="button" className="frame-button shrink-0" aria-label={t('specs.knowledge.strip.close')} title={t('specs.knowledge.strip.close')} onClick={unsent.drop} data-knowledge-unsent-close=""><X aria-hidden="true" /></button>
    </div>
  )
}

/** The files of a pick that were not sent, each with its reason; the others of the pick are uploaded. */
export function LeftOutFiles({ problems, others }: { problems: readonly SpecsProblem[]; others: boolean }) {
  const { t } = useTranslation()
  if (problems.length === 0) return null
  if (problems.length === 1 && !others) return <SpecsProblemNotice problem={problems[0]!} />
  return (
    <div role="alert" className="flex min-w-0 flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm" data-knowledge-left-out="">
      <p className="font-medium">{t('specs.knowledge.pick.leftOut', { count: problems.length })}</p>
      <ul className="flex list-disc flex-col gap-1 ps-5 [overflow-wrap:anywhere]">
        {problems.map((problem, index) => (
          <li key={index}>{t(problem.key, problem.values)}</li>
        ))}
      </ul>
      {others && <p>{t('specs.knowledge.pick.othersTaken')}</p>}
    </div>
  )
}

/** The files that somebody just added and that nobody can search as they are: refused, failed, or waiting for a decision. Their rows stand by name, often far down. */
export function AddedWithoutText({ files, isInBox = false, onShow }: { files: readonly KnowledgeFile[]; /** It stands in a box with more of the upload. */ isInBox?: boolean; onShow(file: KnowledgeFile): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (files.length === 0) return null
  return (
    <section aria-labelledby={id} className={`flex min-w-0 flex-col gap-1 text-label-sm ${isInBox ? '' : 'rounded-md border border-border bg-foreground/[0.03] px-3 py-2'}`} data-knowledge-added-without-text={files.length}>
      <p id={id} className="font-medium">{t('specs.knowledge.add.withoutText', { count: files.length })}</p>
      <ul className="flex flex-col gap-1">
        {files.map((file) => (
          <li key={file.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
            <StatusBadge file={file} />
            <button
              type="button"
              className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t('specs.knowledge.add.whyOf', { name: file.name })}
              onClick={() => onShow(file)}
              data-knowledge-added-show=""
            >
              {t('specs.knowledge.add.why')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
