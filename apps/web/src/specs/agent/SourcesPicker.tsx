/**
 * GRN-6.2: "Use these sources" in the Draft and Refine box (sources.ts): the picked sources as chips, each with a
 * button that takes it away, a search field, and the sources found as checkboxes (a fieldset, so a keyboard and a
 * screen reader reach each one as a checkbox with its name and where it is from). At most 20: once 20 are picked, the
 * others are disabled and the hint says why. The list is read again as the person types (a pause of 250 ms; an older
 * answer never replaces a newer one; a list that fails leaves the others, and the picker says what it shows may be
 * incomplete). Enter in the search field does not send the box.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { FOUND_MORE } from '../components/FoundMore'
import { loadPickableSources, sourceKey, SOURCES_MAX, type PickableSource, type PickableSources } from './sources'

export interface SourcesPickerViewProps {
  picked: readonly PickableSource[]
  query: string
  options: readonly PickableSource[]
  status: 'loading' | 'ready' | 'failed'
  /** A list failed and the others answered: what is shown may not be all. */
  incomplete?: boolean
  /** More fit than are listed. */
  isMore?: boolean
  disabled?: boolean
  onQuery(query: string): void
  onToggle(source: PickableSource): void
}

export function SourcesPickerView(props: SourcesPickerViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const full = props.picked.length >= SOURCES_MAX
  const pickedKeys = new Set(props.picked.map(sourceKey))
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-2" aria-describedby={`${id}-hint`} data-agent-sources="">
      <legend className="px-1 text-label-sm font-medium">{t('specs.agent.sources.legend')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70" data-agent-sources-hint="">
        {full ? t('specs.agent.sources.full', { max: SOURCES_MAX }) : t('specs.agent.sources.hint', { max: SOURCES_MAX })}
      </p>
      {props.picked.length > 0 && (
        <ul className="flex flex-wrap gap-1" aria-label={t('specs.agent.sources.pickedLabel', { count: props.picked.length })} data-agent-sources-picked={props.picked.length}>
          {props.picked.map((p) => (
            <li key={sourceKey(p)} className="flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-foreground/5 py-0.5 pl-2 pr-0.5 text-label-sm" data-agent-source-chip={sourceKey(p)}>
              <span className="min-w-0 break-words">{p.label}</span>
              <button
                type="button"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-label={t('specs.agent.sources.remove', { name: p.label })}
                disabled={props.disabled}
                onClick={() => props.onToggle(p)}
                data-agent-source-remove={sourceKey(p)}
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor={`${id}-search`} className="text-label-sm">
        {t('specs.agent.sources.searchLabel')}
      </label>
      <input
        id={`${id}-search`}
        type="search"
        value={props.query}
        maxLength={200}
        onChange={(e) => props.onQuery(e.target.value)}
        // Enter searches; it does not send the box (which would start the job before the person picked anything)
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault()
        }}
        className="h-7 min-w-0 rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-agent-sources-search=""
      />
      <div role="status" aria-live="polite" className="text-label-sm text-foreground/70" data-agent-sources-status={props.status}>
        {props.status === 'loading'
          ? t('specs.agent.sources.loading')
          : props.status === 'failed'
            ? t('specs.agent.sources.failed')
            : [props.incomplete ? t('specs.agent.sources.incomplete') : '', props.options.length === 0 ? t(props.query.trim() ? 'specs.agent.sources.noMatch' : 'specs.agent.sources.none') : props.isMore ? t(FOUND_MORE, { count: props.options.length }) : ''].filter(Boolean).join(' ')}
      </div>
      {props.options.length > 0 && (
        <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto" data-agent-sources-options={props.options.length}>
          {props.options.map((o) => {
            const key = sourceKey(o)
            const checked = pickedKeys.has(key)
            return (
              <li key={key}>
                <label className="flex min-w-0 items-start gap-1.5 rounded px-1 py-0.5 text-label-sm hover:bg-foreground/5">
                  <input type="checkbox" className="mt-0.5 shrink-0" checked={checked} disabled={props.disabled || (full && !checked)} onChange={() => props.onToggle(o)} data-agent-source-option={key} />
                  <span className="min-w-0 break-words">
                    {o.label} <span className="text-foreground/65">· {t(o.originKey)}</span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
    </fieldset>
  )
}

/** How long typing pauses before the list is read again. */
export const SEARCH_PAUSE_MS = 250

export function SourcesPicker({ client, orgId, projectId, documentId, picked, disabled, onToggle }: { client: Pick<PlatformClient, 'call'>; orgId: string; projectId: string; documentId: string; picked: readonly PickableSource[]; disabled?: boolean; onToggle(source: PickableSource): void }) {
  const [query, setQuery] = useState('')
  // the last answer, with the search it answers: while it is not this search's, the picker is loading (and keeps the
  // options it had); the effect's clean-up drops an answer to an older search, which never replaces a newer one
  const [answer, setAnswer] = useState<{ query: string; status: 'ready' | 'failed'; found: PickableSources } | null>(null)
  useEffect(() => {
    let current = true
    const timer = setTimeout(
      () => {
        loadPickableSources(client, { orgId, projectId, documentId }, query)
          .then((found) => {
            if (current) setAnswer({ query, status: 'ready', found })
          })
          .catch(() => {
            if (current) setAnswer({ query, status: 'failed', found: { items: [], incomplete: false, isMore: false } })
          })
      },
      query ? SEARCH_PAUSE_MS : 0,
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [client, documentId, orgId, projectId, query])
  const status = answer?.query === query ? answer.status : 'loading'
  return (
    <SourcesPickerView
      picked={picked}
      query={query}
      options={answer?.found.items ?? []}
      status={status}
      incomplete={status === 'ready' && answer!.found.incomplete}
      isMore={status === 'ready' && answer!.found.isMore}
      {...(disabled ? { disabled } : {})}
      onQuery={setQuery}
      onToggle={onToggle}
    />
  )
}
