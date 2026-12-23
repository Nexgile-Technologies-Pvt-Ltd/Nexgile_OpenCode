/**
 * SGN-6: **Insert a shared requirement**. The requirements that other projects of the organisation share and this person may
 * open, those of the project's programme first; the chosen one is shown whole before its text goes into the document, after
 * the last requirement there. Who may not edit the document, or works in Suggesting, makes a suggestion of it.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SHARED_REQUIREMENT_LIMITS as L, type AvailableSharedRequirement, type AvailableSharedRequirements, type InsertedSharedRequirement } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { Field } from '../parity/parts'
import { sharedProblem, type SharedProblem } from './model'
import { SharedText } from './parts'

export const SEARCH_DEBOUNCE_MS = 250

export interface InsertDialogProps {
  orgId: string
  documentId: string
  /** It becomes a suggestion: this person may not edit the document now, or works in Suggesting. */
  isSuggested: boolean
  onClose(): void
  onInserted(answer: InsertedSharedRequirement): void
  client?: SpecsClient
}

/** The requirements to choose from. A radio group: the arrow keys go through it. */
export function AvailableList({ value, chosen, name, onChoose }: { value: AvailableSharedRequirements; chosen: string | null; name: string; onChoose(id: string): void }) {
  const { t } = useTranslation()
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-label-sm font-medium">{t('specs.shared.insert.choose')}</legend>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-shared-available={value.total}>
        {value.items.map((item) => (
          <li key={item.id} className="min-w-0">
            <label className="flex min-w-0 cursor-pointer items-start gap-3 px-3 py-2 text-label-sm hover:bg-foreground/5">
              <input type="radio" className="mt-1 shrink-0 accent-accent" name={name} value={item.id} checked={chosen === item.id} onChange={() => onChoose(item.id)} data-shared-choose={item.requirementId} />
              <span className="flex min-w-0 flex-col">
                <span className="font-medium wrap-anywhere" dir="auto">{t('specs.shared.name', { id: item.requirementId, title: item.title })}</span>
                <span className="text-foreground/70 wrap-anywhere">{t('specs.shared.insert.from', { project: item.project.name, version: item.version })}</span>
                {item.usedAt !== null && <span className="wrap-anywhere" data-shared-used={item.usedAt}>{t('specs.shared.insert.used', { id: item.usedAt })}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {value.total > value.items.length && <p className="text-label-sm text-foreground/70">{t('specs.shared.insert.more', { shown: formatNumber(value.items.length), total: formatNumber(value.total) })}</p>}
    </fieldset>
  )
}

export default function InsertDialog({ orgId, documentId, isSuggested, onClose, onInserted, client = platform }: InsertDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; value: AvailableSharedRequirements } | null>(null)
  const [loadProblem, setLoadProblem] = useState<SharedProblem | null>(null)
  const [round, setRound] = useState(0)
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SharedProblem | null>(null)
  const running = useRef(false)
  const asked = query.trim()

  useEffect(() => {
    let isLive = true
    const timer = setTimeout(() => {
      client.call('specs.shared.available', { params: { orgId, documentId }, query: asked ? { query: asked } : {} }).then(
        (value) => {
          if (!isLive) return
          setFound({ query: asked, value })
          setLoadProblem(null)
        },
        (error: unknown) => isLive && setLoadProblem(sharedProblem(error)),
      )
    }, asked ? SEARCH_DEBOUNCE_MS : 0)
    return () => {
      isLive = false
      clearTimeout(timer)
    }
  }, [asked, client, documentId, orgId, round])

  // what is no longer in the list is not chosen either
  const chosen: AvailableSharedRequirement | null = found?.value.items.find((i) => i.id === chosenId) ?? null

  async function insert() {
    if (!chosen || running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onInserted(await client.call('specs.shared.insert', { params: { orgId, documentId }, body: { sharedId: chosen.id, version: chosen.version, ...(isSuggested ? { asSuggestion: true } : {}) } }))
    } catch (error) {
      const refused = sharedProblem(error)
      setProblem(refused)
      if (refused.stale || refused.gone) setRound((n) => n + 1)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const nothing = found !== null && found.value.items.length === 0
  return (
    <SettingsDialog
      name="insert-shared-requirement"
      title={t('specs.shared.insert.action')}
      description={<p>{t(isSuggested ? 'specs.shared.insert.introSuggested' : 'specs.shared.insert.intro')}</p>}
      wide="lg"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void insert()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !chosen} aria-disabled={busy || !chosen} data-shared-insert="">
            {t(busy ? 'specs.shared.insert.busy' : isSuggested ? 'specs.shared.insert.suggest' : 'specs.shared.insert.confirm')}
          </PrimaryButton>
        </>
      }
    >
      <Field id={`${id}-query`} label={t('specs.shared.insert.search')}>
        <input id={`${id}-query`} type="search" autoFocus value={query} maxLength={L.queryChars} disabled={busy} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} className={SPECS_FIELD} data-shared-query="" />
      </Field>
      <SpecsProblemNotice problem={loadProblem} onRetry={() => setRound((n) => n + 1)} />
      {!found && !loadProblem && <SkeletonRows rows={3} label={t('specs.shared.loading')} />}
      {found && !nothing && <AvailableList value={found.value} chosen={chosenId} name={`${id}-chosen`} onChoose={setChosenId} />}
      <p role="status" className="text-label-sm empty:hidden" data-shared-nothing={nothing ? '' : undefined}>{nothing ? t(found.query ? 'specs.shared.insert.notFound' : 'specs.shared.insert.nothing') : ''}</p>
      {chosen && <SharedText markdown={chosen.text} label={t('specs.shared.insert.text')} />}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
