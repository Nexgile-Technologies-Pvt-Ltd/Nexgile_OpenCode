/** The switch of a part, and what a person reads before they turn it: what goes on with it and what leaves the network, or what stands still. */
import { useId, useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { useOpensLater } from '../../ui/opens-later.ts'
import { Asking, type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { partOf, titleOf, wordsIn } from '../title.ts'
import { lackingOf, lockedUnder, needWords, type PartNow, stopWords, titlesOf, togetherWith } from '../words.ts'
import { SetUp } from './Needs.tsx'
import { Refused } from './Refused.tsx'

export interface TurnProps {
  area: AreaOfMe
  me: { id: string }
  part: PartNow
  all: ReadonlyMap<string, PartNow>
  at: number | null
  refresh(): void
  /** What has the focus when the button is not there any more. */
  goesTo(): HTMLElement | null
}

/** Whether this person has turned it: for when the answer to the request was lost on the way. */
const isMine = (part: PartNow, me: { id: string }, reason: string): boolean => part.change?.by.id === me.id && part.change.reason === reason

/** What the Runtime answered: `waits` for a second administrator, or that it holds. */
type Turned = { parts: ReadonlyArray<{ state: string }> }
const hasToWait = (answer: Turned | null): boolean => answer?.parts.some(({ state }) => state === 'waits') ?? false

export function TurnOn({ area, me, part, all, at, refresh, goesTo }: TurnProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const answer = useRef<Turned | null>(null)
  const title = titleOf(texts, part.name)
  const words = partOf(part.name)
  const lacking = lackingOf(part, all)
  const locked = lockedUnder(part, all)
  const lockedWords = t('newParts.needs.locked', { parts: titlesOf(texts, locked.map(({ name }) => name)) })
  const more = part.needs.filter((need) => !need.must && !need.isThere)
  const saw = useSaw(togetherWith(part, all).map((one) => ({ part: one.name, on: true, replaces: one.change?.number ?? null })))
  // such as the part without which nobody adds a connection on the page of the connections
  const besides = (words?.beside ?? []).filter((name) => all.get(name)?.state === 'off' && !part.lacks.some((one) => one === name))
  return (
    <>
      <ReasonDialog
        label={t('newParts.turnOn')}
        named={t('newParts.turnOn.named', { part: title })}
        offBecause={lacking.length > 0 || locked.length > 0 ? `${id}-lacks` : null}
        title={t('newParts.turnOn.title', { part: title })}
        confirm={t('newParts.turnOn.now')}
        confirmLook="main"
        reasonLabel={t('newParts.why')}
        onOpen={() => {
          saw.open()
          answer.current = null
        }}
        send={async (reason) => {
          answer.current = await saw.send((parts) => client('new_parts.turn', { params: { area: area.id }, body: { parts, reason } }))
        }}
        failed={(failure) => <Refused failure={failure} />}
        refresh={refresh}
        at={at}
        hasArrived={({ reason }) => part.state === 'on' && isMine(part, me, reason)}
        said={() => (hasToWait(answer.current) ? t('newParts.said.waits') : t('newParts.said.on', { part: title }))}
        onDone={refresh}
        goesAway={goesTo}
      >
        {words && <p>{wordsIn(texts, words.does)}</p>}
        {part.lacks.length > 0 && <p className="text-label font-medium">{t('newParts.turnOn.with', { count: part.lacks.length, parts: titlesOf(texts, part.lacks) })}</p>}
        {words?.leaves && (
          <p className="text-label">
            <span className="font-medium">{t(`newParts.leaves.${words.leaves.to}`)}: </span>
            {wordsIn(texts, words.leaves.what)}
          </p>
        )}
        {more.map((need, index) => (
          <p key={index} className="text-label">
            {needWords(texts, part.name, need)}
          </p>
        ))}
        {besides.length > 0 && <p className="text-label">{t('newParts.turnOn.beside', { count: besides.length, parts: titlesOf(texts, besides) })}</p>}
        {words && words.tried.with === 'made_up' && (
          <p className="text-label">
            <span className="font-medium">{t('newParts.tried')}: </span>
            {wordsIn(texts, words.tried.how)}
          </p>
        )}
        <p className="text-label text-secondary">{t('newParts.turnOn.then')}</p>
      </ReasonDialog>
      {locked.length > 0 && <p className="mt-1 text-label">{lockedWords}</p>}
      {(lacking.length > 0 || locked.length > 0) && (
        <span id={`${id}-lacks`} className="sr-only">
          {[...lacking.map(({ part: one, need }) => needWords(texts, one.name, need)), ...(locked.length > 0 ? [lockedWords] : [])].join(' ')}
        </span>
      )}
      {/* what a part under it needs stands nowhere else in this row */}
      {lacking.filter((one) => one.part !== part).map(({ part: one, need }, index) => (
        <p key={index} className="mt-1 text-label">
          {titleOf(texts, one.name)}: {needWords(texts, one.name, need)} <SetUp area={area} kind={need.kind} />
        </p>
      ))}
    </>
  )
}

/** On, with the switch that asks before it does it. */
export function TurnOff({ label, ...props }: TurnProps & { label: string }) {
  const texts = useTexts()
  const [isOpen, setOpen] = useState(false)
  const opens = useOpensLater<void>(() => setOpen(true))
  return (
    <>
      <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-label pointer-coarse:min-h-11">
        <Switch isOn onTurn={() => opens.press()} aria-label={texts.t('newParts.switch', { state: label, part: titleOf(texts, props.part.name) })} aria-haspopup="dialog" />
        <span>{label}</span>
      </label>
      {isOpen && <BeforeOff {...props} close={() => setOpen(false)} />}
    </>
  )
}

export function BeforeOff({ area, me, part, at, refresh, goesTo, close }: TurnProps & { close(): void }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const answer = useRef<Turned | null>(null)
  const title = titleOf(texts, part.name)
  const stops = useAnswer('new_parts.stops', { params: { area: area.id, part: part.name } })
  /** Pressed before that was read: the press does nothing, and says so. */
  const [isEarly, setEarly] = useState(false)
  const saw = useSaw(part.change?.number ?? null)
  const again = (): void => {
    void stops.refresh()
    refresh()
  }
  const failed = (failure: Failure) => <Refused failure={failure} />
  return (
    <Asking
      look="danger"
      title={t('newParts.turnOff.title', { part: title })}
      confirm={t('newParts.turnOff.now')}
      reasonLabel={t('newParts.why')}
      // nobody turns it off before they could read what stands still
      isReady={() => {
        setEarly(stops.data === undefined)
        return stops.data !== undefined
      }}
      send={async (reason) => {
        answer.current = await saw.send((replaces) => client('new_parts.turn', { params: { area: area.id }, body: { parts: [{ part: part.name, on: false, replaces }], reason, knows: stops.data!.stops.map(({ code }) => code) } }))
      }}
      failed={failed}
      refresh={again}
      at={at}
      hasArrived={({ reason }) => part.state === 'off' && isMine(part, me, reason)}
      said={() => (hasToWait(answer.current) ? t('newParts.said.waits') : t('newParts.said.off', { part: title }))}
      onDone={refresh}
      goesAway={goesTo}
      close={close}
    >
      <KnownPart known={stops}>{stops.data && <Stops stops={stops.data.stops} isChannels={part.name === 'channels'} />}</KnownPart>
      <p role="alert" className="text-label font-medium empty:hidden">
        {isEarly && t(stops.data ? 'newParts.turnOff.again' : 'newParts.turnOff.early')}
      </p>
    </Asking>
  )
}

/** What stands still, and that all of it goes on again. */
export function Stops({ stops, isChannels }: { stops: ReadonlyArray<Parameters<typeof stopWords>[1]>; isChannels: boolean }) {
  const texts = useTexts()
  const { t } = texts
  if (stops.length === 0) return <p>{t('newParts.turnOff.nothing')}</p>
  return (
    <div className="space-y-2">
      <ul className="list-disc space-y-1 ps-5">
        {stops.map((one) => (
          <li key={one.what} className="wrap-anywhere">
            {stopWords(texts, one)}
          </li>
        ))}
      </ul>
      <p>{t('newParts.turnOff.then')}</p>
      {isChannels && <p>{t('newParts.turnOff.channels')}</p>}
    </div>
  )
}
