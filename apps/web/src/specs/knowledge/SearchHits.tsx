/** What a search of knowledge found: the passages with their files (SAG-02), and the files that are called so. */
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_NAME_MAX_CHARS, type KnowledgeHit } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { isNotTheirs, notRead } from '../components/choices'
import { FoundMore } from '../components/FoundMore'
import { ShellLink } from '../components/parts'
import type { KnowledgePlace } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { HitSource } from './FileSource'
import { type FilesFound, type FindFiles, StateBadge } from './FileState'
import { TrustBadge } from './FileTrust'
import { ValidityBadge } from './FileValidity'
import { OnlyYouSign } from './private/OnlyYouSign'
import { ReadingNoteLine } from './ReadingNotes'
import { passageWords } from './model'

/** TRC-6: where the text of a file is read; null while its kill switch is off. */
export type TextHref = (fileId: string, place?: KnowledgePlace) => string | null

function HitName({ hit, href }: { hit: { name: string }; href: string | null }) {
  if (!href) return <span className="break-all font-medium">{hit.name}</span>
  return (
    <ShellLink href={href} className="break-all font-medium underline underline-offset-2" data-knowledge-hit-open="">
      {hit.name}
    </ShellLink>
  )
}

/** SRC-6.3: files that match and are not among the hits, because their source did not say in time who may open them. */
export function NotChecked({ sources }: { sources: readonly string[] }) {
  const { t, i18n } = useTranslation()
  if (sources.length === 0) return null
  return <p role="status" className="text-label-sm text-foreground/70 [overflow-wrap:anywhere]" data-knowledge-not-checked="">{t('specs.knowledge.search.notChecked', { sources: formatList(sources, { locale: i18n.language }) })}</p>
}

/** The search's answer: each hit's file, heading path and snippet. TRC-6: the name opens the file at the passage. */
export function SearchHits({ hits, query, hrefOf }: { hits: readonly KnowledgeHit[]; query: string; hrefOf?: TextHref | null }) {
  const { t } = useTranslation()
  if (hits.length === 0) return <p className="text-label-sm text-foreground/70" data-knowledge-no-hits="">{t('specs.knowledge.search.none', { query })}</p>
  return (
    <ol className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.knowledge.search.results', { count: hits.length })} data-knowledge-hits="">
      {hits.map((h, i) => (
        <li key={`${h.fileId}:${i}`} className="flex flex-col gap-1 px-3 py-2" data-knowledge-hit={h.fileId}>
          <span className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
            <HitName hit={h} href={hrefOf?.(h.fileId, h) ?? null} />
            {h.private && <OnlyYouSign />}
            {h.projectId === null && <span className="text-label-sm text-foreground/65">{t('specs.knowledge.search.orgFile')}</span>}
            {h.replacedBy && <span className="min-w-0 break-words rounded-full border border-border px-2 py-0.5 text-label-sm" data-knowledge-hit-replaced="">{t('specs.knowledge.copies.replacedBy', { name: h.replacedBy.name })}</span>}
            {h.documentState && !h.replacedBy && <StateBadge mark={h.documentState} />}
            {h.trust && h.trust !== 'working' && <TrustBadge level={h.trust} />}
            {h.validity && <ValidityBadge mark={h.validity} />}
            {h.match === 'meaning' && <span className="text-label-sm text-foreground/65" data-knowledge-hit-meaning="">{t('specs.knowledge.search.byMeaning')}</span>}
          </span>
          {h.folderPath.length > 0 && (
            <span className="break-words text-label-sm text-foreground/70" data-knowledge-hit-folder="">
              {t('specs.knowledge.folders.in', { path: h.folderPath.join(' / ') })}
            </span>
          )}
          {h.headingPath.length > 0 && (
            <span className="break-words text-label-sm text-foreground/70" data-knowledge-hit-path="">
              {h.headingPath.join(' › ')}
            </span>
          )}
          <p className="whitespace-pre-line break-words text-label-sm" data-knowledge-hit-snippet="">{passageWords(h)}</p>
          <ReadingNoteLine name={h.name} report={h.readingReport} />
          <HitSource hit={h} />
        </li>
      ))}
    </ol>
  )
}

/** A question that can stand in a file's name: `Budget 2026`, `"Tariffs 2026.xlsx"`; the empty string when it is too long for one. */
export function askedName(query: string): string {
  const name = query.trim().replace(/^["“„]+|["”“]+$/g, '').trim()
  return name.length > KNOWLEDGE_NAME_MAX_CHARS ? '' : name
}

/** The files that are called so. `problem`: nobody could say which, so that there can be some. */
export interface NamedAnswer extends FilesFound { problem: SpecsProblem | null }

/** Asked beside the passages: those are the answer, also while the names cannot be read. */
export async function askNames(findFiles: FindFiles, query: string): Promise<NamedAnswer> {
  const name = askedName(query)
  if (name === '') return { files: [], isMore: false, problem: null }
  try {
    return { ...await findFiles(name), problem: null }
  } catch (error) {
    const problem = notRead('fileNames', error)
    return { files: [], isMore: false, problem: isNotTheirs(problem) ? null : problem }
  }
}

/** The files whose name has the words of the question. The search itself reads what is in the files, not what they are called. */
export function NamedFiles({ files, isMore, hrefOf }: FilesFound & { hrefOf?: TextHref | null }) {
  const { t } = useTranslation()
  if (files.length === 0) return null
  return (
    <section className="flex flex-col gap-1 text-label-sm" aria-label={t('specs.knowledge.search.named')} data-knowledge-named="">
      <p className="text-foreground/70">{t('specs.knowledge.search.named')}</p>
      <ul className="flex flex-col gap-1">
        {files.map((f) => (
          <li key={f.id} className="flex min-h-6 min-w-0 items-center" data-knowledge-named-file={f.id}>
            <HitName hit={f} href={hrefOf?.(f.id) ?? null} />
          </li>
        ))}
      </ul>
      <FoundMore count={isMore ? files.length : null} />
    </section>
  )
}
