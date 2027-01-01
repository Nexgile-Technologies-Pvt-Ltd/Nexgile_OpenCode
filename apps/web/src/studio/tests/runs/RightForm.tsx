/** What would have been right in a real run (EVA-6): another result, something else that is done, or in a person's own words. It begins with what came out, so only what is not right is changed. */
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { isAsItCame, type EndOfRun } from '@nexgile/agent-spec/make-tests'
import type { StudioTestCase } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { reasonOf } from '../../../shell/errors'
import type { StudioClient } from '../../home-store'
import { focusLater, usePress, type TakeFocus } from '../../meanwhile'
import { useOnce } from '../../once'
import { isGroup, isText, keepUnsent, unsentOf } from '../../unsent'
import { FIELD, LABEL, Refused, ValueField } from '../parts'
import { testsProblem } from '../problems'
import type { Fields } from '../values'
import { actionOf, cameOf, type Choices, type Draft, type DraftAction, draftOf, endOfDraft, fieldsOfAction, isDraft, resultsOf, resultWord, wrongIn } from './end'

/** What somebody wrote about a run and did not send. */
export interface UnsentRight { /** Of the case they wrote it about. */ revision: number; draft: Draft; note: string }
export const isUnsentRight = (kept: unknown): kept is UnsentRight => isGroup(kept) && typeof kept.revision === 'number' && isText(kept.note) && isDraft(kept.draft)

interface RightFormProps {
  client: StudioClient
  params: { orgId: string; projectId: string; setId: string }
  one: StudioTestCase
  choices: Choices | undefined
  /** Where unsent words about this run stay. */
  place: string
  describedBy: string
  /** Of the press that opened the form. Null: it stands there since the page was opened. */
  focus: TakeFocus | null
  onClose(): void
  onDecided(one: StudioTestCase, focus: TakeFocus): void
  onOutdated(focus: TakeFocus): void
}

