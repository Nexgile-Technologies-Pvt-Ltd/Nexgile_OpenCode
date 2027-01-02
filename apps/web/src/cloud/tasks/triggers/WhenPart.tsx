/**
 * AUT-2: **When …** on the page of a scheduled task: everything that starts it in one list, and a search for another start. Its times and its event of
 * GitHub are the task's own settings, which the page changes; its address stands in a card of its own below; the others are its triggers, up to ten.
 *
 * Who may only read or run sees the same list without the buttons; a trigger that listens to something they may not open says only that it is there.
 */
import { useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, MoreHorizontal } from 'lucide-react'
import { TASK_TRIGGER_LIMITS, type ShownTaskTrigger, type TaskOverview, type TaskTriggerTried } from '@nexgile/platform-client'
import type { HostTaskStarts } from '@/host/types'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@/components/ui/styled-dropdown'
import { formatNumber, formatRelative } from '../../../format'
import { codeOf } from '../../../shell/errors'
import { sessionStore } from '../../../shell/session'
import { addressPartId, NotYet, type TaskPartProps } from '../AddressPart'
import { StartsGuide } from '../../StartsGuide'
import { FormDialog, Problem, StateChip, useChange } from '../parts'
import { useOnce, useTaskPage } from '../task-page'
import { taskProblem } from '../task-words'
import { FindStart, type Picked } from './FindStart'
import { forgetForm, keepForm, readForm, type KeptForm } from './kept-form'
import { TriggerDialog, type TriggerDialogProps } from './TriggerDialog'
import { TriggerIcon } from './TriggerIcon'
import { Tried } from './TriedPart'
import { detailWords, lookWords, problemKey, systemOf, triggerName } from './trigger-words'
import { useDrawnEachMinute } from '../../../shell/use-now'

type Own = Pick<ComponentProps<HostTaskStarts['When']>, 'own' | 'onOwn' | 'hasGitHub'>
type Open = { form: TriggerDialogProps['of'] } | { try: ShownTaskTrigger } | { remove: ShownTaskTrigger } | null

const signedInId = (): string | undefined => sessionStore.snapshot().session?.user.id

export function WhenPart({ client, place, store, orgSlug, own, onOwn, hasGitHub }: TaskPartProps & Own & { orgSlug: string }) {
  const { t } = useTranslation()
  const page = useTaskPage(store)
  const { overview } = page
  const userId = useSyncExternalStore(sessionStore.subscribe, signedInId) ?? ''
  const [kept, setKept] = useState(() => readForm(userId, place))
  const [opened, setOpened] = useState<Open>(null)
  const [isFinding, setFinding] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const mayManage = overview?.may.manage === true
  const triggers = overview?.triggers ?? []
  const open = opened ?? (kept && mayManage ? formOf(kept, triggers) : null)
  const setOpen = (next: Open) => {
    setKept(null)
    setOpened(next)
  }
  const isFull = triggers.length >= TASK_TRIGGER_LIMITS.perTask

  const ownOffers = useMemo(() => {
    const has = new Set(own.map((one) => one.type))
    return [
      // a task has one time: another one takes the place of the first
      ...(onOwn && !has.has('schedule') && !has.has('once') ? [{ type: 'schedule' as const, isThere: false }, { type: 'once' as const, isThere: false }] : []),
      { type: 'address' as const, isThere: overview?.address != null },
      ...(onOwn && hasGitHub && !has.has('github_event') ? [{ type: 'github_event' as const, isThere: false }] : []),
    ]
  }, [own, onOwn, hasGitHub, overview?.address])

  const onPick = (picked: Picked) => {
    if (!('own' in picked)) return setOpen({ form: { type: picked.type, ...(picked.system ? { system: picked.system } : {}) } })
    if (picked.own !== 'address') return onOwn?.(picked.own)
    // the address has its card below, with its own button
    const card = document.getElementById(addressPartId(place.taskId))
    card?.scrollIntoView({ block: 'center' })
    card?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }
  const nothing = overview && own.length === 0 && triggers.length === 0
  return (
    <Info_Section
      title={t('automations.sectionWhenOpen')}
      description={t('cloud.taskStarts.triggers.hint')}
      actions={mayManage && !isFull && (
        <Button size="sm" variant="ghost" onClick={() => { search.current?.focus(); setFinding(true) }} data-start-add="">{t('cloud.taskStarts.triggers.another')}</Button>
      )}
    >
      <div className="@container min-w-0 pb-1" data-task-when={page.state}>
        {mayManage && !isFull && <FindStart client={client} place={place} orgSlug={orgSlug} search={search} isOpen={isFinding} setOpen={setFinding} own={ownOffers} onPick={onPick} />}
        {isFull && <p className="px-3.5 pt-3 text-label-sm text-secondary" data-start-full="">{t('cloud.taskStarts.triggers.full', { number: formatNumber(TASK_TRIGGER_LIMITS.perTask) })}</p>}
        {(own.length > 0 || triggers.length > 0) && (
          <ul className="divide-y divide-separator" aria-label={t('automations.sectionWhenOpen')}>
            {own.map((one) => (
              <StartRow key={one.type} type={one.type} name={triggerName(one.type, t)} details={one.details} actions={onOwn && <Button size="sm" variant="ghost" aria-label={t('cloud.taskStarts.changeOf', { name: triggerName(one.type, t) })} onClick={() => onOwn(one.type)} data-start-change={one.type}>{t('cloud.taskStarts.change')}</Button>} />
            ))}
            {overview && triggers.map((trigger) => <TriggerRow key={trigger.id} client={client} place={place} store={store} may={overview.may} trigger={trigger} onOpen={setOpen} />)}
          </ul>
        )}
        {!overview ? (
          <div className="px-3.5 py-3"><NotYet page={page} onAgain={() => void store.refresh()} /></div>
        ) : nothing ? (
          <p className="px-3.5 py-3 text-label text-secondary" data-start-empty="">{t(overview.address ? 'cloud.taskStarts.triggers.onlyAddress' : mayManage ? 'cloud.taskStarts.triggers.none' : 'cloud.taskStarts.triggers.noneToRead')}</p>
        ) : null}
        {overview && <StartsGuide part="starts" className="px-3.5 py-2 text-label-sm" />}
        {overview && page.error !== null && <div className="px-3.5 py-2"><Problem problem={taskProblem(page.error)} /></div>}
      </div>
      {open && 'form' in open && (
        <TriggerDialog
          client={client}
          place={place}
          store={store}
          of={open.form}
          kept={kept}
          keep={(form) => keepForm(userId, place, form)}
          // a sign-in that ended takes the page away as well: then it waits for the next one
          forget={() => { if (signedInId() === userId) forgetForm(userId, place) }}
          onClose={() => setOpen(null)}
          onSaved={() => { setOpen(null); void store.refresh() }}
        />
      )}
      {open && 'try' in open && <TryDialog client={client} place={place} trigger={open.try} onClose={() => setOpen(null)} />}
      {open && 'remove' in open && <RemoveDialog client={client} place={place} store={store} trigger={open.remove} onClose={() => setOpen(null)} />}
    </Info_Section>
  )
}

