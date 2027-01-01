/**
 * AUT-2: "Find a start: alarm, ticket, push, message …" at the top of **When …**. It opens with a press, a letter or the arrow down, and lists what can
 * start the task: what is connected first; what is not says how to connect it, or whom to ask.
 */
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { TRIGGER_CATALOGUE, type TaskTriggerOffer, type TaskTriggerType, type TriggerSystem } from '@nexgile/platform-client'
import type { HostOwnStart } from '@/host/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatList } from '../../../format'
import { SYSTEM_NAMES, TRIGGER_GROUP_NAMES } from '../../../shell/trigger-names'
import { ShellLink } from '../../../shell/ShellLink'
import { Problem, useChange } from '../parts'
import { useOnce } from '../task-page'
import { offersFor, type Offer } from './offers'
import type { Asks } from './TriggerFields'
import { TriggerIcon } from './TriggerIcon'
import { triggerName } from './trigger-words'

export type Picked = { type: TaskTriggerType; system: TriggerSystem | null } | { own: HostOwnStart['type'] | 'address' }

interface FindStartProps extends Asks {
  orgSlug: string
  search: RefObject<HTMLInputElement>
  isOpen: boolean
  setOpen(isOpen: boolean): void
  /** What of the task's own settings can be added here, and what it has already. */
  own: ReadonlyArray<{ type: HostOwnStart['type'] | 'address'; isThere: boolean }>
  onPick(picked: Picked): void
}

export function FindStart({ orgSlug, search, isOpen, setOpen, onPick, ...rest }: FindStartProps) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const listId = useId()
  const box = useRef<HTMLDivElement>(null)

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && (isOpen || q !== '')) {
      // it closes what was opened last, and nothing behind it
      event.preventDefault()
      event.stopPropagation()
      setQ('')
      setOpen(false)
      search.current?.focus()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (!isOpen) return setOpen(true)
    const all = [...(box.current?.querySelectorAll<HTMLElement>('[data-start-offer]:not(:disabled), [data-start-connect]') ?? [])]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'ArrowDown' ? at + 1 : at - 1
    if (next < 0) search.current?.focus()
    else all[Math.min(next, all.length - 1)]?.focus()
  }
  return (
    <div
      ref={box}
      className="min-w-0 px-3.5 pt-3"
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        // another window in front of this one closes nothing
        if (isOpen && (event.relatedTarget ? !box.current?.contains(event.relatedTarget as Node) : document.hasFocus())) setOpen(false)
      }}
    >
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-tertiary" />
        <Input
          ref={search}
          type="search"
          className="pl-8"
          value={q}
          maxLength={200}
          autoComplete="off"
          placeholder={t('cloud.taskStarts.triggers.search')}
          aria-label={t('cloud.taskStarts.triggers.searchLabel')}
          aria-controls={isOpen ? listId : undefined}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setQ(event.target.value)
            setOpen(true)
          }}
          data-start-search=""
        />
      </div>
      {isOpen && (
        <Offers
          {...rest}
          id={listId}
          orgSlug={orgSlug}
          q={q}
          onPick={(picked) => {
            // back to a place that stays, so that the focus has one when the form closes
            search.current?.focus()
            setQ('')
            setOpen(false)
            onPick(picked)
          }}
        />
      )}
    </div>
  )
}

function Offers({ client, place, id, orgSlug, q, own, onPick }: Pick<FindStartProps, 'client' | 'place' | 'orgSlug' | 'own' | 'onPick'> & { id: string; q: string }) {
  const { t } = useTranslation()
  const [offered, setOffered] = useState<readonly TaskTriggerOffer[] | null>(null)
  const asking = useChange()
  const ask = () => void asking.run(async () => setOffered((await client.call('tasks.triggers.offer', { params: place })).triggers))
  useOnce(ask)
  const all = [...own.map(({ type, isThere }) => ({ type, state: isThere && type === 'address' ? ('there' as const) : ('own' as const), connected: [] })), ...(offered ?? [])]
  const groups = offersFor(all, q, t)
  return (
    <div id={id} tabIndex={-1} className="mt-2 max-h-[min(26rem,60vh)] min-w-0 overflow-y-auto rounded-md border border-border focus-visible:outline-none" data-start-offers={offered ? 'ready' : 'loading'}>
      {groups.map(({ group, offers }) => (
        <section key={group} aria-labelledby={`${id}-${group}`} className="min-w-0">
          <h4 id={`${id}-${group}`} className="sticky top-0 z-10 bg-raised px-3 pt-2 pb-1 text-label-sm font-semibold text-secondary">{t(TRIGGER_GROUP_NAMES[group])}</h4>
          <ul>
            {offers.map((offer) => <OfferRow key={offer.type} offer={offer} orgSlug={orgSlug} onPick={onPick} />)}
          </ul>
        </section>
      ))}
      <div className="flex flex-col items-start gap-2 px-3 py-2 empty:hidden">
        {asking.problem ? (
          <>
            <Problem problem={asking.problem} />
            <Button type="button" size="sm" variant="secondary" onClick={ask}>{t('cloud.taskStarts.tryAgain')}</Button>
          </>
        ) : offered === null ? (
          <p role="status" className="text-label-sm text-secondary">{t('cloud.taskStarts.loading')}</p>
        ) : groups.length === 0 ? (
          <p role="status" className="text-label text-secondary" data-start-none="">{t('cloud.taskStarts.triggers.noOffer')}</p>
        ) : null}
      </div>
    </div>
  )
}

