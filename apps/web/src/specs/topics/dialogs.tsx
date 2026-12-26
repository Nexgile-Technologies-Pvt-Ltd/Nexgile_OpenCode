/** The dialogs of a project's topics (SCP-12): which kinds of system the project is, and why a topic does not matter in it. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TOPIC_LIMITS, type ProjectTopic } from '@nexgile/platform-client'
import { QUALITY_SYSTEMS, type QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { SYSTEM_KEYS } from '../quality/labels'
import { oneLine, sameSystems, topicsProblem, type TopicsProblem } from './model'

/** One request at a time, and its refusal; the dialog closes with the page's answer to it. */
function useSave(onStale?: () => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<TopicsProblem | null>(null)
  const running = useRef(false)
  const save = async (run: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await run()
    } catch (error) {
      const what = topicsProblem(error)
      setProblem(what)
      setBusy(false)
      if (what.stale) onStale?.()
    } finally {
      running.current = false
    }
  }
  return { busy, problem, save }
}

export function SystemChoices({ value, disabled, invalid, describedBy, legend, onChange }: { value: readonly QualitySystem[]; disabled: boolean; invalid?: boolean; describedBy?: string | undefined; legend: string; onChange(systems: QualitySystem[]): void }) {
  const { t } = useTranslation()
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={describedBy}>
      <legend className="mb-1.5 text-label-sm font-medium">{legend}</legend>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {QUALITY_SYSTEMS.map((system) => (
          <label key={system} className="flex min-w-0 items-center gap-2 text-label-sm">
            <input type="checkbox" checked={value.includes(system)} disabled={disabled} aria-invalid={invalid || undefined} onChange={(event) => onChange(QUALITY_SYSTEMS.filter((s) => (s === system ? event.target.checked : value.includes(s))))} className="size-4 shrink-0 accent-accent-solid" data-topic-system={system} />
            <span className="min-w-0 wrap-anywhere">{t(SYSTEM_KEYS[system])}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function SystemsDialog({ systems, isChosen, onSave, onClose }: { systems: readonly QualitySystem[]; isChosen: boolean; onSave(systems: QualitySystem[], before: QualitySystem[]): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const [before] = useState([...systems])
  const [value, setValue] = useState<QualitySystem[]>([...systems])
  const { busy, problem, save } = useSave()
  const nothing = value.length === 0 || (isChosen && sameSystems(value, systems))
  return (
    <SettingsDialog
      name="topic-systems"
      title={t('specs.topics.systems.title')}
      description={<p>{t('specs.topics.systems.intro')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (!nothing) void save(() => onSave(value, before))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || nothing} aria-disabled={busy || nothing} data-topic-systems-save="">{t(busy ? 'specs.topics.saving' : 'specs.topics.save')}</PrimaryButton>
        </>
      }
    >
      <SystemChoices value={value} disabled={busy} legend={t('specs.quality.kindOfSystem')} onChange={setValue} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function ExcludeDialog({ topic, onSave, onStale, onClose }: { topic: ProjectTopic; onSave(reason: string): Promise<void>; onStale(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  // what the agent thinks is a start: the person's word is what counts
  const [reason, setReason] = useState(() => (topic.state === 'to_confirm' ? oneLine(topic.found?.note ?? '').slice(0, TOPIC_LIMITS.reasonChars) : ''))
  const [tried, setTried] = useState(false)
  const { busy, problem, save } = useSave(onStale)
  const field = useRef<HTMLTextAreaElement>(null)
  const words = oneLine(reason)
  const max = TOPIC_LIMITS.reasonChars
  const fault = words.length > max ? 'specs.topics.exclude.tooLong' : tried && words === '' ? 'specs.topics.exclude.empty' : null
  return (
    <SettingsDialog
      name="topic-exclude"
      title={t('specs.topics.exclude.title', { topic: topic.name })}
      description={
        <>
          <p className="wrap-anywhere">{topic.question}</p>
          <p>{t('specs.topics.exclude.intro')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (words === '' || words.length > max) return field.current?.focus()
        void save(() => onSave(words))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-topic-exclude-save="">{t(busy ? 'specs.topics.saving' : 'specs.topics.action.exclude')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.topics.exclude.reason')}</label>
        <textarea ref={field} id={`${id}-reason`} rows={3} autoFocus dir="auto" value={reason} disabled={busy} aria-invalid={fault ? true : undefined} aria-describedby={`${id}-hint`} onChange={(event) => setReason(event.target.value)} className={`${SPECS_FIELD} py-2`} data-topic-reason="" />
        <p id={`${id}-hint`} role={fault ? 'alert' : undefined} className={`text-label-sm ${fault ? 'text-destructive' : 'text-foreground/70'}`}>{t(fault ?? 'specs.topics.exclude.hint', { max, used: words.length })}</p>
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
