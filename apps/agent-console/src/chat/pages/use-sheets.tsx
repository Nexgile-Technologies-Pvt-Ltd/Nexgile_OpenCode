/** Which sheet stands beside a conversation, and when another one comes in its place (docs/agents/sheets.md#beside-the-chat). */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { visible } from '../../ui/outside.ts'
import { allMade, namedIn, type OpenSheet } from '../sheets.ts'
import type { Message } from '../talk.ts'
import type { SheetCardsProps } from './SheetCards.tsx'
import type { SheetPanelProps } from './SheetPanel.tsx'

type Known = Answer<'conversations.sheets'>['sheets']

export interface Sheets {
  /** Null: none. One that was closed on a telephone is still the one that the person means with their next message. */
  open: OpenSheet | null
  isShown: boolean
  isByPerson: boolean
  look(open: OpenSheet): void
  close(): void
  hold(isHeld: boolean): void
  onVersions: SheetPanelProps['onVersions']
  cards: Pick<SheetCardsProps, 'about' | 'open' | 'onOpen'>
  /** Says above the field what the agent sees with the next message. */
  line: ReactNode
  /** Asks what the sheets of the conversation are, as soon as there is one. */
  known: ReactNode
}

/** `isFresh`: the person has just begun the conversation here, so its first answer is news too, also when it was there before the page. */
export function useSheets(params: { area: string; conversation: string }, messages: readonly Message[], at: number | null, isBeside: boolean, isFresh: boolean): Sheets {
  const { t } = useTexts()
  const { address, voice } = useConsole()
  const [open, setOpen] = useState<OpenSheet | null>(null)
  const [isShown, setShown] = useState(false)
  const [isByPerson, setByPerson] = useState(false)
  const [about, setAbout] = useState<Known | undefined>()
  /** The one that the address names, until somebody knows whether it is there. */
  const [named, setNamed] = useState(() => namedIn(address.query()))
  const isHeld = useRef(false)
  const button = useRef<HTMLElement | null>(null)
  const made = useMemo(() => allMade(messages), [messages])
  /** `2/3`: what that version is called. A person can have given it another name than the agent. */
  const [titles, setTitles] = useState<ReadonlyMap<string, string | null>>(new Map())
  const onVersions = useCallback((sheet: number, versions: ReadonlyArray<{ version: number; title: string | null }>): void => setTitles((now) => new Map([...now, ...versions.map(({ version, title }) => [`${sheet}/${version}`, title] as const)])), [])
  const titleOf = ({ sheet, version }: Pick<OpenSheet, 'sheet' | 'version'>): string => {
    const title = titles.has(`${sheet}/${version}`) ? titles.get(`${sheet}/${version}`) : made.get(`${sheet}/${version}`)?.title
    return title == null || title === 'show-sheet' ? t('chat.sheet.unnamed') : visible(title)
  }

  // an answer has made one while the page is open: it comes beside the conversation. Older messages that come in above bring nothing new
  const before = useRef<{ keys: ReadonlySet<string>; first: number } | null>(isFresh ? { keys: new Set(), first: 0 } : null)
  useEffect(() => {
    if (at === null) return
    const was = before.current
    const first = was?.first ?? messages[0]?.number ?? 0
    const own = allMade(messages.filter(({ number }) => number >= first))
    before.current = { first, keys: new Set([...(was?.keys ?? []), ...own.keys()]) }
    const last = was && [...own].filter(([key]) => !was.keys.has(key)).at(-1)?.[1]
    if (!last) return
    voice.say(t('chat.sheet.arrived', { title: last.title === 'show-sheet' ? t('chat.sheet.unnamed') : visible(last.title), version: last.sheet.version }), { from: 'sheet' })
    const isSame = open?.sheet === last.sheet.sheet
    // on a telephone it would cover what the person reads or writes
    if (isHeld.current || (!isBeside && !isSame)) return
    setOpen({ sheet: last.sheet.sheet, version: last.sheet.version, view: isSame ? open.view : {} })
    if (isBeside && !isShown) { setShown(true); setByPerson(false) }
  }, [messages, at === null])

  const heard = useCallback((all: Known): void => {
    setAbout(all)
    setNamed((wanted) => {
      const found = wanted && all.find((one) => one.sheet === wanted.sheet)
      if (found) {
        setOpen((now) => now ?? { sheet: found.sheet, version: Math.min(wanted.version ?? found.version, found.version), view: {} })
        setShown(true)
      }
      return null
    })
  }, [])

  const newest = about?.find((one) => one.sheet === open?.sheet)?.version ?? 0
  const query = open && isShown ? `sheet=${open.sheet}${open.version < newest ? `&version=${open.version}` : ''}` : ''
  useEffect(() => {
    // somebody who loads the page anew, or keeps its address, has the same beside it
    if (named) return
    const all = address.query()
    all.delete('sheet')
    all.delete('version')
    const [way] = address.here().split('?')
    const next = [`${all}`, query].filter((one) => one !== '').join('&')
    const to = `${way!.slice(1)}${next === '' ? '' : `?${next}`}`
    if (`/${to}` !== address.here()) address.go(to, { replace: true, isByPerson: false })
  }, [query, named])

  const look = useCallback((next: OpenSheet): void => setOpen(next), [])
  const onOpen = useCallback((next: { sheet: number; version: number }, pressed: HTMLElement): void => {
    button.current = pressed
    setOpen((now) => (now?.sheet === next.sheet ? { ...now, version: next.version } : { ...next, view: {} }))
    setByPerson(true)
    setShown(true)
  }, [])
  const close = (): void => {
    setShown(false)
    if (isBeside) setOpen(null)
    const back = button.current?.isConnected ? button.current : document.querySelector<HTMLElement>(`[data-sheet-card]`)
    back?.focus({ preventScroll: true })
  }
  const cards = useMemo(() => ({ about, open: open && isShown ? { sheet: open.sheet, version: open.version } : null, onOpen }), [about, open?.sheet, open?.version, isShown, onOpen])
  return {
    open, isShown, isByPerson, look, close, cards, onVersions,
    hold: (held) => { isHeld.current = held },
    line: open && (
      <div className="flex items-center justify-between gap-2 text-label text-secondary" data-open-sheet={open.version}>
        <p className="min-w-0 break-words">{t('chat.sheet.open', { title: titleOf(open), version: open.version })}</p>
        {!isShown && (
          <Button title={t('chat.sheet.leave')} aria-label={t('chat.sheet.leave')} onClick={() => setOpen(null)} className="min-h-8 shrink-0 border-transparent bg-transparent px-2">
            <Icon name="cross" />
          </Button>
        )}
      </div>
    ),
    known: (made.size > 0 || named) && <KnownSheets {...params} made={made.size} onKnown={heard} />,
  }
}

function KnownSheets({ area, conversation, made, onKnown }: { area: string; conversation: string; made: number; onKnown(all: Known): void }) {
  const { data, refresh } = useAnswer('conversations.sheets', { params: { area, conversation } })
  const count = useRef(made)
  useEffect(() => {
    if (count.current !== made) void refresh()
    count.current = made
  }, [made])
  useEffect(() => {
    if (data) onKnown(data.sheets)
  }, [data])
  return null
}
