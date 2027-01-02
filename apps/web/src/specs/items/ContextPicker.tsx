/**
 * The picker of a work item's Context (WI-3), used by the item's **Add context** and by the views' **Linked to**
 * filter: a kind, words to look for, and the matching targets of the project (`context-targets`, at most 20, the
 * newest first without words) as buttons. Native controls only, so it works with the keyboard alone: Tab reaches the
 * kind, the words and each result; Enter or Space picks one. Results are read again 250 ms after the words change.
 */
import { SPECS_SELECT as SELECT } from '../components/specs-styles'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemContextTarget, WorkItemContextTargetKind } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { CONTEXT_KIND_KEYS, targetWords } from './context-model'

/** Where the picker's results come from (the project's `context-targets`). */
export type ContextTargetSearch = (kind: WorkItemContextTargetKind, q: string) => Promise<readonly WorkItemContextTarget[]>

export const PICKER_DEBOUNCE_MS = 250


export interface ContextPickerViewProps {
  kinds: readonly WorkItemContextTargetKind[]
  kind: WorkItemContextTargetKind
  q: string
  results: readonly WorkItemContextTarget[] | null
  failed: boolean
  /** Targets that cannot be picked again (already in the Context). */
  taken?: ReadonlySet<string>
  busy?: boolean
  label: string
  onKind(kind: WorkItemContextTargetKind): void
  onQ(q: string): void
  onPick(target: WorkItemContextTarget): void
  onRetry(): void
}

export function ContextPickerView(props: ContextPickerViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const results = props.results ?? []
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-context-picker="">
      <legend className="sr-only">{props.label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-kind`} className="flex items-center gap-2 text-label-sm">
          <span className="font-medium">{t('specs.workItems.context.picker.kind')}</span>
          <select id={`${id}-kind`} className={SELECT} value={props.kind} onChange={(e) => props.onKind(e.target.value as WorkItemContextTargetKind)} data-context-picker-kind="">
            {props.kinds.map((k) => (
              <option key={k} value={k}>
                {t(CONTEXT_KIND_KEYS[k])}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`${id}-q`} className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
          <span className="font-medium">{t('specs.workItems.context.picker.search')}</span>
          <input id={`${id}-q`} type="search" className={`${SELECT} w-56 max-w-full`} value={props.q} maxLength={200} onChange={(e) => props.onQ(e.target.value)} data-context-search="" autoComplete="off" />
        </label>
      </div>
      {props.failed ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-label-sm text-destructive">
          {t('specs.workItems.context.picker.failed')}
          <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={props.onRetry}>
            {t('specs.workItems.context.retry')}
          </SecondaryButton>
        </p>
      ) : props.results === null ? (
        <p role="status" className="text-label-sm text-foreground/70" data-answer-waits="">
          {t('specs.workItems.context.picker.loading')}
        </p>
      ) : results.length === 0 ? (
        <p role="status" className="text-label-sm text-foreground/70" data-context-none="">
          {t('specs.workItems.context.picker.none')}
        </p>
      ) : (
        <ul className="flex max-h-64 flex-col overflow-auto rounded-md border border-border" aria-label={t('specs.workItems.context.picker.results')} data-context-results="">
          {results.map((r) => {
            const taken = props.taken?.has(r.id) ?? false
            return (
              <li key={`${r.kind}:${r.id}`} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  className="flex w-full flex-wrap items-baseline gap-x-2 px-2 py-1.5 text-left text-label-sm hover:bg-muted focus-visible:bg-muted aria-disabled:opacity-60"
                  // not `disabled`: what was just picked keeps the focus of whoever picks the next one by keyboard
                  aria-disabled={props.busy || taken || undefined}
                  onClick={() => !props.busy && !taken && props.onPick(r)}
                  data-context-result={r.id}
                >
                  <span className="min-w-0 truncate font-medium">{targetWords(r, t)}</span>
                  {r.organisation && <span className="text-foreground/70">{t('specs.workItems.context.organisationFile')}</span>}
                  {taken && <span className="text-foreground/70">{t('specs.workItems.context.picker.taken')}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </fieldset>
  )
}

/** The picker with its search: the kind and the words read the project's targets again. */
export function ContextPicker({
  kinds,
  search,
  label,
  taken,
  busy,
  onPick,
}: {
  kinds: readonly WorkItemContextTargetKind[]
  search: ContextTargetSearch
  label: string
  taken?: ReadonlySet<string>
  busy?: boolean
  onPick(target: WorkItemContextTarget): void
}) {
  const [kind, setKind] = useState<WorkItemContextTargetKind>(kinds[0] ?? 'document')
  const [q, setQ] = useState('')
  const [results, setResults] = useState<readonly WorkItemContextTarget[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const seq = useRef(0)

  useEffect(() => {
    const mine = (seq.current += 1)
    setFailed(false)
    setResults(null)
    const timer = setTimeout(
      () => {
        search(kind, q.trim()).then(
          (items) => mine === seq.current && setResults(items),
          () => mine === seq.current && setFailed(true),
        )
      },
      q.trim() ? PICKER_DEBOUNCE_MS : 0,
    )
    return () => clearTimeout(timer)
  }, [search, kind, q, attempt])

  return (
    <ContextPickerView
      kinds={kinds}
      kind={kind}
      q={q}
      results={results}
      failed={failed}
      label={label}
      {...(taken ? { taken } : {})}
      {...(busy !== undefined ? { busy } : {})}
      onKind={setKind}
      onQ={setQ}
      onPick={onPick}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  )
}
