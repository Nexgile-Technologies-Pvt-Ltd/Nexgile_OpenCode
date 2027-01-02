/**
 * A set of questions that nobody was sent yet (SCP-6): the form with **Save**, **Send** and **Delete**. Sending stores what
 * is typed first, and says what is missing. When somebody else changed the set meanwhile, nothing is overwritten: the
 * person takes what is stored, or keeps what they typed in view to copy it.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { QuestionSet, QuestionSetList } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { DeleteForGood } from '../components/DeleteForGood'
import { insideQuestionSet } from '../inside'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SpecsProblemNotice } from '../components/parts'
import { useOneAction } from '../hooks/useOneAction'
import { useOrgPeople } from '../hooks/useOrgPeople'
import { useUnsaved } from '../hooks/useUnsaved'
import { SendSetsDialog } from './dialogs'
import { bodyOf, faultsOf, formOf, hasFaults, isChanged, questionSetsProblem, type SetForm } from './model'
import { Heading, SetStateBadge, type SetsClient } from './parts'
import { SetFields, type Place } from './SetFields'

export interface SetEditorProps {
  /** Null: not stored yet. */
  set: QuestionSet | null
  start: SetForm
  around: QuestionSetList
  at: Place
  orgId: string
  projectId: string
  client: SetsClient
  onStored(set: QuestionSet): void
  onSaid(words: string): void
  onSent(): void
  /** Shows what is stored in place of the form. */
  onAgain(): void
  onDeleted(): void
}

export function SetEditor({ set, start, around, at, orgId, projectId, client, onStored, onSaid, onSent, onAgain, onDeleted }: SetEditorProps) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId, projectId }
  const [form, setForm] = useState(start)
  const [tried, setTried] = useState(false)
  const [dialog, setDialog] = useState<'send' | 'delete' | null>(null)
  const members = useOrgPeople(client, orgId)
  const { busy, problem, setProblem, run } = useOneAction((error) => questionSetsProblem(error, form.people))
  const fields = useRef<HTMLDivElement>(null)
  const stored = set ? formOf(set) : null
  const changed = stored === null ? isChanged(form, start) : isChanged(form, stored)
  useUnsaved(changed)
  const faults = faultsOf(form, serverNow())
  const none: typeof faults = { questions: new Map() }

  const wrong = () => {
    setTried(true)
    const isHalf = saysHalfDate(fields.current)
    if (!hasFaults(faults) && !isHalf) return false
    // the first field that something is wrong with, once the page says so
    requestAnimationFrame(() => {
      const field = fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
      field?.focus()
      field?.scrollIntoView({ block: 'center' })
    })
    return true
  }
  /** Stores what is typed; what was stored already is taken as it is. */
  async function store(): Promise<QuestionSet> {
    if (set && !changed) return set
    const body = bodyOf(form)
    const next = set ? await client.call('specs.questionSets.save', { params: { ...params, setId: set.id }, body: { ...body, updatedAt: set.updatedAt } }) : await client.call('specs.questionSets.create', { params, body })
    onStored(next)
    setTried(false)
    return next
  }
  const save = () => {
    onSaid('')
    if (wrong()) return
    void run(async () => {
      await store()
      onSaid(t('specs.questionSets.said.saved'))
    })
  }
  const send = () => {
    onSaid('')
    if (wrong()) return
    void run(async () => {
      await store()
      setDialog('send')
    })
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-5" data-set-editor={set?.state ?? 'new'} data-set-changed={changed}>
      <Heading id={`${id}-title`} title={t(set ? 'specs.questionSets.edit' : 'specs.questionSets.new')} actions={set && <SetStateBadge state={set.state} />}>
        <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.questionSets.editIntro')}</p>
      </Heading>
      {set?.state === 'proposed' && <Notice tone="info">{t('specs.questionSets.byAgent')}</Notice>}
      <div ref={fields}>
        <SetFields form={form} faults={tried ? faults : none} busy={busy} at={at} people={members} around={around} onChange={setForm} />
      </div>
      {tried && hasFaults(faults) && <p role="alert" className="text-label-sm text-destructive" data-set-faults="">{t('specs.questionSets.form.faults')}</p>}
      <SpecsProblemNotice problem={problem} />
      {problem?.stale && (
        <SecondaryButton
          className="w-fit"
          onClick={() => {
            setProblem(null)
            onAgain()
          }}
          data-set-again=""
        >
          {t('specs.questionSets.showStored')}
        </SecondaryButton>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton onClick={send} disabled={busy} aria-disabled={busy} data-set-send-open="">{t('specs.questionSets.send.open')}</PrimaryButton>
        <SecondaryButton onClick={save} disabled={busy} aria-disabled={busy} data-set-save="">{t(busy ? 'specs.questionSets.form.saving' : 'specs.questionSets.form.save')}</SecondaryButton>
        {set && <SecondaryButton onClick={() => setDialog('delete')} disabled={busy} data-set-delete="">{t('specs.questionSets.remove.open')}</SecondaryButton>}
      </div>
      {dialog === 'send' && set && (
        <SendSetsDialog
          sets={[set]}
          onClose={() => setDialog(null)}
          onSend={async (dueOn) => {
            const sent = await client.call('specs.questionSets.send', { params, body: { sets: [{ id: set.id, updatedAt: set.updatedAt }], ...(dueOn ? { dueOn } : {}) } })
            onSaid(t('specs.questionSets.said.sent', { count: sent.people }))
            setDialog(null)
            onSent()
          }}
        />
      )}
      {dialog === 'delete' && set && (
        <DeleteForGood
          name="delete-question-set"
          row={set}
          read={() => client.call('specs.questionSets.get', { params: { ...params, setId: set.id } })}
          inside={insideQuestionSet}
          title={t('specs.questionSets.remove.title')}
          description={() => t('specs.questionSets.remove.text')}
          confirmLabel={t('specs.questionSets.remove.open')}
          busyLabel={t('specs.questionSets.remove.busy')}
          describe={questionSetsProblem}
          onClose={() => setDialog(null)}
          remove={() => client.call('specs.questionSets.delete', { params: { ...params, setId: set.id } })}
          onDeleted={onDeleted}
        />
      )}
    </section>
  )
}