/** The form that waited; null: its trigger is gone, or closed for this person. */
function formOf({ of, draft }: KeptForm, triggers: readonly ShownTaskTrigger[]): Open {
  if (!of) return { form: { type: draft.type } }
  const trigger = triggers.find((one) => one.id === of.id && one.type === draft.type && one.trigger !== null)
  return trigger ? { form: { trigger } } : null
}

function StartRow({ type, name, details, chip, note, actions, ...rest }: { type: string; name: string; details: readonly string[]; chip?: ReactNode; note?: ReactNode; actions?: ReactNode } & { [data: `data-${string}`]: string }) {
  return (
    <li className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1.5 px-3.5 py-2.5 @md:flex-nowrap" data-start={type} {...rest}>
      <TriggerIcon type={type} className="mt-0.5 text-accent" />
      <div className="min-w-0 flex-1 basis-40">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="min-w-0 text-label font-medium text-foreground [overflow-wrap:anywhere]">{name}</span>
          {chip}
        </div>
        {details.length > 0 && (
          <p className="text-label-sm text-secondary [overflow-wrap:anywhere]" data-start-details="">
            {details.map((detail, i) => <span key={i}>{i > 0 && ' · '}<bdi>{detail}</bdi></span>)}
          </p>
        )}
        {note}
      </div>
      {/* below the words where the card is narrow */}
      {actions && <div className="flex shrink-0 items-center gap-1 @max-md:w-full @max-md:pl-7">{actions}</div>}
    </li>
  )
}

