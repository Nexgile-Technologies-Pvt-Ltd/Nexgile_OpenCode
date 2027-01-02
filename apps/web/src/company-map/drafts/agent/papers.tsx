/**
 * The documents of Knowledge in a draft (DRF-3): which ones the agent reads beside the sources, or alone, and what each of them gave. Of a document that somebody may not open they see that
 * there is one, and how much came out of it.
 */
import { ArrowRight, File, FileText, Folder, Library } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CompanyMapDraftPaper, type CompanyMapDraftPaperChoice, type CompanyMapDraftPaperPick, type CompanyMapDraftQuestion, type CompanyMapDraftRun, MAP_DRAFT_LIMITS as L } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { NotRead } from '../../../cloud/data/parts'
import { useAnswer } from '../../../cloud/use-answer'
import { formatNumber } from '../../../format'
import { useSettled } from '../../../settings/components/use-settled'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../../../studio/layout'
import { entryName, kindWord } from '../../../studio/ontology/entry-name'
import { useMapText } from '../../../studio/ontology/map-text'
import { FIELD, LINK } from '../../../studio/ontology/parts'
import { CHIP } from '../../Chips'
import { mapPath } from '../../paths'
import { pageWords, usePaperHref } from '../../paper'
import { draftProblem } from './problem'
import { isActive, paperWords, readNone, type Tone } from './run-words'
import type { DraftsClient } from './use-runs'

const KIND_ICON = { file: FileText, folder: Folder, source: Library } as const
export const keyOfPick = ({ kind, id }: CompanyMapDraftPaperPick): string => `${kind} ${id}`

