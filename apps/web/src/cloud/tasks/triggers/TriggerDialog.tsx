/**
 * AUT-2: the form of one trigger, "When …" with its place and its filters, and **Try it** with the last event that really happened. What a person
 * typed stays while a save fails or somebody else changed the trigger meanwhile: then the form says so, and the next save goes from what holds now.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isRepositoryEventType, type ShownTaskTrigger, type TaskTriggerTried, type TaskTriggerType, type TriggerSystem } from '@nexgile/platform-client'
import { Button } from '@/components/ui/button'
import { codeOf } from '../../../shell/errors'
import { FormDialog, useChange } from '../parts'
import type { TaskPageStore } from '../task-page'
import { draftOf, fieldsOf, hasFilters, newDraft, refusedFields, rulesOf, settled, triggerOf, withSystem, withTyped, withValue, type Draft } from './trigger-form'
import type { KeptForm } from './kept-form'
import { TriggerField, type Asks } from './TriggerFields'
import { Tried } from './TriedPart'
import { triggerName } from './trigger-words'

export interface TriggerDialogProps extends Asks {
  store: TaskPageStore
  /** The one that is changed, or the kind of a new one. */
  of: { trigger: ShownTaskTrigger } | { type: TaskTriggerType; system?: TriggerSystem }
  /** What was filled in before the page was loaded anew. */
  kept?: KeptForm | null
  /** Keeps what is filled in, for that. */
  keep(form: KeptForm): void
  forget(): void
  onClose(): void
  onSaved(): void
}

