/**
 * **Add source** (TRC-1.3): the place in the text (the caret's when the dialog opens), what it rests on, and the words.
 * For a file: find the file, then the sentence in its text, so the words are always the file's own; for a page: its
 * address, and its words as the person copied them; a work item, a comment of this document, or what somebody said.
 *
 * All of it is native controls (a list, radio buttons, buttons, fields), so it works by keyboard and is read out as it
 * is. Enter in a search field searches. What is missing is said under its field, which gets the focus.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RequirementSource, SpecCommentThread } from '@nexgile/platform-client'
import { exactAnchorId, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { bodyOf, checkAdd, emptyValues, type AddFaults, type AddField, type AddKind, type AddValues } from './add-source'
import { commentChoices, fileChoices, quoteChoices, workItemChoices, type Choice, type Choices } from './choices'
import { placeName, shortened, SOURCE_KIND_KEYS, sourceProblem } from './model'
import type { SourcesClient } from './store'

const FIELD = 'min-h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** How long typing pauses before a list is read again. */
export const SEARCH_PAUSE_MS = 250

/** What a list shows for the search as it is typed. */
export interface ChoicesState<T extends Choice = Choice> {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  items: readonly T[]
  more: boolean
  problem: SpecsProblem | null
}

const IDLE: ChoicesState<never> = { status: 'idle', items: [], more: false, problem: null }

/** Reads `load(query)` 250 ms after the last key; an answer to an older search never replaces a newer one. */
export function useChoices<R extends Choices>(load: ((query: string) => Promise<R>) | null, query: string): { state: ChoicesState<R['items'][number]>; answer: R | null; retry(): void } {
  const [answer, setAnswer] = useState<{ load: unknown; query: string; result: R | null; error: unknown } | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!load) return
    let current = true
    const timer = setTimeout(
      () => {
        load(query).then(
          (result) => current && setAnswer({ load, query, result, error: null }),
          (error: unknown) => current && setAnswer({ load, query, result: null, error }),
        )
      },
      query ? SEARCH_PAUSE_MS : 0,
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [load, query, round])
  const retry = () => {
    setAnswer(null)
    setRound((n) => n + 1)
  }
  if (!load) return { state: IDLE, answer: null, retry }
  // while a newer search is on its way the list of the last one stays
  const mine = answer?.load === load ? answer : null
  const status = !mine || mine.query !== query ? 'loading' : mine.result ? 'ready' : 'failed'
  return { state: { status, items: mine?.result?.items ?? [], more: status === 'ready' && mine!.result!.more, problem: status === 'failed' ? sourceProblem(mine!.error) : null }, answer: mine?.result ?? null, retry }
}

export interface ChoiceListProps {
  /** The part of the form this is (an `AddField` here), for the tests and the focus. */
  name: string
  searchLabel: string
  listLabel: string
  query: string
  state: ChoicesState
  /** Radio buttons, one of which is chosen; else buttons that go on to the next step. */
  chosen?: string | null
  /** What to say when the search finds nothing, and when there is nothing to find. */
  empty: string
  fault: string | null
  onQuery(query: string): void
  onChoose(id: string): void
  onRetry(): void
}

/** Enter in a search field searches: it does not send the form. */
const keepEnter = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === 'Enter') event.preventDefault()
}