function OfferRow({ offer, orgSlug, onPick }: { offer: Offer; orgSlug: string; onPick(picked: Picked): void }) {
  const { t } = useTranslation()
  const { type, state, connected } = offer
  const { group, systems } = TRIGGER_CATALOGUE[type]
  const names = (list: readonly TriggerSystem[]) => formatList(list.map((system) => SYSTEM_NAMES[system]))
  const isOpen = state === 'ready' || state === 'own'
  const isCode = group === 'code'
  const isChat = group === 'messages'
  const isNumber = group === 'numbers'
  const said =
    state === 'there' ? t('cloud.taskStarts.triggers.offer.there')
    : state === 'link' ? t('cloud.taskStarts.triggers.offer.link', { systems: names(connected) })
    : state === 'connect' ? t(isChat ? 'cloud.taskStarts.triggers.offer.connectChat' : isCode ? 'cloud.taskStarts.triggers.offer.connectCode' : isNumber ? 'cloud.taskStarts.triggers.offer.connectNumbers' : group === 'alarms' ? 'cloud.taskStarts.triggers.offer.connectAlarms' : group === 'tickets' ? 'cloud.taskStarts.triggers.offer.connectTickets' : 'cloud.taskStarts.triggers.offer.connectSpecs')
    : state === 'ask' ? t(isChat ? 'cloud.taskStarts.triggers.offer.askChat' : isCode ? 'cloud.taskStarts.triggers.offer.askCode' : 'cloud.taskStarts.triggers.offer.askSpecs')
    : connected.length > 0 ? names(connected)
    : systems.length > 0 && state === 'ready' ? t('cloud.taskStarts.triggers.offer.noAlarmYet')
    : null
  const words = (
    <span className="min-w-0 flex-1">
      <span className={`block text-label [overflow-wrap:anywhere] ${isOpen ? 'text-foreground' : 'text-secondary'}`}>{triggerName(type, t, isOpen && (connected.length === 0 || (offer.system && connected.includes(offer.system))) ? offer.system : null)}</span>
      {said && <span className="block text-label-sm text-secondary [overflow-wrap:anywhere]">{said}</span>}
    </span>
  )
  if (!isOpen) {
    return (
      <li className="flex min-w-0 items-start gap-2.5 px-3 py-2" data-start-offer-state={state} data-start-type={type}>
        <TriggerIcon type={type} className="mt-0.5 text-tertiary" />
        {words}
        {(state === 'connect' || state === 'link') && (
          <ShellLink href={isChat ? `/o/${encodeURIComponent(orgSlug)}/settings/chat-programs` : isCode ? `/o/${encodeURIComponent(orgSlug)}/settings/git` : isNumber ? `/o/${encodeURIComponent(orgSlug)}/map/entries?kind=number` : `/o/${encodeURIComponent(orgSlug)}/specs`} className="inline-flex min-h-6 shrink-0 items-center text-label text-accent hover:underline pointer-coarse:min-h-9" data-start-connect={type}>
            {t(isNumber ? 'cloud.taskStarts.triggers.offer.toNumbers' : 'cloud.taskStarts.triggers.offer.connect')}<span className="sr-only"> ({triggerName(type, t)})</span>
          </ShellLink>
        )}
      </li>
    )
  }
  return (
    <li>
      <button type="button" className="flex min-h-11 w-full min-w-0 items-start gap-2.5 px-3 py-2 text-left hover:bg-fill-hover focus-visible:bg-fill-hover" data-start-offer={type} onClick={() => onPick(state === 'own' ? { own: type as HostOwnStart['type'] | 'address' } : { type: type as TaskTriggerType, system: offer.system })}>
        <TriggerIcon type={type} className="mt-0.5 text-accent" />
        {words}
      </button>
    </li>
  )
}
