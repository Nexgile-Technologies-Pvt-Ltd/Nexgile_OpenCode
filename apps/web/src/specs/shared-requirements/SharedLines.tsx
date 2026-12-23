/**
 * SGN-6: a requirement of another project as the source of the place that has its text: which project, which version, and
 * once a newer one is there or it was withdrawn, what is new and what can be answered. The Sources tab of a document and
 * the page of the sources to check show the same lines, each with its own way to the suggestion that waits.
 *
 * - **Suggest the new text** / **Suggest taking it out** make a suggestion of this person's; the text changes when somebody
 *   accepts it.
 * - **The text here says it** / **Keep it here** close the entry and change no text.
 * - **Different on purpose** asks for the reason, which the project that shares the requirement reads.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SHARED_REQUIREMENT_LIMITS as L, type RequirementSource, type RequirementSourceShared, type SharedAnswer } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { describedBy, Field } from '../parity/parts'
import { sharedRequirementsPath } from '../paths'
import { sharedActions, sharedProblem, type SharedAction, type SharedProblem, type Words } from './model'
import { TextChanges, UseState } from './parts'
import { sharedToCheck } from './to-check'

const ACTION_KEYS: Record<Exclude<SharedAction, 'confirm'>, string> = {
  show: 'specs.shared.answer.show',
  suggest: 'specs.shared.answer.suggest',
  different: 'specs.shared.answer.different',
  remove: 'specs.shared.answer.remove',
}
const actionKey = (action: SharedAction, { state }: Pick<RequirementSourceShared, 'state'>) => (action !== 'confirm' ? ACTION_KEYS[action] : state === 'withdrawn' ? 'specs.shared.answer.keep' : 'specs.shared.answer.taken')

/** What came of an answer. `source`: as it is now, where the answer has it; `suggestionId`: a suggestion waits in the document. */
export interface SharedOutcome {
  words: Words
  source: RequirementSource | null
  suggestionId: string | null
  /** Nothing is left to decide here. */
  isDecided: boolean
}

export interface SharedAnswering {
  client: SpecsClient
  orgId: string
  documentId: string
  maySuggest: boolean
  mayConfirm: boolean
  /** Shows the suggestion that waits, from the button that was pressed. */
  onShow(suggestionId: string): void
  onDone(outcome: SharedOutcome): void
  /** Somebody else was first, or a newer version came: what is shown is read again. */
  onStale(): void
}

export interface SharedLinesProps {
  source: RequirementSource & { shared: RequirementSourceShared }
  orgSlug: string | null
  /** The switch `specs.shared_requirements`; off, nothing is asked and nothing links there. */
  isOn: boolean
  /** Null where nothing can be answered: a version, a suggestion that waits. */
  answering: SharedAnswering | null
}

export function SharedLines({ source, orgSlug, isOn, answering }: SharedLinesProps) {
  const { t } = useTranslation()
  const { shared } = source
  const { project, now, different, state } = shared
  const day = shared.changedAt ? formatDate(shared.changedAt) : ''
  const link = isOn && orgSlug !== null && project.id !== null && shared.sharedId !== null ? sharedRequirementsPath(orgSlug, project.key, shared.sharedId) : null
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-shared-source={state}>
      <p className="wrap-anywhere">{t('specs.shared.source.from', { project: project.name, version: shared.version })}</p>
      {state !== 'same' && <UseState state={state} />}
      {now && <p className="font-medium wrap-anywhere">{t('specs.shared.source.newer', { version: now.version, date: day })}</p>}
      {now?.note && <p className="wrap-anywhere" dir="auto" data-shared-note="">{t('specs.shared.source.note', { note: now.note })}</p>}
      {now && <TextChanges changes={now.changes} isNarrow />}
      {state === 'withdrawn' && <p className="font-medium wrap-anywhere">{t('specs.shared.source.withdrawn', { date: day })}</p>}
      {(state === 'withdrawn' || state === 'kept') && shared.withdrawnNote && <p className="wrap-anywhere" dir="auto" data-shared-note="">{t('specs.shared.source.note', { note: shared.withdrawnNote })}</p>}
      {state === 'kept' && <p>{t('specs.shared.source.kept', { date: day })}</p>}
      {different && (
        <p className="text-foreground/70 wrap-anywhere" data-shared-different="">
          {t(state === 'different' ? 'specs.shared.source.different' : 'specs.shared.source.wasDifferent', { reason: different.reason, name: different.by ?? t('specs.members.unnamed'), date: formatDate(different.at) })}
        </p>
      )}
      {isOn && answering && <SharedAnswers source={source} {...answering} />}
      {link && <ShellLink href={link} className="w-fit rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-shared-open="">{t('specs.shared.source.open', { project: project.key })}</ShellLink>}
    </div>
  )
}