function TriggerRow({ client, place, store, may, trigger, onOpen }: TaskPartProps & { may: TaskOverview['may']; trigger: ShownTaskTrigger; onOpen(open: Open): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const change = useChange()
  const { type, enabled, problem } = trigger
  const name = triggerName(type, t, systemOf(trigger.trigger, trigger.source), trigger.trigger)
  // with a filter that names somebody else's project they can switch it off or remove it, but not look into it
  const canOpen = trigger.trigger !== null
  const turn = () => void change.run(async () => {
    await client.call('tasks.triggers.update', { params: { ...place, triggerId: trigger.id }, body: { version: trigger.version, enabled: !enabled } })
    await store.refresh()
  }, (error) => {
    if (['stale', 'not_found'].includes(codeOf(error) ?? '')) void store.refresh()
  })
  return (
    <StartRow
      type={type}
      name={name}
      details={detailWords(trigger, t) ?? [t('cloud.taskStarts.triggers.closed')]}
      data-start-trigger={trigger.id}
      data-start-enabled={enabled ? 'yes' : 'no'}
      chip={!enabled && <StateChip tone="default">{t('cloud.taskStarts.triggers.isOff')}</StateChip>}
      note={
        <>
          {problem && enabled && (
            <p className="mt-0.5 flex items-start gap-1.5 text-label-sm text-destructive" data-start-problem={problem}>
              <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{t(problemKey(type, problem), { name: trigger.madeBy?.name ?? t('cloud.taskStarts.triggers.somebody') })}</span>
            </p>
          )}
          {/* why it starts nothing at all comes first; how the looks go says nothing beside that */}
          {!problem && enabled && lookWords(trigger.look, t).map(({ kind, text }) => (
            <p key={kind} className={`mt-0.5 flex items-start gap-1.5 text-label-sm ${kind === 'problem' ? 'text-destructive' : 'text-secondary'}`} data-start-look={kind}>
              <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
            </p>
          ))}
          {trigger.lastUsedAt && <p className="text-label-sm text-secondary">{t('cloud.taskStarts.triggers.lastUsed', { when: formatRelative(trigger.lastUsedAt) })}</p>}
          <Problem problem={change.problem} />
        </>
      }
      actions={may.manage && (
        <>
          {canOpen && <Button size="sm" variant="ghost" onClick={() => onOpen({ try: trigger })} aria-label={t('cloud.taskStarts.triggers.tryLastOf', { name })} data-start-try="">{t('cloud.taskStarts.triggers.tryLast')}</Button>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton size="sm" icon={<MoreHorizontal aria-hidden />} aria-label={t('cloud.taskStarts.triggers.menuOf', { name })} disabled={change.busy} aria-busy={change.busy || undefined} data-start-menu="" />
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end">
              {canOpen && <StyledDropdownMenuItem onClick={() => onOpen({ form: { trigger } })}>{t('cloud.taskStarts.change')}</StyledDropdownMenuItem>}
              <StyledDropdownMenuItem onClick={turn}>{t(enabled ? 'cloud.taskStarts.triggers.switchOff' : 'cloud.taskStarts.triggers.switchOn')}</StyledDropdownMenuItem>
              <StyledDropdownMenuSeparator />
              <StyledDropdownMenuItem variant="destructive" onClick={() => onOpen({ remove: trigger })}>{t('cloud.taskStarts.triggers.remove')}</StyledDropdownMenuItem>
            </StyledDropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    />
  )
}

/** **Try with the last one** of a trigger that is there: it is asked when the dialog opens, and changes nothing. */
function TryDialog({ client, place, trigger, onClose }: Pick<TaskPartProps, 'client' | 'place'> & { trigger: ShownTaskTrigger; onClose(): void }) {
  const { t } = useTranslation()
  const [tried, setTried] = useState<TaskTriggerTried | null>(null)
  const trying = useChange()
  const attempt = () => void trying.run(async () => {
    setTried(null)
    setTried(await client.call('tasks.triggers.try', { params: place, body: { trigger: trigger.trigger! } }))
  })
  useOnce(attempt)
  return (
    <FormDialog
      name="try"
      title={t('cloud.taskStarts.triggers.tryTitle', { name: triggerName(trigger.type, t, systemOf(trigger.trigger, trigger.source), trigger.trigger) })}
      description={t('cloud.taskStarts.triggers.tryText')}
      saveLabel={t('cloud.taskStarts.triggers.tryAgain')}
      busyLabel={t('cloud.taskStarts.triggers.trying')}
      cancelLabel={t('common.close')}
      busy={trying.busy}
      problem={trying.problem}
      onSave={attempt}
      onClose={onClose}
    >
      <div role="status" className="min-w-0 empty:hidden">
        {tried ? <Tried type={trigger.type} tried={tried} system={trigger.source?.system ?? null} /> : trying.busy ? <p className="text-label-sm text-secondary">{t('cloud.taskStarts.loading')}</p> : null}
      </div>
    </FormDialog>
  )
}

function RemoveDialog({ client, place, store, trigger, onClose }: TaskPartProps & { trigger: ShownTaskTrigger; onClose(): void }) {
  const { t } = useTranslation()
  const change = useChange()
  return (
    <FormDialog
      name="remove-trigger"
      danger
      title={t('cloud.taskStarts.triggers.removeTitle', { name: triggerName(trigger.type, t, systemOf(trigger.trigger, trigger.source), trigger.trigger) })}
      description={t('cloud.taskStarts.triggers.removeText')}
      saveLabel={t('cloud.taskStarts.triggers.remove')}
      busyLabel={t('cloud.taskStarts.address.removing')}
      busy={change.busy}
      problem={change.problem}
      onSave={() =>
        void change.run(async () => {
          try {
            await client.call('tasks.triggers.remove', { params: { ...place, triggerId: trigger.id } })
          } catch (error) {
            // somebody else removed it: that is what was asked for
            if (codeOf(error) !== 'not_found') throw error
          }
          await store.refresh()
          onClose()
        })
      }
      onClose={onClose}
    />
  )
}
