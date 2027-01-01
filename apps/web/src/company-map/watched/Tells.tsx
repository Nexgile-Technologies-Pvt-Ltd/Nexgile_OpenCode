/** What happens when a watched number is not good (USE-6): who hears it, and which task begins to work on it. Beside each person stands whether they may ask for the number themselves. */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { NUMBER_WATCH_LIMITS } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { FOCUS } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { formatNumber } from '../../format'
import { useMapText } from '../../studio/ontology/map-text'
import { Combo } from '../../shell/Combo'
import { taskKey, type Draft, type Person, type Task } from './draft'
import { SELECT, Tick } from './parts'
import { ownTasks } from './tasks'
import type { WatchPlace } from './WatchRow'
import { roomName } from './words'
import { holdsWords } from '../../shell/find-words'

const FOUND = 20

export function Tells({ place: { orgId, client, isPersonal }, numberId, draft, disabled, onChange, known, onRooms, isWrong }: {
  place: WatchPlace
  numberId: string
  draft: Draft
  disabled: boolean
  onChange(more: Partial<Draft>): void
  /** What the channels are called that are chosen. */
  known: ReadonlyMap<string, string>
  onRooms(known: ReadonlyMap<string, string>): void
  isWrong: boolean
}) {
  const t = useMapText()
  const { me, people, rooms, tasks } = draft
  const places = useAnswer(orgId, (signal) => client.call('data.places', { params: { orgId } }, { signal }))
  const channels = places.value?.rooms ?? []
  const tell = useRef(onRooms)
  tell.current = onRooms
  const names = useRef(known)
  names.current = known
  useEffect(() => { if (places.value) tell.current(new Map([...names.current, ...places.value.rooms.map((room) => [room.id, roomName(t, room)] as const)])) }, [places.value, t])
  const findPeople = useCallback(async (search: string, signal: AbortSignal): Promise<readonly Person[]> => (await client.call('companyMapWatched.people', { params: { orgId }, query: { numberId, search } }, { signal })).people, [client, orgId, numberId])
  /** Read once, when somebody looks for one. */
  const own = useRef<Promise<{ tasks: Task[]; isMore: boolean }> | null>(null)
  const findTasks = useCallback(async (words: string): Promise<readonly Task[]> => {
    own.current ??= ownTasks(client, orgId)
    try {
      return (await own.current).tasks.filter(({ name, workspace }) => holdsWords(words, name, workspace)).slice(0, FOUND)
    } catch (error) {
      own.current = null
      throw error
    }
  }, [client, orgId])
  const left = channels.filter(({ id }) => !rooms.includes(id))
  const isFull = { people: people.length >= NUMBER_WATCH_LIMITS.people, rooms: rooms.length >= NUMBER_WATCH_LIMITS.rooms }
  return (
    <div className="flex min-w-0 flex-col gap-3" data-watch-tells="" data-wrong={isWrong ? '' : undefined}>
      <Tick name="me" checked={me} disabled={disabled} onChange={(is) => onChange({ me: is })}>{t('companyMap.watched.tellMe')}</Tick>
      {(!isPersonal || people.length > 0) && (
        <Chosen name="people" label={t('companyMap.watched.people')} items={people} keyOf={({ id }) => id} nameOf={({ name }) => name} disabled={disabled} onRemove={(one) => onChange({ people: people.filter(({ id }) => id !== one.id) })} saysOf={({ mayAsk }) => t(mayAsk ? 'companyMap.watched.mayAsk' : 'companyMap.watched.mayNotAsk')}>
          {isFull.people ? <p className="text-label-sm text-secondary">{t('companyMap.watched.peopleFull', { max: formatNumber(NUMBER_WATCH_LIMITS.people) })}</p> : (
            <Finder<Person>
              name="people" label={t('companyMap.watched.addPerson')} placeholder={t('companyMap.watched.addPersonHow')} none={t('companyMap.watched.noPerson')} disabled={disabled} find={findPeople} keyOf={({ id }) => id} nameOf={({ name }) => name}
              hintOf={({ mayAsk }) => (mayAsk ? null : t('companyMap.watched.mayNotAskShort'))} onAdd={(one) => { if (!people.some(({ id }) => id === one.id)) onChange({ people: [...people, one] }) }}
            />
          )}
        </Chosen>
      )}
      {(channels.length > 0 || rooms.length > 0) && (
        <Chosen name="rooms" label={t('companyMap.watched.rooms')} hint={t('companyMap.watched.roomsAbout')} items={rooms} keyOf={(room) => room} nameOf={(room) => known.get(room) ?? t('web.data.clock.to.noName')} disabled={disabled} onRemove={(one) => onChange({ rooms: rooms.filter((room) => room !== one) })}>
          {left.length > 0 && !isFull.rooms && (
            <select aria-label={t('companyMap.watched.addRoom')} value="" disabled={disabled} onChange={({ target }) => { if (target.value) onChange({ rooms: [...rooms, target.value] }) }} className={`${SELECT} self-start`} data-watch-add="rooms">
              <option value="">{t('companyMap.watched.addRoom')}</option>
              {left.map((room) => <option key={room.id} value={room.id}>{room.isPrivate ? t('companyMap.watched.privateRoom', { room: roomName(t, room) }) : roomName(t, room)}</option>)}
            </select>
          )}
        </Chosen>
      )}
      {places.error !== null && <NotRead error={places.error} reading={places.reading} onRetry={places.again} />}
      <Chosen<Task> name="tasks" label={t('companyMap.watched.tasks')} hint={t('companyMap.watched.tasksAbout')} items={tasks} keyOf={taskKey} nameOf={({ name, workspace }) => t('companyMap.watched.taskOf', { task: name, workspace })} disabled={disabled} onRemove={(one) => onChange({ tasks: tasks.filter((task) => taskKey(task) !== taskKey(one)) })}>
        <Finder<Task>
          name="tasks" label={t('companyMap.watched.addTask')} placeholder={t('companyMap.watched.addTaskHow')} none={t('companyMap.watched.noTask')} disabled={disabled} find={findTasks} keyOf={taskKey} nameOf={({ name }) => name} hintOf={({ workspace }) => workspace}
          onAdd={(one) => { if (!tasks.some((task) => taskKey(task) === taskKey(one))) onChange({ tasks: [...tasks, one] }) }}
        />
      </Chosen>
    </div>
  )
}