/** Files, folders and connected sources of Knowledge. What is chosen stays in the list, whatever somebody looks for next. */
export function PaperPicker({ client, orgId, addHref, picked, busy, onPick }: { client: DraftsClient; orgId: string; /** Where documents are added, for whoever may. */ addHref: string | null; picked: readonly CompanyMapDraftPaperChoice[]; busy: boolean; onPick(choice: CompanyMapDraftPaperChoice, isOn: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const search = useSettled(words.trim(), 250)
  const found = useAnswer(`${orgId}|${search}`, (signal) => client.call('companyMap.draftRuns.papers', { params: { orgId }, query: search === '' ? {} : { search } }, { signal }))
  const chosen = new Set(picked.map(keyOfPick))
  const others = (found.value?.choices ?? []).filter((choice) => !chosen.has(keyOfPick(choice)))
  const isFull = picked.length >= L.paperPicks
  const isEmpty = found.value !== null && !found.isOther && found.value.choices.length === 0
  if (isEmpty && search === '' && words === '' && picked.length === 0) return <p className="text-label-sm text-secondary" data-no-papers="">{t('companyMap.agent.papers.choose.nothing')}{addHref !== null && <> <ShellLink href={addHref} className={LINK}>{t('companyMap.agent.papers.choose.add')}</ShellLink></>}</p>
  return (
    <div className="flex min-w-0 flex-col gap-2" data-draft-papers={picked.length} data-answer-waits={found.value === null && found.error === null ? '' : undefined}>
      <input type="search" dir="auto" value={words} maxLength={200} disabled={busy} onChange={({ target }) => setWords(target.value)} aria-label={t('companyMap.agent.papers.choose.find')} placeholder={t('companyMap.agent.papers.choose.find')} className={`${FIELD} h-9 max-w-sm`} data-find-paper="" />
      <p role="status" className="sr-only">{found.reading || found.value === null ? '' : t('companyMap.agent.papers.choose.found', { count: others.length, number: formatNumber(others.length) })}</p>
      {found.error !== null ? <NotRead error={found.error} reading={found.reading} onRetry={found.again} describe={draftProblem} /> : (
        <ul role="list" aria-busy={found.reading || undefined} className="flex max-h-64 min-w-0 flex-col overflow-y-auto rounded-lg border border-border empty:hidden">
          {[...picked, ...others].map((choice) => {
            const { kind, name, from, files } = choice
            const key = keyOfPick(choice)
            const Icon = KIND_ICON[kind]
            const isOn = chosen.has(key)
            return (
              <li key={key} className="border-t border-border first:border-t-0">
                <label className="flex min-w-0 cursor-pointer items-center gap-3 px-3 py-2 text-label has-[:disabled]:cursor-not-allowed pointer-coarse:min-h-11">
                  <input type="checkbox" checked={isOn} disabled={busy || (!isOn && isFull)} aria-describedby={`${id}-${key.replace(' ', '-')}`} onChange={({ target }) => onPick(choice, target.checked)} className="size-4 shrink-0 accent-[var(--accent)]" data-draft-paper={key} />
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-secondary" />
                  <bdi className="min-w-0 flex-1 font-medium wrap-anywhere">{written(name)}</bdi>
                  <span id={`${id}-${key.replace(' ', '-')}`} className="min-w-0 text-end text-label-sm text-secondary wrap-anywhere">{kind === 'file' ? written(from ?? '') : t(`companyMap.agent.papers.choose.${kind}`, { count: files ?? 0, number: formatNumber(files ?? 0) })}</span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      {isEmpty && search !== '' && <p className="text-label-sm text-secondary">{t('companyMap.agent.papers.choose.none')}</p>}
      {isFull && <p className="text-label-sm text-secondary">{t('companyMap.agent.papers.choose.most', { number: formatNumber(L.paperPicks) })}</p>}
    </div>
  )
}

const TONES: Readonly<Record<Tone, string>> = { busy: 'bg-accent-tint text-accent', warn: 'bg-info-tint text-info', good: 'bg-success-tint text-success', quiet: 'bg-fill-selected text-secondary', bad: 'bg-destructive-tint text-destructive' }
/** So many are seen at once. */
const SHOWN = 6

/** What became of each document that it reads, with some of its sentences and the entry that rests on each. */
export function Papers({ run, org }: { run: CompanyMapDraftRun; org: CurrentOrg }) {
  const { t } = useTranslation()
  const id = useId()
  const [isWhole, setWhole] = useState(false)
  const { papers } = run
  if (papers.length === 0) return null
  const shown = isWhole ? papers : papers.slice(0, SHOWN)
  const first = papers.findIndex(({ quotes }) => quotes.length > 0)
  const left = papers.length - SHOWN
  return (
    <section aria-labelledby={id} className={CARD} data-papers={papers.length}>
      <h2 id={id} className={SECTION_TITLE}>{t(`companyMap.agent.papers.title.${!isActive(run) ? (readNone(run) ? 'none' : 'over') : run.sources.length === 0 ? 'alone' : 'too'}`)}</h2>
      <ul role="list" className="flex min-w-0 flex-col gap-3">{shown.map((paper, at) => <Paper key={paper.file ?? `closed ${at}`} paper={paper} org={org} isOpen={at === first} isOver={!isActive(run)} />)}</ul>
      {left > 0 && <button type="button" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)} className={`${LINK} w-fit rounded-sm text-label-sm pointer-coarse:min-h-11`} data-more-papers="">{isWhole ? t('companyMap.agent.group.fewer') : t('companyMap.agent.group.more', { count: left, number: formatNumber(left) })}</button>}
    </section>
  )
}
function Paper({ paper, org, isOpen, isOver }: { paper: CompanyMapDraftPaper; org: CurrentOrg; isOpen: boolean; isOver: boolean }) {
  const { t } = useTranslation()
  const hrefOf = usePaperHref(org.orgId)
  const { file, name, quotes } = paper
  const { text, chip, tone } = paperWords(t, paper, isOver)
  const href = file === null ? null : hrefOf(file)
  return (
    <li className="flex min-w-0 flex-col gap-2" data-paper={file ?? ''} data-paper-state={paper.state} data-paper-used={paper.used}>
      <div className="flex min-w-0 items-start gap-3">
        <File aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
        <div className="min-w-0 flex-1">
          <p className="text-label wrap-anywhere">{name === null ? t('companyMap.paper.closed') : href === null ? <bdi>{written(name)}</bdi> : <ShellLink href={href} className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}><bdi>{written(name)}</bdi></ShellLink>}</p>
          {text !== '' && <p className="text-label-sm text-secondary wrap-anywhere">{text}</p>}
        </div>
        <span className={`${CHIP} shrink-0 ${TONES[tone]}`}>{chip}</span>
      </div>
      {quotes.length > 0 && (
        <details open={isOpen} className="min-w-0 ps-7">
          <summary className="w-fit cursor-pointer rounded-sm text-label-sm text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">{t('companyMap.agent.papers.some')}<span className="sr-only">: {written(name ?? '')}</span></summary>
          <ul role="list" className="flex min-w-0 flex-col gap-2 pt-2">{quotes.map((one, at) => <Quote key={at} quote={one} file={file!} org={org} />)}</ul>
        </details>
      )}
    </li>
  )
}
/** The sentence, the page on which it stands, and the entry that rests on it. */
function Quote({ quote: { quote, place, passage, entry }, file, org }: { quote: CompanyMapDraftPaper['quotes'][number]; file: string; org: CurrentOrg }) {
  const t = useMapText()
  const href = usePaperHref(org.orgId)(file, passage)
  const where = place === null ? t('companyMap.paper.open') : pageWords(t, place)
  return (
    <li className="rounded-lg border border-border bg-sunken p-3 text-label-sm" data-paper-quote={`${entry.kind}/${entry.id}`}>
      <blockquote dir="auto" className="wrap-anywhere">“{written(quote)}”</blockquote>
      <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2 text-secondary">
        {href === null ? place !== null && <span>{where}</span> : <ShellLink href={href} className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`} data-open-place="">{where}</ShellLink>}
        <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 rtl:-scale-x-100" />
        <span className="min-w-0 wrap-anywhere">{kindWord(t, entry.kind)} <ShellLink href={mapPath(org.slug, 'entries', String(new URLSearchParams({ entry: `${entry.kind}/${entry.id}` })))} className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}><bdi>{entryName(entry)}</bdi></ShellLink></span>
      </p>
    </li>
  )
}

/** What a document says about the two tables between which somebody decides. */
export function AboutIt({ paper: { quote, place, file, name }, orgId }: { paper: CompanyMapDraftQuestion['papers'][number]; orgId: string }) {
  const { t } = useTranslation()
  const href = usePaperHref(orgId)(file)
  return (
    <li className="rounded-lg border border-border bg-sunken p-3 text-label-sm" data-question-paper={file}>
      <blockquote dir="auto" className="wrap-anywhere">“{written(quote)}”</blockquote>
      <p className="mt-1 text-secondary wrap-anywhere">{href === null ? <bdi>{written(name)}</bdi> : <ShellLink href={href} className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}><bdi>{written(name)}</bdi></ShellLink>}{place !== null && `, ${pageWords(t, place)}`}</p>
    </li>
  )
}