/** A search field and what it finds, as radio buttons or as buttons. */
export function ChoiceList(props: ChoiceListProps) {
  const { t } = useTranslation()
  const id = useId()
  const { name, state, fault } = props
  const said = state.status === 'loading' ? t('specs.project.loading') : state.status === 'ready' ? (state.items.length === 0 ? props.empty : state.more ? t('specs.sources.add.foundMore', { count: state.items.length }) : t('specs.sources.add.found', { count: state.items.length })) : ''
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-choices={name}>
      <label htmlFor={`${id}-q`} className="text-label-sm font-medium">
        {props.searchLabel}
      </label>
      <input
        id={`${id}-q`}
        type="search"
        autoComplete="off"
        dir="auto"
        maxLength={200}
        value={props.query}
        onChange={(event) => props.onQuery(event.target.value)}
        onKeyDown={keepEnter}
        aria-invalid={fault ? true : undefined}
        aria-describedby={fault ? `${id}-fault` : undefined}
        className={FIELD}
        data-add-field={name}
      />
      {fault && (
        <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">
          {fault}
        </p>
      )}
      <p role="status" className="min-h-4 text-label-sm text-foreground/70" data-choices-status={state.status}>
        {said}
      </p>
      {state.problem && <SpecsProblemNotice problem={state.problem} onRetry={props.onRetry} />}
      {state.items.length > 0 && (
        <ul className="flex max-h-60 min-w-0 flex-col overflow-y-auto rounded-md border border-border" aria-label={props.listLabel} data-choices-list={state.items.length}>
          {state.items.map((item) => (
            <li key={item.id} className="min-w-0 border-b border-border last:border-b-0">
              {props.chosen === undefined ? (
                <button type="button" className="flex w-full min-w-0 flex-col px-2 py-1.5 text-left text-label-sm outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" onClick={() => props.onChoose(item.id)} data-choice={item.id}>
                  <ChoiceWords choice={item} />
                </button>
              ) : (
                <label className="flex min-w-0 cursor-pointer items-start gap-2 px-2 py-1.5 text-label-sm hover:bg-foreground/5">
                  <input type="radio" name={`${id}-choice`} className="mt-0.5 shrink-0" checked={props.chosen === item.id} onChange={() => props.onChoose(item.id)} onKeyDown={keepEnter} data-choice={item.id} />
                  <span className="flex min-w-0 flex-col">
                    <ChoiceWords choice={item} />
                  </span>
                </label>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ChoiceWords({ choice }: { choice: Choice }) {
  return (
    <>
      <span className="min-w-0 whitespace-pre-wrap break-words" dir="auto">
        {choice.text}
      </span>
      {choice.note && (
        <span className="min-w-0 break-words text-foreground/70" dir="auto">
          {choice.note}
        </span>
      )}
    </>
  )
}

export interface AddSourceFieldsProps {
  values: AddValues
  kinds: readonly AddKind[]
  places: readonly SourceAnchor[]
  faults: AddFaults
  /** The lists of the kind that is chosen. */
  lists: ReactNode
  change(next: Partial<AddValues>): void
}

/** The form's fields; the lists of files, sentences, items and comments are handed in. */
export function AddSourceFields({ values, kinds, places, faults, lists, change }: AddSourceFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const fault = (field: AddField): string | null => (faults[field] ? t(faults[field].key, faults[field].values) : null)
  const field = (name: 'url' | 'title' | 'webQuote' | 'statement', label: string, hint: string | null, control: (props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string; 'data-add-field': string }) => ReactNode) => {
    const error = fault(name)
    const said = [error ? `${id}-${name}-error` : '', hint ? `${id}-${name}-hint` : ''].filter(Boolean).join(' ')
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-${name}`} className="text-label-sm font-medium">
          {label}
        </label>
        {control({ id: `${id}-${name}`, 'data-add-field': name, ...(error ? { 'aria-invalid': true as const } : {}), ...(said ? { 'aria-describedby': said } : {}) })}
        {error && (
          <p id={`${id}-${name}-error`} role="alert" className="text-label-sm text-destructive">
            {error}
          </p>
        )}
        {hint && (
          <p id={`${id}-${name}-hint`} className="text-label-sm text-foreground/70">
            {hint}
          </p>
        )}
      </div>
    )
  }
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-place`} className="text-label-sm font-medium">
          {t('specs.sources.add.place')}
        </label>
        <select
          id={`${id}-place`}
          value={values.place}
          onChange={(event) => change({ place: event.target.value })}
          aria-invalid={faults.place ? true : undefined}
          aria-describedby={faults.place ? `${id}-place-error` : undefined}
          className={FIELD}
          data-add-field="place"
        >
          {values.place === '' && <option value="">{t('specs.sources.add.choosePlace')}</option>}
          {places.map((place) => (
            <option key={place.id} value={exactAnchorId(place)}>
              {place.kind === 'heading' ? placeName({ ...place, text: shortened(place.text, 80) }, t) : `${placeName(place, t)}: ${shortened(place.text, 80)}`}
            </option>
          ))}
        </select>
        {faults.place && (
          <p id={`${id}-place-error`} role="alert" className="text-label-sm text-destructive">
            {fault('place')}
          </p>
        )}
      </div>
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.sources.add.kind')}</legend>
        {kinds.map((kind) => (
          <label key={kind} className="flex min-h-7 w-fit items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-kind`} value={kind} checked={values.kind === kind} onChange={() => change({ kind })} data-add-kind={kind} />
            {t(SOURCE_KIND_KEYS[kind])}
          </label>
        ))}
      </fieldset>
      {lists}
      {values.kind === 'web' && (
        <>
          {field('url', t('specs.sources.add.url'), null, (props) => (
            <input {...props} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={values.url} onChange={(event) => change({ url: event.target.value })} className={FIELD} />
          ))}
          {field('title', t('specs.sources.add.title'), t('specs.sources.add.optional'), (props) => (
            <input {...props} dir="auto" autoComplete="off" value={values.title} onChange={(event) => change({ title: event.target.value })} className={FIELD} />
          ))}
          {field('webQuote', t('specs.sources.add.webQuote'), t('specs.sources.add.webQuoteHint'), (props) => (
            <textarea {...props} rows={3} dir="auto" value={values.webQuote} onChange={(event) => change({ webQuote: event.target.value })} className={`${FIELD} py-1.5`} />
          ))}
        </>
      )}
      {values.kind === 'statement' &&
        field('statement', t('specs.sources.add.statement'), t('specs.sources.add.statementHint'), (props) => (
          <textarea {...props} rows={3} dir="auto" value={values.statement} onChange={(event) => change({ statement: event.target.value })} className={`${FIELD} py-1.5`} />
        ))}
    </>
  )
}

export interface AddSourceDialogProps {
  client: SourcesClient
  orgId: string
  projectId: string
  documentId: string
  /** The kinds that can be named here. */
  kinds: readonly AddKind[]
  /** Every place of the text, and the caret's. */
  places: readonly SourceAnchor[]
  place: string | null
  comments: readonly SpecCommentThread[]
  onAdded(source: RequirementSource): void
  onClose(): void
}

export function AddSourceDialog({ client, orgId, projectId, documentId, kinds, places, place, comments, onAdded, onClose }: AddSourceDialogProps) {
  const { t } = useTranslation()
  const first = places.find((p) => p.id === place)
  const [values, setValues] = useState<AddValues>(() => emptyValues(first ? exactAnchorId(first) : null, kinds[0]!))
  const [queries, setQueries] = useState({ file: '', quote: '', item: '', comment: '' })
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const change = (next: Partial<AddValues>) => {
    setProblem(null)
    setValues((current) => ({ ...current, ...next }))
  }
  const faults = tried ? checkAdd(values) : {}
  const fault = (field: AddField): string | null => (faults[field] ? t(faults[field].key, faults[field].values) : null)

  const loadFiles = useMemo(() => (values.kind === 'knowledge' && !values.file ? (q: string) => fileChoices(client, { orgId, projectId }, q, t) : null), [client, orgId, projectId, t, values.file, values.kind])
  const files = useChoices(loadFiles, queries.file)
  const fileId = values.kind === 'knowledge' ? (values.file?.id ?? null) : null
  const loadQuotes = useMemo(() => (fileId ? (q: string) => quoteChoices(client, orgId, fileId, q) : null), [client, fileId, orgId])
  const quotes = useChoices(loadQuotes, queries.quote)
  const loadItems = useMemo(() => (values.kind === 'work_item' ? (q: string) => workItemChoices(client, { orgId, projectId }, q) : null), [client, orgId, projectId, values.kind])
  const items = useChoices(loadItems, queries.item)
  const ownComments = useMemo(() => commentChoices(comments, queries.comment, t), [comments, queries.comment, t])

  // a sentence chosen from the list of the search before goes with that list: what is not seen is not sent
  const chosenQuote = values.quote?.id
  const seenQuote = quotes.state.status !== 'ready' || quotes.state.items.some((q) => q.id === chosenQuote)
  useEffect(() => {
    if (chosenQuote && !seenQuote) setValues((current) => ({ ...current, quote: null }))
  }, [chosenQuote, seenQuote])

  // a step that takes the place of another keeps the focus in the form
  const focusField = (field: AddField) => requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(`[data-add-field="${field}"]`)?.focus())

  const submitter = useMemo(() => new Submitter((body: ReturnType<typeof bodyOf>, idempotencyKey) => client.call('specs.sources.create', { params: { orgId, documentId }, body }, { idempotencyKey })), [client, documentId, orgId])
  const submit = async () => {
    setTried(true)
    const missing = (Object.keys(checkAdd(values)) as AddField[])[0]
    if (missing) {
      focusField(missing)
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(bodyOf(values))
    if (outcome.kind === 'busy') return
    setBusy(false)
    if (outcome.kind === 'done') onAdded(outcome.value)
    else setProblem(sourceProblem(outcome.error))
  }

  const lists =
    values.kind === 'knowledge' ? (
      values.file ? (
        <>
          <div className="flex min-w-0 flex-col items-start gap-1" data-add-file={values.file.id}>
            <p className="text-label-sm font-medium">{t(SOURCE_KIND_KEYS.knowledge)}</p>
            <p className="min-w-0 max-w-full break-words text-label-sm" dir="auto">
              {values.file.text} <span className="text-foreground/70">{values.file.note}</span>
            </p>
            <SecondaryButton
              className="h-7 px-2 text-label-sm"
              onClick={() => {
                change({ file: null, quote: null })
                focusField('file')
              }}
              data-add-other-file=""
            >
              {t('specs.sources.add.otherFile')}
            </SecondaryButton>
          </div>
          <ChoiceList
            name="quote"
            searchLabel={t('specs.sources.add.quoteSearch')}
            listLabel={t('specs.sources.add.quoteList')}
            query={queries.quote}
            state={quotes.state}
            chosen={values.quote?.id ?? null}
            empty={quotes.answer?.version === null ? t('specs.sources.errors.noText') : t('specs.sources.add.nothing')}
            fault={fault('quote')}
            onQuery={(quote) => {
              setQueries((q) => ({ ...q, quote }))
              change({ quote: null })
            }}
            onChoose={(id) => change({ quote: quotes.state.items.find((q) => q.id === id) ?? null })}
            onRetry={quotes.retry}
          />
        </>
      ) : (
        <ChoiceList
          name="file"
          searchLabel={t('specs.sources.add.fileSearch')}
          listLabel={t('specs.sources.add.fileList')}
          query={queries.file}
          state={files.state}
          empty={queries.file.trim() ? t('specs.sources.add.nothing') : t('specs.sources.add.noFiles')}
          fault={fault('file')}
          onQuery={(file) => setQueries((q) => ({ ...q, file }))}
          onChoose={(id) => {
            const file = files.state.items.find((f) => f.id === id)
            if (!file) return
            setQueries((q) => ({ ...q, quote: '' }))
            change({ file, quote: null })
            focusField('quote')
          }}
          onRetry={files.retry}
        />
      )
    ) : values.kind === 'work_item' ? (
      <ChoiceList
        name="item"
        searchLabel={t('specs.sources.add.itemSearch')}
        listLabel={t('specs.sources.add.itemList')}
        query={queries.item}
        state={items.state}
        chosen={values.item?.id ?? null}
        empty={queries.item.trim() ? t('specs.sources.add.nothing') : t('specs.sources.add.itemHint')}
        fault={fault('item')}
        onQuery={(item) => {
          setQueries((q) => ({ ...q, item }))
          change({ item: null })
        }}
        onChoose={(id) => change({ item: items.state.items.find((i) => i.id === id) ?? null })}
        onRetry={items.retry}
      />
    ) : values.kind === 'comment' ? (
      <ChoiceList
        name="comment"
        searchLabel={t('specs.sources.add.commentSearch')}
        listLabel={t('specs.sources.add.commentList')}
        query={queries.comment}
        state={{ status: 'ready', items: ownComments.items, more: ownComments.more, problem: null }}
        chosen={values.comment?.id ?? null}
        empty={queries.comment.trim() ? t('specs.sources.add.nothing') : t('specs.sources.add.noComments')}
        fault={fault('comment')}
        onQuery={(comment) => {
          setQueries((q) => ({ ...q, comment }))
          change({ comment: null })
        }}
        onChoose={(id) => change({ comment: ownComments.items.find((c) => c.id === id) ?? null })}
        onRetry={() => undefined}
      />
    ) : null

  return (
    <SettingsDialog
      name="add-source"
      title={t('specs.sources.add.heading')}
      description={t('specs.sources.add.description')}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>
            {t('specs.project.cancel')}
          </SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={busy || undefined} data-add-submit="">
            {busy ? t('specs.sources.add.adding') : t('specs.sources.add.submit')}
          </PrimaryButton>
        </>
      }
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        <AddSourceFields values={values} kinds={kinds} places={places} faults={faults} lists={lists} change={change} />
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}