/** Those who are chosen, each with a way out, and below them the field for one more. */
function Chosen<T>({ name, label, hint, items, keyOf, nameOf, saysOf, disabled, onRemove, children }: { name: string; label: string; hint?: string; items: readonly T[]; keyOf(item: T): string; nameOf(item: T): string; saysOf?(item: T): string; disabled: boolean; onRemove(item: T): void; children: ReactNode }) {
  const t = useMapText()
  const id = useId()
  const box = useRef<HTMLFieldSetElement>(null)
  const remove = (item: T) => {
    // the button that has the focus goes away: the next one, or the field, takes it
    const at = items.indexOf(item)
    onRemove(item)
    requestAnimationFrame(() => { const buttons = box.current?.querySelectorAll<HTMLElement>('[data-watch-remove]') ?? []; (buttons[Math.min(at, buttons.length - 1)] ?? box.current?.querySelector<HTMLElement>('input, select'))?.focus() })
  }
  return (
    <fieldset ref={box} aria-describedby={hint ? `${id}-hint` : undefined} className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0" data-watch-chosen={name}>
      <legend className="mb-1.5 p-0 text-label-sm font-medium">{label}</legend>
      {items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {items.map((item) => (
            <li key={keyOf(item)} className="flex min-w-0 items-center gap-2 rounded-md bg-sunken py-1 ps-2.5 pe-1" data-watch-one={keyOf(item)}>
              <span className="min-w-0 flex-1 text-label wrap-anywhere"><span dir="auto">{nameOf(item)}</span>{saysOf && <span className="block text-label-sm text-secondary">{saysOf(item)}</span>}</span>
              <button type="button" disabled={disabled} aria-label={t('companyMap.watched.takeAway', { name: nameOf(item) })} onClick={() => remove(item)} className={`inline-flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground pointer-coarse:size-11 ${FOCUS}`} data-watch-remove=""><X aria-hidden="true" className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
      {children}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
    </fieldset>
  )
}

function Finder<T>({ name, label, placeholder, none, disabled, find, keyOf, nameOf, hintOf, onAdd }: { name: string; label: string; placeholder: string; none: string; disabled: boolean; find(words: string, signal: AbortSignal): Promise<readonly T[]>; keyOf(item: T): string; nameOf(item: T): string; hintOf(item: T): string | null; onAdd(item: T): void }) {
  const t = useMapText()
  const id = useId()
  // each choice begins a new field, which is empty again
  const [turn, setTurn] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-1" data-watch-add={name}>
      <label htmlFor={`${id}-${turn}`} className="sr-only">{label}</label>
      <Combo<T>
        key={turn} id={`${id}-${turn}`} label={label} placeholder={placeholder} none={none} failed={t('companyMap.write.pickFailed')} value="" picked="" disabled={disabled} find={find} keyOf={keyOf}
        optionOf={(item) => <><span dir="auto">{nameOf(item)}</span>{hintOf(item) && <span className="block text-secondary">{hintOf(item)}</span>}</>}
        onChoose={(item) => { if (item === null) return; onAdd(item); setTurn((last) => last + 1); requestAnimationFrame(() => box.current?.querySelector('input')?.focus()) }}
      />
    </div>
  )
}
