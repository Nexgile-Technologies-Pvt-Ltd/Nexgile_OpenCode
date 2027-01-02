/** A question and its known answer, written down or changed (PRV-2). The number that was understood stands below the field, because `1.234` is not the same in every language. */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MAP_QUALITY_LIMITS as L, type MapKnownAnswer, type MapKnownNew, type MapQuestion } from '@nexgile/platform-client'
import { numberKeys } from '@nexgile/ui/number-keys'
import { FIELD, LABEL } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useSettled } from '../../settings/components/use-settled'
import { useSources } from '../sources'
import { numberWords, readNumber, readRows, rowsText, typedWords } from './known'
import { qualityProblem } from './problem'
import type { WhyClient } from './QuestionWhy'

const KINDS = ['number', 'rows', 'none', 'page'] as const
type Kind = (typeof KINDS)[number]

/** What stands in the fields of a new one, such as an answer that somebody called wrong, with its right number (DRF-5). `id`: added twice it is there once. */
export interface QuestionStart { id: string; question: string; known: Extract<MapKnownAnswer, { kind: 'number' | 'rows' }> | null; sources: MapQuestion['sources'] }

export function QuestionDialog({ client, orgId, before, start = null, onClose, onSaved, onOld }: { client: WhyClient; orgId: string; before: MapQuestion | null; start?: QuestionStart | null; onClose(): void; onSaved(isNew: boolean): void; onOld(): void }) {
  const { t } = useTranslation()
  const place = useId()
  const was = before?.known ?? start?.known
  const [question, setQuestion] = useState(before?.question ?? start?.question ?? '')
  const [kind, setKind] = useState<Kind>(was?.kind ?? 'number')
  const [number, setNumber] = useState(was?.kind === 'number' ? typedWords(was.is) : '')
  const [also, setAlso] = useState(was?.kind === 'number' ? was.also.map((one) => typedWords(one)).join('; ') : '')
  const [rows, setRows] = useState(was?.kind === 'rows' ? rowsText(was.rows) : '')
  const [ranked, setRanked] = useState(was?.kind === 'rows' && was.ranked)
  const [page, setPage] = useState<{ id: string; title: string } | null>(was?.kind === 'page' ? was.page : null)
  const [sources, setSources] = useState<ReadonlySet<string>>(new Set((before ?? start)?.sources.map(({ key }) => key)))
  /** What is wrong is said after the first try to keep it, and not while somebody writes. */
  const [isTried, setTried] = useState(false)
  const id = useRef<string | null>(start?.id ?? null)
  const { busy, error, run } = useStep()

  const is = readNumber(number)
  const others = also.split(';').filter((one) => one.trim() !== '').map((one) => readNumber(one))
  const read = readRows(rows)
  const known: MapKnownNew | null =
    kind === 'none' ? { kind }
    : kind === 'number' ? (is === null || others.includes(null) || others.length > L.also ? null : { kind, is, also: others as string[] })
    : kind === 'rows' ? (read.wrong !== null || read.rows.length === 0 ? null : { kind, rows: read.rows, ranked })
    : page && { kind, page: page.id }
  const needsSource = kind !== 'none' && kind !== 'page' && sources.size === 0
  const isWhole = question.trim() !== '' && known !== null && !needsSource
  const faultOf = (isWrong: boolean, key: string, values?: Record<string, unknown>) => (isTried && isWrong ? t(key, values) : null)

  const save = () => {
    setTried(true)
    if (!isWhole) return
    run(async () => {
      const body = { question: question.trim(), known, sources: [...sources] }
      try {
        if (before) await client.call('companyMap.quality.change', { params: { orgId, questionId: before.id }, body: { ...body, seen: before.revision } })
        // one that was sent twice because a line was lost is there once
        else await client.call('companyMap.quality.add', { params: { orgId }, body: { ...body, id: (id.current ??= crypto.randomUUID()) } })
      } catch (refused) {
        if (qualityProblem(refused).isOld) onOld()
        throw refused
      }
      onSaved(before === null)
    })
  }
  return (
    <SettingsDialog
      name="map-question" wide="lg" scrollBody title={t(before ? 'companyMap.quality.dialog.change' : 'companyMap.quality.dialog.add')} description={<p>{t('companyMap.quality.dialog.about')}</p>} busy={busy} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save-question="">{t(busy ? 'companyMap.quality.dialog.saving' : 'companyMap.quality.dialog.save')}</PrimaryButton></>}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <TextField
          id={`${place}-question`} className="max-sm:h-11" label={t('companyMap.quality.dialog.question')} hint={t('companyMap.quality.dialog.questionHint')} value={question} maxLength={L.questionChars} autoComplete="off" required={false}
          error={faultOf(question.trim() === '', 'companyMap.quality.dialog.noQuestion')} onChange={({ target }) => setQuestion(target.value)} data-question-text=""
        />
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="mb-2 p-0 text-label font-semibold">{t('companyMap.quality.dialog.kind')}</legend>
          {KINDS.map((one) => (
            <label key={one} className="flex cursor-pointer items-start gap-2 text-label max-sm:min-h-11 max-sm:items-center">
              <input type="radio" name={`${place}-kind`} value={one} checked={kind === one} onChange={() => setKind(one)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" data-known-kind={one} />{t(`companyMap.quality.kind.${one}`)}
            </label>
          ))}
        </fieldset>
        {kind === 'number' && (
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <span className="flex min-w-0 flex-col gap-1.5">
              <TextField
                id={`${place}-number`} className="max-sm:h-11" label={t('companyMap.quality.dialog.number')} hint={t('companyMap.quality.dialog.numberHint')} value={number} maxLength={60} {...numberKeys()} autoComplete="off" dir="ltr"
                error={faultOf(is === null, 'companyMap.quality.dialog.noNumber')} onChange={({ target }) => setNumber(target.value)} data-known-number=""
              />
              {is !== null && <Understood>{numberWords(is)}</Understood>}
            </span>
            <span className="flex min-w-0 flex-col gap-1.5">
              <TextField
                id={`${place}-also`} className="max-sm:h-11" label={t('companyMap.quality.dialog.also')} hint={t('companyMap.quality.dialog.alsoHint', { count: L.also, number: formatNumber(L.also) })} value={also} maxLength={240} autoComplete="off" dir="ltr"
                error={faultOf(others.includes(null) || others.length > L.also, 'companyMap.quality.dialog.noAlso', { count: L.also, number: formatNumber(L.also) })} onChange={({ target }) => setAlso(target.value)} data-known-also=""
              />
              {others.length > 0 && !others.includes(null) && <Understood>{(others as string[]).map((one) => numberWords(one)).join('; ')}</Understood>}
            </span>
          </div>
        )}
        {kind === 'rows' && (
          <span className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${place}-rows`} className={LABEL}>{t('companyMap.quality.dialog.rows')}</label>
            {start?.known?.kind === 'rows' && <p className="text-label-sm" data-all-rows="">{t('companyMap.wrong.card.allRows')}</p>}
            <textarea
              id={`${place}-rows`} rows={6} value={rows} dir="auto" aria-describedby={`${place}-rows-hint ${place}-rows-problem`} aria-invalid={isTried && known === null ? true : undefined} className={`${FIELD} resize-y py-2 tabular-nums`} spellCheck={false}
              placeholder={t('companyMap.quality.dialog.rowsExample')} onChange={({ target }) => setRows(target.value)} data-known-rows=""
            />
            <span id={`${place}-rows-hint`} className="text-label-sm text-secondary">{t('companyMap.quality.dialog.rowsHint', { count: L.rows, number: formatNumber(L.rows) })}</span>
            {rows.trim() !== '' && (read.wrong !== null
              ? <span id={`${place}-rows-problem`} className="text-label-sm text-destructive" role={isTried ? 'alert' : undefined} data-wrong-line={read.wrong}>{read.rows.length === L.rows ? t('companyMap.quality.dialog.tooManyRows', { count: L.rows, number: formatNumber(L.rows) }) : t('companyMap.quality.dialog.wrongLine', { line: formatNumber(read.wrong) })}</span>
              : <Understood isLong={read.rows.length > 3}>{read.rows.map(({ label, is }) => `${label || '–'} ${numberWords(is)}`).join('; ')}</Understood>)}
            {isTried && rows.trim() === '' && <span id={`${place}-rows-problem`} className="text-label-sm text-destructive" role="alert">{t('companyMap.quality.dialog.noRows')}</span>}
            <label className="flex cursor-pointer items-center gap-2 text-label max-sm:min-h-11"><input type="checkbox" checked={ranked} onChange={({ target }) => setRanked(target.checked)} className="size-4 shrink-0 accent-[var(--accent)]" data-ranked="" />{t('companyMap.quality.dialog.ranked')}</label>
          </span>
        )}
        {kind === 'none' && <p className="text-label-sm text-secondary">{t('companyMap.quality.dialog.noneHint')}</p>}
        {kind === 'page' && <PageField client={client} orgId={orgId} place={place} page={page} onPage={setPage} error={faultOf(page === null, 'companyMap.quality.dialog.noPage')} />}
        <SourcesField place={place} chosen={sources} named={(before ?? start)?.sources ?? []} isNeeded={kind !== 'none'} onChange={setSources} error={faultOf(needsSource, 'companyMap.quality.dialog.noSource')} ofPage={kind === 'page'} />
        {error !== null && <div data-refused=""><RequestError problem={qualityProblem(error)} /></div>}
      </div>
    </SettingsDialog>
  )
}

/** `isLong`: it scrolls, so that the keyboard has to come to it. */
function Understood({ children, isLong = false }: { children: ReactNode; isLong?: boolean }) {
  const { t } = useTranslation()
  return <span tabIndex={isLong ? 0 : undefined} className="max-h-24 overflow-y-auto rounded-sm text-label-sm text-secondary outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" role="status" data-understood="">{t('companyMap.quality.dialog.understood')} <bdi className="font-medium text-foreground tabular-nums">{children}</bdi></span>
}

/** Who may see the question and its known answer comes out of the sources, so they are said and not guessed. */
function SourcesField({ place, chosen, named, isNeeded, ofPage, onChange, error }: {
  place: string
  chosen: ReadonlySet<string>
  named: MapQuestion['sources']
  isNeeded: boolean
  ofPage: boolean
  onChange(chosen: ReadonlySet<string>): void
  error: string | null
}) {
  const { t } = useTranslation()
  const { all } = useSources()
  const names = new Map([...named.map(({ key, name }) => [key, name ?? key] as const), ...(all ?? []).map(({ key, name }) => [key, name] as const)])
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" aria-describedby={`${place}-sources-hint`} data-known-sources={chosen.size}>
      <legend className="mb-1 p-0 text-label font-semibold">{t('companyMap.quality.dialog.sources')}</legend>
      <p id={`${place}-sources-hint`} className="text-label-sm text-secondary">{t(ofPage ? 'companyMap.quality.dialog.sourcesOfPage' : isNeeded ? 'companyMap.quality.dialog.sourcesHint' : 'companyMap.quality.dialog.sourcesNone')}</p>
      {names.size === 0 ? <p className="text-label-sm text-secondary">{t(all === null ? 'companyMap.loading' : 'companyMap.quality.dialog.noSources')}</p> : (
        <div className="flex max-h-44 min-w-0 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
          {[...names].map(([key, name]) => (
            <label key={key} className="flex min-w-0 cursor-pointer items-center gap-2 text-label max-sm:min-h-11">
              <input
                type="checkbox" checked={chosen.has(key)} disabled={!chosen.has(key) && chosen.size >= L.sources} className="size-4 shrink-0 accent-[var(--accent)]" data-known-source={key}
                onChange={({ target }) => { const next = new Set(chosen); if (target.checked) next.add(key); else next.delete(key); onChange(next) }}
              />
              <bdi className="min-w-0 wrap-anywhere">{name}</bdi>
            </label>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-label-sm text-destructive">{error}</p>}
    </fieldset>
  )
}

function PageField({ client, orgId, place, page, onPage, error }: { client: WhyClient; orgId: string; place: string; page: { id: string; title: string } | null; onPage(page: { id: string; title: string }): void; error: string | null }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const words = useSettled(text.trim(), 250)
  // a page that asks the map itself says nothing about whether the map is right
  const found = useAnswer(`${orgId}|${words}`, (signal) => client.call('data.pages', { params: { orgId }, query: { limit: 20, of: 'database', ...(words && { query: words }) } }, { signal }))
  const items = found.value?.items ?? []
  const shown = page && !items.some(({ id }) => id === page.id) ? [page, ...items] : items
  return (
    <div className="flex min-w-0 flex-col gap-2" data-known-page={page?.id ?? ''}>
      <TextField id={`${place}-page`} className="max-sm:h-11" label={t('companyMap.quality.dialog.page')} hint={t('companyMap.quality.dialog.pageHint')} value={text} maxLength={200} type="search" autoComplete="off" error={error} onChange={({ target }) => setText(target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
      {found.error !== null && <RequestError problem={qualityProblem(found.error)} />}
      {found.value && shown.length === 0 && <p role="status" className="text-label-sm text-secondary">{t(words ? 'companyMap.quality.dialog.noPageFound' : 'companyMap.quality.dialog.noPages')}</p>}
      <div role="radiogroup" aria-labelledby={`${place}-page`} className="flex max-h-44 min-w-0 flex-col overflow-y-auto empty:hidden">
        {shown.map(({ id, title }) => (
          <label key={id} className="flex min-w-0 cursor-pointer items-center gap-2 py-1 text-label max-sm:min-h-11">
            <input type="radio" name={`${place}-page-of`} checked={page?.id === id} onChange={() => onPage({ id, title })} className="size-4 shrink-0 accent-[var(--accent)]" data-page-choice={id} /><bdi className="min-w-0 wrap-anywhere">{title}</bdi>
          </label>
        ))}
      </div>
    </div>
  )
}
