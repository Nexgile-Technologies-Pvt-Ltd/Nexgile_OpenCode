/**
 * The way back from a yes or a no, as long as it does not count (docs/agents/approvals.md#i-have-pressed-the-wrong-one). It lies at the bottom of the window, over every page, because whoever
 * has decided stands before the next request already. Whoever works with the keyboard presses Ctrl and Z, as everywhere else.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { ApiError, type Client } from '../api/client.ts'
import { standing } from '../inbox/standing.ts'
import { areaPath } from '../state/address.ts'
import { useConsole, useNow, useTexts } from '../state/console.tsx'
import type { Held, HeldState } from '../state/held.ts'
import { Button } from '../ui/Button.tsx'
import { errorText, useWasSignedOut } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { aheadIn } from '../ui/time.ts'
import { Icon } from '../ui/Icon.tsx'
import { useHeard } from '../ui/Voice.tsx'
import { useRoom } from './held-room.ts'

/** With less than this, another button would only be one more that can be pressed by mistake: it counts by itself before, and the bar goes. */
const LONG_MS = 15_000
/** What a mouse and a keyboard have, and a phone does not. */
const IS_MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
const KEYS = IS_MAC ? '⌘Z' : 'Ctrl+Z'

/** So long until it asks once more what holds, as long as the connection is gone. */
const LOOK_MS = 1000

async function takeBack(client: Client, { area, approvals }: Held): Promise<HeldState> {
  const answers = await Promise.all(approvals.map((approval) => client('approvals.take_back', { params: { area, approval } })))
  // one that a press before this one has taken back already is no word of theirs any more
  const late = answers.filter(({ outcome, problem }) => outcome !== 'taken' && problem?.code !== 'not_said').length
  return late === approvals.length ? { kind: 'late' } : { kind: 'back', late }
}

/** What became of it, as the Runtime has it now. Null: nobody knows yet. */
async function whatHolds(client: Client, { area, approvals }: Held, isBack: boolean): Promise<HeldState | null> {
  try {
    const all = await Promise.all(approvals.map((approval) => client('approvals.get', { params: { area, approval } })))
    const said = all.filter(({ decisions }) => standing(decisions).some(({ isMine }) => isMine))
    if (said.some(({ state, countsAt }) => state === 'open' && countsAt !== null)) return { kind: 'error', isBack, error: null }
    if (!isBack && said.length > 0) return { kind: 'counts' }
    return isBack && said.length === approvals.length ? { kind: 'late' } : { kind: 'back', late: said.length }
  } catch (error) {
    return error instanceof ApiError && error.code !== 'not_signed_in' ? { kind: 'error', isBack, error } : null
  }
}

/** In a field for text, these keys take back what was written there. */
const isField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !/^(?:button|checkbox|radio|range|submit|file)$/.test(target.type)))

