/** Another way to sign in, another address or another key for a connection to models. What nobody has saved yet stays while the person looks at another page, except a key. */
import { useEffect, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import type { Connection, ModelsOfArea } from '../draft.ts'
import { type Draft, draftOf, isSameDraft, leadsElsewhere, newLabels, ownPartsOf, placeFields, signsInOtherwise, valueOf, type Way, withNamed } from '../provider.ts'
import { type Given, KeyFields, MoreFields, PlaceFields, SignInFields, useWrong, WhyNot } from './ProviderFields.tsx'

/** What a person has begun to change in a card. */
export interface Open {
  /** Null: the one that holds. */
  way: Way | null
  /** Null: as they are saved. */
  fields: Draft['fields'] | null
  /** Null: as they are saved. Which secrets of the area stand for its own ones. */
  named: NonNullable<Draft['named']> | null
  /** The number of the change on which it was made. Undefined: the page does not know it yet. */
  base: number | null | undefined
  /** With the address, the labels and what only some need. */
  showsAll: boolean
  /** Another key takes the place of the one that is kept. */
  isReplacing: boolean
}
const kept = new Map<string, Open>()
export const keptEdit = (place: string): Open | null => kept.get(place) ?? null
export function saveEdit(place: string, open: Open | null): void {
  if (open) kept.set(place, open)
  else kept.delete(place)
}

type Held = Answer<'models.connection'>
type Saved = Answer<'models.save_connection'>

export interface EditProviderProps {
  area: AreaOfMe
  me: { id: string }
  connection: Connection
  open: Open
  setOpen(open: Open | null): void
  known: Shown<ModelsOfArea>
  timeZone: string
  /** The part with the fields is gone, and the keyboard needs another place. */
  onClosed(): void
}

export function EditProvider(props: EditProviderProps) {
  const held = useAnswer('models.connection', { params: { area: props.area.id, connection: props.connection.name } })
  return (
    <KnownPart known={held} isSecond>
      {held.data && <Editing {...props} held={held.data} at={held.at} refresh={held.refresh} />}
    </KnownPart>
  )
}

function Editing({ area, me, connection, open, setOpen, known, timeZone, onClosed, held, at, refresh }: EditProviderProps & { held: Held; at: number | null; refresh(): Promise<void> }) {
  const { t, language } = useTexts()
  const { client, voice } = useConsole()
  const { name, change } = connection
  const box = useRef<HTMLDivElement>(null)
  const { wrong, heal, clear, check, say, focusOn } = useWrong(box)
  const [given, setGiven] = useState<Given>({})

  const saved = held.value === null ? null : draftOf(held.value)
  const draft: Draft | null = saved && { kind: saved.kind, ...(saved.maker && { maker: saved.maker }), way: open.way ?? saved.way, fields: open.fields ?? saved.fields, named: open.named ?? saved.named ?? {} }
  const isOther = saved !== null && !isSameDraft(saved, draft!)
  const isElsewhere = isOther && leadsElsewhere(saved, draft!)
  const isOtherwise = isOther && signsInOtherwise(saved, draft!)
  const asksSecond = isElsewhere || (isOther && newLabels(saved, draft!).length > 0)
  const needed: readonly string[] = draft ? ownPartsOf(draft) : held.parts
  // where it leads elsewhere, a second person agrees first, and only then somebody gives the key for the new place
  const parts = !isElsewhere && (held.key === 'missing' || isOtherwise || open.isReplacing) ? needed : []
  const own = Object.fromEntries(parts.flatMap((part) => ((given[part] ?? '').trim() === '' ? [] : [[part, given[part]!]])))
  const hasKeys = Object.keys(own).length > 0
  const isOnlyKey = !isOther
  const isChanged = isOther || parts.length > 0
  // the two answers of the page come one after the other, and who it was stands in the second one
  const isBehind = open.base !== undefined && held.change !== open.base && (change?.number ?? null) === held.change

  useEffect(() => {
    if (open.base === undefined) setOpen({ ...open, base: held.change })
  }, [open.base, held.change])
  useEffect(() => {
    if (!isOther && !hasKeys) return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [isOther, hasKeys])
  // the part comes with the way that somebody has just chosen
  useHeard(() => (isOther ? t('models.provider.unsaved') : ''), { isAnswer: true })
  // whoever asked for these fields goes on in the first of them. Whoever chooses a way goes on in the ways
  useEffect(() => {
    if (open.showsAll || open.isReplacing) focusOn(() => box.current?.querySelector<HTMLElement>('input, select, textarea'))
  }, [open.showsAll, open.isReplacing])

  const close = (): void => {
    setGiven({})
    clear()
    setOpen(null)
  }
  const undo = (): void => {
    close()
    onClosed()
    voice.say(t('models.undone'))
  }
  const other = isBehind && change && (
    <Notice title={t('models.provider.behind', { who: visible(change.by.name ?? t('shell.somebody')), at: momentIn(language, Date.parse(change.at), timeZone) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(change.reason) })}</p>
      <p>{t('connect.behind.next')}</p>
    </Notice>
  )
  const done = useRef<Saved | null>(null)
  const sent = useRef({ replaces: null as number | null, isOnlyKey: false })
  const send = async (reason: string): Promise<void> => {
    done.current = null
    // the one that stands on the page now: whoever has read that somebody was faster saves over it
    sent.current = { replaces: held.change, isOnlyKey }
    const params = { area: area.id, connection: name }
    try {
      if (isOnlyKey) {
        await client('models.give_key', { params, body: { keys: own, seen: held.change } })
        done.current = { state: 'changed', number: held.change, proposal: null, key: 'kept' }
      } else done.current = await client('models.save_connection', { params, body: { value: valueOf(draft!), keys: hasKeys ? own : null, replaces: held.change, reason } })
    } catch (error) {
      if (error instanceof Error && 'fields' in error) say(draft, error as NonNullable<Failure['error']>)
      throw error
    }
  }
  const hasArrived = ({ reason }: Failure): boolean => {
    // nobody knows whether a key alone arrived. And when a change has, the page has nothing left that differs from it
    if (sent.current.isOnlyKey) return false
    const isMine = (one: { by: { id: string }; reason: string } | null): boolean => one?.by.id === me.id && one.reason === reason
    const isWaiting = isMine(connection.waits)
    const isThere = (change?.number ?? 0) > (sent.current.replaces ?? 0) && isMine(change)
    if (isThere || isWaiting) done.current ??= { state: isWaiting ? 'waits' : 'changed', number: null, proposal: null, key: 'none' }
    return isThere || isWaiting
  }
  const heard = (): Promise<unknown> => Promise.all([known.refresh(), refresh()])
  const fields = draft && {
    draft,
    set: (next: Draft) => setOpen({ ...open, fields: next.fields, base: open.base === undefined ? held.change : open.base }),
    wrong,
    heal,
  }
  const keys = {
    parts,
    given,
    give: (part: string, value: string) => {
      heal(`keys.${part}`)
      setGiven((before) => ({ ...before, [part]: value }))
    },
  }
  // the Runtime has found something in a field that is not on the page yet
  const showsAll = open.showsAll || (draft !== null && [...placeFields(draft).map((one) => one.name), 'labels'].some((one) => wrong.has(one)))
  // of one that has none so far, somebody can also change the labels alone
  const needsKeys = isOtherwise || open.isReplacing || hasKeys || !isOther
  return (
    <div ref={box} className="space-y-4">
      {fields ? <SignInFields {...fields} {...keys} area={area} choose={(part, name) => setOpen({ ...open, named: withNamed(draft!, part, name).named!, base: open.base === undefined ? held.change : open.base })} /> : <KeyFields {...keys} wrong={wrong} />}
      {fields && showsAll && (
        <>
          <PlaceFields {...fields} />
          <MoreFields {...fields} />
        </>
      )}
      {isElsewhere && (
        <Notice>
          {t('models.provider.elsewhere')} {held.key === 'kept' && t('models.provider.elsewhere.key')}
        </Notice>
      )}
      {other}
      <div className="flex flex-wrap items-center gap-2">
        <ReasonDialog
          label={t('connect.save')}
          look="main"
          offBecause={isChanged ? null : `${name}-nothing`}
          title={t(isOnlyKey ? 'models.provider.key.title' : 'models.provider.save.title', { name: visible(name) })}
          confirm={t('connect.save.now')}
          reasonLabel={isOnlyKey ? null : t('changes.reason')}
          mayOpen={() => check(draft, needsKeys ? parts.filter((part) => !Object.hasOwn(own, part)) : [])}
          onOpen={() => (done.current = null)}
          send={send}
          failed={(failure) => (
            <div className="space-y-3">
              <WhyNot draft={draft} failure={failure} isKey={sent.current.isOnlyKey} />
              {other}
            </div>
          )}
          refresh={() => void heard()}
          at={at === null || known.at === null ? null : Math.min(at, known.at)}
          hasArrived={hasArrived}
          said={() => t(done.current?.state === 'waits' ? 'changes.said.waits' : sent.current.isOnlyKey ? 'models.provider.said.key' : 'models.provider.said.saved')}
          onDone={() => void heard().then(close)}
          goesAway
        >
          <ul className="list-disc space-y-1 ps-5 text-label">
            <li>{t(isOnlyKey ? 'models.provider.key.next' : 'models.provider.save.now')}</li>
            {asksSecond && <li>{t('models.provider.save.second')}</li>}
            {held.key === 'kept' && !isOnlyKey && (isElsewhere || isOtherwise) && <li>{t('models.provider.save.deletes')}</li>}
          </ul>
        </ReasonDialog>
        <Button onClick={undo}>{t(isBehind ? 'connect.takeNew' : isOther ? 'connect.undo' : 'reason.back')}</Button>
        {!isChanged && (
          <span id={`${name}-nothing`} className="text-label text-secondary">
            {t('models.provider.nothingChanged')}
          </span>
        )}
      </div>
    </div>
  )
}
