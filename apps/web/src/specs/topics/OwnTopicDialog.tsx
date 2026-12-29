/** Add or change a topic of the organisation's own (SCP-12): its question, two answers as examples, and the kinds of system it matters for. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, TOPIC_LIMITS as L, type OwnTopic, type PlatformClient } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useLiveForm } from '../edit-version'
import { SYSTEM_KEYS } from '../quality/labels'
import { SystemChoices } from './dialogs'
import { formOf, topicOf, topicsProblem, type OwnTopicField, type OwnTopicForm, type TopicsProblem } from './model'

export interface OwnTopicDialogProps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  /** Null: a new one. */
  topic: OwnTopic | null
  /** Somebody deleted it while the form was open. */
  isGone?: boolean
  onSaved(saved: OwnTopic): void
  /** Somebody changed or deleted it meanwhile: the page reads the list again. */
  onStale(): void
  onClose(): void
}

export function OwnTopicDialog({ client, orgId, topic, isGone = false, onSaved, onStale, onClose }: OwnTopicDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { values: form, set: patch, theirs } = useLiveForm<OwnTopic | null, OwnTopicForm>(topic, (row) => formOf(row?.topic ?? null))
  const [tried, setTried] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<TopicsProblem | null>(null)
  const running = useRef(false)
  const request = useRef(createIdempotencyKey())
  const area = useRef<HTMLDivElement>(null)
  const { topic: made, faults } = topicOf(form)
  const same = JSON.stringify(form) === JSON.stringify(formOf(topic?.topic ?? null))
  const faultOf = (field: OwnTopicField) => (tried > 0 ? faults[field] : undefined)

  useEffect(() => {
    if (tried > 0) area.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [tried])

  async function save() {
    if (running.current || isGone) return
    if (Object.keys(faults).length > 0) return setTried((n) => n + 1)
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onSaved(
        topic
          ? await client.call('specs.ownTopics.put', { params: { orgId, topicId: topic.id }, body: { topic: made, revision: topic.revision } })
          : await client.call('specs.ownTopics.create', { params: { orgId }, body: { topic: made } }, { idempotencyKey: request.current }),
      )
    } catch (error) {
      const what = topicsProblem(error)
      // a request that was refused is over: the next press is a new one
      if (!what.retryable) request.current = createIdempotencyKey()
      // (the form keeps its words: the person may want them for the topic as it is now)
      setProblem(what.stale ? CHANGED_MEANWHILE : what)
      setBusy(false)
      if (what.stale) onStale()
    } finally {
      running.current = false
    }
  }

  const field = (name: OwnTopicField, label: string, value: string, onChange: (value: string) => void, { rows = 1, hint }: { rows?: number; hint?: string } = {}) => {
    const fault = faultOf(name)
    const props = {
      id: `${id}-${name}`,
      value,
      disabled: busy,
      dir: 'auto' as const,
      'aria-invalid': fault ? (true as const) : undefined,
      'aria-describedby': [fault ? `${id}-${name}-fault` : '', hint ? `${id}-${name}-hint` : ''].filter(Boolean).join(' ') || undefined,
      'data-own-topic-field': name,
    }
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={props.id} className="text-label-sm font-medium">{label}</label>
        {rows === 1 ? <input {...props} autoComplete="off" onChange={(event) => onChange(event.target.value)} className={SPECS_FIELD} /> : <textarea {...props} rows={rows} onChange={(event) => onChange(event.target.value)} className={`${SPECS_FIELD} py-2`} />}
        {fault && <p id={`${id}-${name}-fault`} role="alert" className="text-label-sm text-destructive">{t(fault.key, fault.values)}</p>}
        {hint && <p id={`${id}-${name}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
      </div>
    )
  }
  const noSystem = faultOf('systems')

  return (
    <SettingsDialog
      name="own-topic"
      wide="lg"
      scrollBody
      busy={busy}
      title={topic ? t('specs.topics.own.changeTitle', { name: topic.topic.name }) : t('specs.topics.own.addTitle')}
      description={<p>{t('specs.topics.own.dialogIntro')}</p>}
      onClose={onClose}
      onSubmit={() => {
        if (!same || !topic) void save()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || isGone || (same && topic !== null)} aria-disabled={busy || isGone || (same && topic !== null)} data-own-topic-save="">{t(busy ? 'specs.topics.saving' : 'specs.topics.save')}</PrimaryButton>
        </>
      }
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        <SpecsProblemNotice problem={isGone ? { key: 'specs.topics.own.gone' } : problem} />
        {!isGone && (
          <BothChanged
            fields={[
              theirs.name !== undefined && [t('specs.topics.own.name'), theirs.name],
              theirs.question !== undefined && [t('specs.topics.own.question'), theirs.question],
              theirs.examples !== undefined && [t('specs.topics.own.examples'), theirs.examples.join('\n')],
              theirs.systems !== undefined && [t('specs.topics.own.systems'), formatList(theirs.systems.map((s) => t(SYSTEM_KEYS[s])))],
              theirs.words !== undefined && [t('specs.topics.own.words'), theirs.words],
            ]}
          />
        )}
        {field('name', t('specs.topics.own.name'), form.name, (name) => patch({ name }))}
        {field('question', t('specs.topics.own.question'), form.question, (question) => patch({ question }), { rows: 2, hint: t('specs.topics.own.questionHint') })}
        {field('example0', t('specs.topics.own.example', { n: 1 }), form.examples[0], (value) => patch({ examples: [value, form.examples[1]] }), { rows: 2 })}
        {field('example1', t('specs.topics.own.example', { n: 2 }), form.examples[1], (value) => patch({ examples: [form.examples[0], value] }), { rows: 2, hint: t('specs.topics.own.exampleHint') })}
        <div className="flex min-w-0 flex-col gap-1">
          <SystemChoices value={form.systems} disabled={busy} invalid={noSystem !== undefined} describedBy={noSystem ? `${id}-systems-fault` : undefined} legend={t('specs.topics.own.systems')} onChange={(systems) => patch({ systems })} />
          {noSystem && <p id={`${id}-systems-fault`} role="alert" className="text-label-sm text-destructive">{t(noSystem.key)}</p>}
        </div>
        {field('words', t('specs.topics.own.words'), form.words, (words) => patch({ words }), { rows: 3, hint: t('specs.topics.own.wordsHint', { max: L.words }) })}
      </div>
    </SettingsDialog>
  )
}