export function HeldBar() {
  const { held, address, client } = useConsole()
  const { t } = useTexts()
  const all = useSyncExternalStore(held.subscribe, () => held.all, () => held.all)
  const place = useSyncExternalStore(address.subscribe, address.get, address.get)
  const first = useRef(place)
  const box = useRef<HTMLElement>(null)
  useRoom(box, address, place)
  // whoever goes on has read what became of it
  useEffect(() => {
    if (first.current === place) return
    for (const { id, state } of held.all) if (state.kind === 'back' || state.kind === 'late') held.drop(id)
  }, [place])

  /** Whoever presses twice sends it once. `isBack`: to take it back. Otherwise they do not want to wait until it counts. */
  const send = async (one: Held, isBack: boolean): Promise<void> => {
    const now = held.all.find(({ id }) => id === one.id)?.state.kind
    if (now !== 'waits' && now !== 'error') return
    held.become(one.id, { kind: 'sends' })
    try {
      if (isBack) held.become(one.id, await takeBack(client, one))
      else {
        await one.now()
        const holds = await whatHolds(client, one, isBack)
        if (!holds) throw new TypeError('The Runtime did not say whether it counts.')
        held.become(one.id, holds)
      }
    } catch (error) {
      if (error instanceof ApiError) return held.become(one.id, { kind: 'error', isBack, error })
      held.become(one.id, { kind: 'unsure', isBack })
      while (held.all.some(({ id }) => id === one.id)) {
        const holds = await whatHolds(client, one, isBack)
        if (holds) return held.become(one.id, holds)
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
      }
    }
  }
  useEffect(() => {
    const press = (event: KeyboardEvent): void => {
      if (event.key.toLowerCase() !== 'z' || !(IS_MAC ? event.metaKey : event.ctrlKey) || event.shiftKey || event.altKey || event.defaultPrevented || isField(event.target)) return
      const newest = held.all.findLast(({ state }) => state.kind === 'waits')
      if (!newest) return
      event.preventDefault()
      void send(newest, true)
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])
  return (
    <section ref={box} aria-label={t('held.title')} data-held className="pointer-events-none fixed inset-x-0 bottom-0 z-dropdown flex flex-col items-center gap-2 px-3 pb-3 print:hidden max-sm:*:not-last:hidden">
      {all.map((one) => (
        <Row key={one.id} one={one} send={(isBack) => void send(one, isBack)} />
      ))}
    </section>
  )
}

function Row({ one, send }: { one: Held; send(isBack: boolean): void }) {
  const { held, voice } = useConsole()
  const { t, language } = useTexts()
  const now = useNow(250)
  const box = useRef<HTMLDivElement>(null)
  const { id, area, approvals, deed, said, until, longMs, state } = one
  const count = approvals.length
  const left = until - now
  const isOver = (state.kind === 'waits' && left <= 0) || state.kind === 'counts'
  const hadFocus = useRef(false)
  const wasSignedOut = useWasSignedOut(state.kind === 'error' ? state.error : null)
  const gone = (): void => {
    // the button that had the focus is gone
    if (box.current?.contains(document.activeElement)) document.querySelector<HTMLElement>('main')?.focus()
    held.drop(id)
  }
  useEffect(() => {
    if (!isOver) return
    gone()
    if (state.kind === 'counts') voice.say(t('held.counts.now'))
  }, [isOver])
  const isSettled = state.kind === 'back' || state.kind === 'late' || (state.kind === 'error' && left <= 0)
  useEffect(() => {
    if (isSettled && hadFocus.current) box.current?.querySelector<HTMLElement>('a')?.focus()
  }, [isSettled])

  const became =
    state.kind === 'back' ? [deed === null ? t('held.back.many', { count: count - state.late }) : t('held.back.one', { deed }), state.late > 0 && t('held.back.late', { count: state.late })].filter(Boolean).join(' ')
    : state.kind === 'late' ? t('held.late', { what: said })
    : state.kind === 'unsure' ? t('held.unsure')
    : state.kind === 'error' ? wasSignedOut ? t('shell.error.wasSignedOut') : [t(state.isBack ? 'held.error' : 'held.error.now'), state.error !== null && t(errorText(state.error))].filter(Boolean).join(' ')
    : ''
  useHeard(() => became || t('held.heard', { what: said, ahead: aheadIn(language, longMs), keys: IS_MAC ? t('held.keys.mac') : t('held.keys') }), { when: state.kind === 'sends' ? 'waits' : state.kind, isAnswer: true })

  const isOff = state.kind === 'sends' || state.kind === 'unsure'
  return (
    <div
      ref={box}
      data-held-state={state.kind}
      onFocus={() => void (hadFocus.current = true)}
      onBlur={() => void (hadFocus.current = false)}
      className="pointer-events-auto flex w-full max-w-2xl flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-floating px-4 py-3 text-label shadow-lg"
    >
      {isSettled ? (
        <>
          <p className="min-w-0 flex-1 basis-60 break-words">{became}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link to={areaPath(area, 'inbox', ...(count === 1 ? approvals : []))} className="font-medium underline underline-offset-2">
              {t(count === 1 ? 'held.open' : 'held.open.many')}
            </Link>
            <Button onClick={gone}>{t('shell.left.close')}</Button>
          </div>
        </>
      ) : (
        <>
          <div className="min-w-0 flex-1 basis-60">
            <p className="font-medium break-words">{said}</p>
            <p className="text-secondary">{left > 0 ? t('held.counts', { ahead: aheadIn(language, left) }) : t('held.counts.now')}</p>
            <div role="alert" className="empty:hidden">
              {(state.kind === 'error' || state.kind === 'unsure') && <p className="font-medium text-destructive">{became}</p>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {longMs > LONG_MS && (
              <Button disabled={isOff} onClick={() => send(false)}>
                {t('held.now')}
              </Button>
            )}
            <Button look="main" disabled={isOff} aria-keyshortcuts={IS_MAC ? 'Meta+Z' : 'Control+Z'} onClick={() => send(true)}>
              {t('held.takeBack')}
            </Button>
            <kbd aria-hidden className="font-sans text-secondary pointer-coarse:hidden">{KEYS}</kbd>
            {longMs > LONG_MS && (
              <Button title={t('held.away')} aria-label={t('held.away')} disabled={isOff} onClick={gone} className="border-transparent bg-transparent px-2">
                <Icon name="cross" />
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