/** The buttons of a place that waits for a decision. */
export function SharedAnswers({ source, client, orgId, documentId, maySuggest, mayConfirm, onShow, onDone, onStale }: Pick<SharedLinesProps, 'source'> & SharedAnswering) {
  const { t } = useTranslation()
  const { shared } = source
  const name = source.name ?? shared.title
  const [busy, setBusy] = useState<SharedAction | null>(null)
  const [problem, setProblem] = useState<SharedProblem | null>(null)
  const [isAsking, setIsAsking] = useState(false)
  const running = useRef(false)
  const actions = sharedActions(shared, { suggest: maySuggest, confirm: mayConfirm })
  const params = { orgId, documentId, sourceId: source.id }

  /** One request at a time. */
  async function send(action: SharedAction, request: () => Promise<SharedOutcome>) {
    if (running.current) return
    running.current = true
    setBusy(action)
    setProblem(null)
    try {
      const outcome = await request()
      setIsAsking(false)
      onDone(outcome)
    } catch (error) {
      const found = sharedProblem(error)
      setProblem(found)
      if (found.stale) onStale()
    } finally {
      running.current = false
      setBusy(null)
    }
  }
  const answer = async (said: SharedAnswer, reason?: string): Promise<SharedOutcome> => {
    const { state, suggestionId } = await client.call('specs.shared.answer', { params, body: { answer: said, changedAt: shared.changedAt, ...(reason ? { reason } : {}) } })
    if (said === 'different') return { words: { key: 'specs.shared.done.different' }, source: null, suggestionId: null, isDecided: true }
    // the text had the new words already
    if (suggestionId === null) return { words: { key: 'specs.shared.done.taken' }, source: null, suggestionId: null, isDecided: state === 'same' }
    return { words: { key: said === 'remove' ? 'specs.shared.done.removal' : 'specs.shared.done.suggested' }, source: null, suggestionId, isDecided: false }
  }
  const confirm = async (): Promise<SharedOutcome> => ({
    words: { key: shared.state === 'withdrawn' ? 'specs.shared.done.kept' : 'specs.shared.done.taken' },
    source: await client.call('specs.sources.confirm', { params, body: { changedAt: shared.changedAt! } }),
    suggestionId: null,
    isDecided: true,
  })
  const run = (action: SharedAction) => {
    if (action === 'show') return onShow(shared.suggestionId!)
    if (action === 'different') return setIsAsking(true)
    void send(action, action === 'confirm' ? confirm : () => answer(action))
  }

  if (actions.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-shared-answers="">
      {sharedToCheck(source) && shared.suggestionId && <p>{t('specs.shared.source.suggested')}</p>}
      <div className="flex min-w-0 flex-wrap gap-2">
        {actions.map((action) => (
          <SecondaryButton key={action} className="min-h-8 px-3 text-label-sm" disabled={busy !== null} aria-disabled={busy !== null} aria-label={t('specs.shared.answer.of', { action: t(actionKey(action, shared)), name })} onClick={() => run(action)} data-shared-action={action}>
            {t(busy === action ? 'specs.shared.answer.busy' : actionKey(action, shared))}
          </SecondaryButton>
        ))}
      </div>
      {!isAsking && <SpecsProblemNotice problem={problem} />}
      {isAsking && (
        <DifferentDialog
          name={name}
          busy={busy !== null}
          problem={problem}
          onClose={() => {
            setIsAsking(false)
            setProblem(null)
          }}
          onSay={(reason) => void send('different', () => answer('different', reason))}
        />
      )}
    </div>
  )
}

export function DifferentDialog({ name, busy, problem, onClose, onSay }: { name: string; busy: boolean; problem: SharedProblem | null; onClose(): void; onSay(reason: string): void }) {
  const { t } = useTranslation()
  const id = `${useId()}-reason`
  const [reason, setReason] = useState('')
  const [isTouched, setIsTouched] = useState(false)
  const used = [...reason.trim()].length
  const fault = used > L.reasonChars ? t('specs.shared.different.tooLong', { used, max: L.reasonChars }) : isTouched && used === 0 ? t('specs.shared.different.missing') : null
  return (
    <SettingsDialog
      name="shared-different"
      title={t('specs.shared.different.title')}
      description={
        <>
          <p className="wrap-anywhere" dir="auto">{name}</p>
          <p>{t('specs.shared.different.text')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setIsTouched(true)
        if (used === 0 || used > L.reasonChars) return document.getElementById(id)?.focus()
        onSay(reason.trim())
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-shared-say-different="">{t(busy ? 'specs.shared.answer.busy' : 'specs.shared.different.confirm')}</PrimaryButton>
        </>
      }
    >
      <Field id={id} label={t('specs.shared.different.reason')} hint={t('specs.shared.different.hint')} fault={fault}>
        <textarea
          id={id}
          rows={3}
          autoFocus
          dir="auto"
          value={reason}
          disabled={busy}
          maxLength={L.reasonChars + 100}
          aria-required="true"
          aria-invalid={fault ? true : undefined}
          aria-describedby={describedBy(id, true, fault !== null)}
          onChange={(event) => setReason(event.target.value)}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${fault ? 'border-destructive' : 'border-border'}`}
          data-shared-reason=""
        />
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