export function RightForm({ client, params, one, choices, place, describedBy, focus, onClose, onDecided, onOutdated }: RightFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const came = cameOf(one)
  const [written, setWritten] = useState<UnsentRight>(() => unsentOf(place, isUnsentRight) ?? { revision: one.revision, draft: draftOf((one.right ?? came) as EndOfRun, choices), note: one.note })
  const { draft, note } = written
  const write = (next: Partial<UnsentRight>) => {
    const now = { ...written, ...next, revision: one.revision }
    setWritten(now)
    keepUnsent(place, now)
  }
  const edit = (next: Partial<Draft>) => write({ draft: { ...draft, ...next } })
  const change = (at: number, next: Partial<DraftAction>) => edit({ actions: draft.actions.map((action, index) => (index === at ? { ...action, ...next } : action)) })
  const first = useRef<HTMLSelectElement>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    focus?.(first.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the form opens
  }, [])
  const once = useOnce()
  const press = usePress(testsProblem)
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const wrong = wrongIn(draft, choices, came)
  /** Nothing is different from what came out: then it was right, or nobody has said yet what would have been. */
  const isSame = wrong.length === 0 && isAsItCame(came, endOfDraft(draft, choices, came))
  const isWrong = (at: string) => isTouched && wrong.includes(at)

  const save = async () => {
    setTouched(true)
    if (busy) return
    if (wrong.length > 0) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    if (isSame) return
    const now = press()
    const body = { revision: one.revision, note, who: 'other' as const, right: endOfDraft(draft, choices, came) as Fields }
    setBusy(true)
    setError(null)
    try {
      const decided = await once(body, (idempotencyKey) => client.call('studio.tests.decide', { params: { ...params, caseId: one.id }, body }, { idempotencyKey }))
      keepUnsent(place, null)
      onDecided(decided, now.focus)
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
      if (['changed', 'is_a_file'].includes(reasonOf(caught) ?? '')) onOutdated(now.focus)
    }
  }
  const close = () => {
    keepUnsent(place, null)
    onClose()
  }
  const keys = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || busy) return
    event.stopPropagation()
    close()
  }
  const remove = (at: number) => {
    const next = focusLater()
    edit({ actions: draft.actions.filter((_, index) => index !== at) })
    // its button is gone
    requestAnimationFrame(() => next(form.current?.querySelector<HTMLElement>('[data-add-action]')))
  }
  const notNamed = choices?.actions ?? []
  return (
    <form ref={form} noValidate onSubmit={(event) => { event.preventDefault(); void save() }} onKeyDown={keys} aria-describedby={describedBy} aria-label={t('studio.tests.runs.right.title')} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-3" data-right-form="">
      <h3 className="font-semibold">{t('studio.tests.runs.right.title')}</h3>
      {written.revision !== one.revision && <Notice tone="info"><span data-written-before="">{t('studio.tests.decide.older')}</span></Notice>}
      <div className="flex min-w-0 flex-col gap-1 sm:max-w-80">
        <label htmlFor={`${id}-result`} className={LABEL}>{t('studio.tests.runs.right.result')}</label>
        <select ref={first} id={`${id}-result`} value={draft.result} disabled={busy} onChange={(event) => edit({ result: event.target.value })} className={`${FIELD} h-9 w-full`} data-right-result="">
          {resultsOf(choices, came).map((value) => <option key={value} value={value}>{resultWord(t, value)}</option>)}
        </select>
      </div>
      {draft.actions.map((action, at) => {
        const { title } = actionOf(choices, action.action)
        return (
          <fieldset key={at} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-right-action={action.action}>
            <legend dir="auto" className="px-1 text-label-sm font-medium wrap-anywhere">{title}</legend>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-${at}-times`} className={LABEL}>{t('studio.tests.runs.right.times')}</label>
                <input
                  id={`${id}-${at}-times`} inputMode="numeric" value={action.times} disabled={busy} onChange={(event) => change(at, { times: event.target.value })} aria-invalid={isWrong(`${at}.times`) || undefined}
                  aria-describedby={isWrong(`${at}.times`) ? `${id}-${at}-times-wrong` : undefined} className={`${FIELD} h-9 w-full`} data-right-times=""
                />
                {isWrong(`${at}.times`) && <p id={`${id}-${at}-times-wrong`} className="text-label-sm text-destructive">{t('studio.tests.runs.right.timesWrong')}</p>}
              </div>
              {fieldsOfAction(choices, action, came).map((field) => (
                <ValueField
                  key={field.id} id={`${id}-${at}-${field.id}`} field={field} label={field.title} value={action.typed[field.id] ?? ''} disabled={busy} isWrong={isWrong(`${at}.${field.id}`)}
                  onChange={(value) => change(at, { typed: { ...action.typed, [field.id]: value } })}
                />
              ))}
            </div>
            <button type="button" onClick={() => remove(at)} disabled={busy} className="inline-flex w-fit items-center gap-1.5 rounded-md py-1 text-label-sm font-medium text-secondary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent" data-remove-action="">
              <Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('studio.tests.runs.right.remove')}<span className="sr-only">: {title}</span>
            </button>
          </fieldset>
        )
      })}
      {draft.actions.length > 0 && <p className="text-label-sm text-secondary">{t('studio.tests.runs.right.empty')}</p>}
      {notNamed.length > 0 && draft.actions.length < MOST_ACTIONS && (
        <div className="flex min-w-0 flex-col gap-1 sm:max-w-80">
          <label htmlFor={`${id}-add`} className={LABEL}>{t('studio.tests.runs.right.add')}</label>
          <select
            id={`${id}-add`} value="" disabled={busy} className={`${FIELD} h-9 w-full`} data-add-action=""
            onChange={(event) => { if (event.target.value !== '') edit({ actions: [...draft.actions, { action: event.target.value, times: '1', typed: {} }] }) }}
          >
            <option value="">{t('studio.tests.value.choose')}</option>
            {notNamed.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}
          </select>
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-text`} className={LABEL}>{t('studio.tests.runs.right.text')}</label>
        <textarea id={`${id}-text`} dir="auto" rows={2} maxLength={MOST_TEXT} value={draft.text} disabled={busy} onChange={(event) => edit({ text: event.target.value })} aria-describedby={`${id}-text-hint`} className={`${FIELD} py-1.5`} data-right-text="" />
        <p id={`${id}-text-hint`} className="text-label-sm text-secondary">{t('studio.tests.runs.right.textHint')}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('studio.tests.decide.note')}</label>
        <textarea id={`${id}-note`} dir="auto" rows={2} maxLength={1_000} value={note} disabled={busy} onChange={(event) => write({ note: event.target.value })} className={`${FIELD} py-1.5`} data-decide-note="" />
      </div>
      {isTouched && isSame && <p role="alert" className="text-label-sm text-destructive" data-right-same="">{t('studio.tests.runs.right.same')}</p>}
      <Refused error={error} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-save-right="">{t('studio.tests.runs.right.save')}</PrimaryButton>
        <SecondaryButton onClick={close} disabled={busy} data-right-later="">{t(one.right ? 'common.cancel' : 'studio.tests.runs.right.later')}</SecondaryButton>
      </div>
    </form>
  )
}
/** As the format of a test has them. */
const MOST_ACTIONS = 100
const MOST_TEXT = 1_000