export function TriggerDialog({ client, place, store, of, kept = null, keep, forget, onClose, onSaved }: TriggerDialogProps) {
  const { t } = useTranslation()
  const before = 'trigger' in of ? of.trigger : null
  const type = 'trigger' in of ? of.trigger.type : of.type
  const [draft, setDraft] = useState<Draft>(() => kept?.draft ?? (before?.trigger ? ofHost(draftOf(before.trigger), before.source?.system) : startOf(type, 'trigger' in of ? undefined : of.system)))
  const [names, setNames] = useState<Readonly<Record<string, string>>>(() => ({ ...namesOf(before), ...kept?.names }))
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({})
  const [tried, setTried] = useState<TaskTriggerTried | null>(null)
  /** What this form was made from; another one after somebody else saved it. */
  const version = useRef(kept?.of?.version ?? before?.version ?? 0)
  const [first] = useState(draft)
  useEffect(() => {
    if (draft !== first || kept) keep({ of: before && { id: before.id, version: version.current }, draft, names })
  })
  // closed, saved, or another page of the app: nothing waits any more
  const forgets = useRef(forget)
  useEffect(() => () => forgets.current(), [])
  const saving = useChange()
  const trying = useChange()
  const form = useRef<HTMLDivElement>(null)

  const change = (name: string, to: (now: Draft) => Draft) => {
    setDraft(to)
    // the rows of a filter move: what was said of one of them holds for none of them any more
    setProblems((now) => Object.fromEntries(Object.entries(now).filter(([one]) => one !== name && !one.startsWith(`${name}.`))))
    // what was tried was another trigger
    setTried(null)
  }
  /** The first field that something is wrong with gets the focus, so that it is seen and read out. */
  const showProblems = (next: Readonly<Record<string, string>>) => {
    setProblems(next)
    const first = fieldsOf(draft).flatMap((field) => Object.keys(next).filter((name) => name === field.name || name.startsWith(`${field.name}.`)))[0]
    if (!first) return
    requestAnimationFrame(() => {
      const field = form.current?.querySelector(`[data-trigger-field="${first}"]`)
      field?.querySelector<HTMLElement>('input, button[data-trigger-option]:not(:disabled), button[data-trigger-choose]')?.focus()
    })
  }
  const checked = () => {
    const now = settled(draft)
    setDraft(now)
    const made = triggerOf(now)
    showProblems(made.problems ?? {})
    return made.trigger
  }
  const onRefused = (error: unknown) => {
    const refused = refusedFields(error, draft)
    if (refused) showProblems(refused)
    if (codeOf(error) === 'stale') {
      void store.refresh().then(() => {
        const now = store.get().overview?.triggers.find((one) => one.id === before?.id)
        if (now) version.current = now.version
      })
    }
  }
  const attempt = () => {
    const trigger = checked()
    if (!trigger) return
    setTried(null)
    void trying.run(async () => setTried(await client.call('tasks.triggers.try', { params: place, body: { trigger } })), onRefused)
  }
  const save = () => {
    const trigger = checked()
    if (!trigger) return
    void saving.run(async () => {
      if (before) await client.call('tasks.triggers.update', { params: { ...place, triggerId: before.id }, body: { version: version.current, trigger } })
      else await client.call('tasks.triggers.add', { params: place, body: { trigger } })
      onSaved()
    }, onRefused)
  }

  // the words follow the host that is chosen, and the title what is asked for
  const system = isRepositoryEventType(type) ? (draft.system ?? null) : 'trigger' in of ? null : (of.system ?? null)
  const name = triggerName(type, t, system, isRepositoryEventType(type) ? { filters: rulesOf(draft) } : null)
  const hasProblems = Object.keys(problems).length > 0
  return (
    <FormDialog
      name="trigger"
      title={t('cloud.taskStarts.triggers.formTitle', { name })}
      description={t(hasFilters(type) ? 'cloud.taskStarts.triggers.formText' : 'cloud.taskStarts.triggers.formTextPlain')}
      saveLabel={t(before ? 'cloud.taskStarts.save' : 'cloud.taskStarts.triggers.add')}
      busyLabel={t('cloud.taskStarts.saving')}
      busy={saving.busy}
      problem={hasProblems ? null : (saving.problem ?? trying.problem)}
      onSave={save}
      onClose={onClose}
      // at the host that is chosen, not at the one that stands first
      focusOn='[data-trigger-field="host"] [aria-checked="true"]'
      more={<Button type="button" variant="secondary" disabled={trying.busy || saving.busy} aria-busy={trying.busy || undefined} onClick={attempt} data-trigger-try="">{t(trying.busy ? 'cloud.taskStarts.triggers.trying' : 'cloud.taskStarts.triggers.tryIt')}</Button>}
    >
      <div ref={form} className="flex min-w-0 flex-col gap-4" data-trigger-form={type}>
        {before?.problem === 'maker_left' || before?.problem === 'rights' ? <p className="text-label-sm text-secondary">{t('cloud.taskStarts.triggers.takeOver')}</p> : null}
        {fieldsOf(draft).map((field) => (
          <TriggerField
            key={field.name}
            client={client}
            place={place}
            draft={draft}
            field={field}
            values={draft.values}
            typed={draft.typed ?? {}}
            names={names}
            problem={problems[field.name]}
            problems={problems}
            onChange={(name, value) => change(name, (now) => withValue(now, name, value))}
            onTyped={(name, text) => change(name, (now) => withTyped(now, name, text))}
            onSettled={(name) => setDraft((now) => settled(now, name))}
            onSystem={(system) => change('repositoryId', (now) => withSystem(now, system))}
            onNamed={(id, called) => setNames((now) => ({ ...now, [id]: called }))}
          />
        ))}
        <div role="status" className="min-w-0 empty:hidden">{tried && <Tried type={type} tried={tried} system={system} />}</div>
      </div>
    </FormDialog>
  )
}

function startOf(type: TaskTriggerType, system: TriggerSystem | undefined): Draft {
  const draft = newDraft(type)
  return type === 'alarm' && system ? withValue(draft, 'tools', [system]) : isRepositoryEventType(type) ? ofHost(draft, system) : draft
}
const ofHost = (draft: Draft, system: TriggerSystem | null | undefined): Draft => (isRepositoryEventType(draft.type) && system ? { ...draft, system } : draft)

/** The names of what a saved trigger names by id: its place, and what stands in its filters. */
function namesOf(before: ShownTaskTrigger | null): Record<string, string> {
  const { trigger, source } = before ?? {}
  if (!trigger || !source) return {}
  const at = 'repositoryId' in trigger ? trigger.repositoryId : 'trackerId' in trigger ? trigger.trackerId : 'roomId' in trigger ? trigger.roomId : 'watchId' in trigger ? trigger.watchId : 'projectId' in trigger ? trigger.projectId : undefined
  return { ...source.about, ...(at ? { [at]: source.name } : {}), ...('repositoryId' in trigger && 'projectId' in trigger && trigger.projectId && source.project ? { [trigger.projectId]: source.project } : {}) }
}
