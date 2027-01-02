/**
 * "Look before you share" (SHW-4): what leaves the workspace, as the runner would send it now (`sharedChats.look`), and what the author leaves out: everything
 * until now, how files changed, or single messages and steps. What may hold personal data is left out until somebody looked at it and lets it through.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Search } from 'lucide-react'
import type { SharedChatHides, SharedChatLook, SharedChatLookItem } from '@nexgile/platform-client'
import { usePageSearch } from '@nexgile/ui/page-search'
import { SecondaryButton } from '../../pages/page-parts'
import { formatList } from '../../format'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import type { AgentsProblem } from '../agents/agents-errors'
import { fromHere, isLeavingOut, kindWords, type LookRow, rowsOf, withAll, withItem } from './panel-model'
import type { ChatShareStore } from './share-store'
import { holdsWords } from '../../shell/find-words'

const SMALL = 'min-h-8 px-3 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'
const LINE = 'group/line flex min-h-9 min-w-0 items-center gap-2.5 border-b border-subtle py-1.5 max-sm:min-h-11 pointer-coarse:min-h-11'
const TINY = 'shrink-0 rounded-full px-2.5 py-0.5 text-caption font-medium'
const LINK = 'rounded-sm text-label-sm font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50 max-sm:min-h-11 pointer-coarse:min-h-11'
/** Those that may hold personal data, before the rest of them is asked for. */
const FOUND_FIRST = 5
/** Messages and steps at a time, the last ones first. */
const PAGE = 50
/** From so many on they can be searched. */
const SEARCH_FROM = 20

const KIND_KEYS: Record<SharedChatLookItem['kind'], string> = { message: 'cloud.sharedChat.share.item.message', answer: 'cloud.sharedChat.share.item.answer', step: 'cloud.sharedChat.share.item.step', plan: 'cloud.sharedChat.share.item.plan' }

type Look = { look: SharedChatLook; with: SharedChatHides }

interface LookCardProps {
  chatId: string
  isWorking: boolean
  hides: SharedChatHides
  /** The one that the person sees; null while the chat is not shared. */
  revision: number | null
  /** Keeps a choice, and says which revision it is now. */
  onHides(hides: SharedChatHides, revision: number | null): Promise<number | null | 'refused'>
  isAskable: boolean
  store: ChatShareStore
  problemOf(error: unknown): AgentsProblem
  onTitle(title: string): void
}

export function LookCard({ chatId, isWorking, hides: kept, revision, onHides, isAskable, store, problemOf, onTitle }: LookCardProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<Look | null>(null)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  /** What was chosen and is not kept yet: several presses in a row are kept one after the other. */
  const [wanted, setWanted] = useState<SharedChatHides | null>(null)
  const next = useRef<SharedChatHides | null>(null)
  const isKeeping = useRef(false)
  const keep = useRef(onHides)
  useEffect(() => { keep.current = onHides }, [onHides])
  const hides = wanted ?? kept

  const choose = useCallback((to: SharedChatHides | null) => {
    if (!to) return
    setWanted(to)
    next.current = to
    if (isKeeping.current) return
    isKeeping.current = true
    void (async () => {
      let seen: number | null | 'refused' = revision
      while (next.current && seen !== 'refused') {
        const one: SharedChatHides = next.current
        next.current = null
        seen = await keep.current(one, seen)
      }
      next.current = null
      isKeeping.current = false
      setWanted(null)
    })()
  }, [revision])

  // Again with each choice, and when the agent has done something: the runner looks only at what is new
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let isOver = false
    store.look(chatId, hides).then((look) => {
      if (isOver) return
      setState({ look, with: hides })
      setProblem(null)
      onTitle(look.title)
    }, (error: unknown) => { if (!isOver) setProblem(problemOf(error)) })
    return () => { isOver = true }
  }, [chatId, hides, isWorking, onTitle, problemOf, store, turn])

  const rows = useMemo(() => (state ? rowsOf(state.look.items, hides, state.with) : []), [hides, state])
  return (
    <section className="flex min-w-0 flex-col rounded-xl border border-border p-3" aria-label={t('cloud.sharedChat.share.look.title')} data-share-look={state ? 'ready' : problem ? 'failed' : 'loading'}>
      <h3 className="text-label font-semibold">{t('cloud.sharedChat.share.look.title')}</h3>
      <p className="mb-1.5 mt-1 text-label-sm text-secondary">{t('cloud.sharedChat.share.look.lead')}</p>
      {problem && (
        <div role="alert" className="flex min-w-0 flex-wrap items-center gap-2 py-1.5 text-label-sm" data-share-look-problem="">
          <span className="min-w-0 flex-1 basis-48 text-destructive wrap-anywhere">{t(problem.key, problem.values)}</span>
          <SecondaryButton className={SMALL} onClick={() => { setProblem(null); setTurn((n) => n + 1) }}>{t('cloud.sharedChat.reader.again')}</SecondaryButton>
        </div>
      )}
      {!state && !problem && <p role="status" className="py-1.5 text-label-sm text-secondary">{t('cloud.sharedChat.share.look.loading')}</p>}
      {state && <Looked look={state.look} rows={rows} hides={hides} choose={choose} isAskable={isAskable} />}
    </section>
  )
}

function Looked({ look, rows, hides, choose, isAskable }: { look: SharedChatLook; rows: LookRow[]; hides: SharedChatHides; choose(hides: SharedChatHides | null): void; isAskable: boolean }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useState(false)
  const [isAsked, setFoundOpen] = useState(false)
  const isFoundOpen = usePageSearch() || isAsked
  const { items } = look
  const shown = rows.filter(({ whyNot }) => whyNot === null).length
  const isPastShared = items.length === 0 || hides.until !== items.at(-1)?.id
  const found = rows.filter(({ item }) => item.found !== null)
  const media = [...(look.pictures > 0 ? [t('cloud.sharedChat.share.look.pictures', { count: look.pictures })] : []), ...(look.films > 0 ? [t('cloud.sharedChat.share.look.films', { count: look.films })] : [])]
  if (items.length === 0) return <p className="py-1.5 text-label-sm text-secondary" data-share-look-empty="">{t('cloud.sharedChat.share.look.empty')}</p>
  return (
    <>
      <ul className="flex min-w-0 flex-col">
        <li className="flex min-w-0 flex-col">
          <SwitchLine name="all" isOn={isPastShared} onChange={(isOn) => choose(withAll(items, hides, isOn))} hint={isPastShared ? undefined : t('cloud.sharedChat.share.look.fromNow')} end={
            <button type="button" aria-expanded={isAll} onClick={() => setAll(!isAll)} className={`${LINK} inline-flex items-center gap-1`} data-share-each="">
              <ChevronRight aria-hidden="true" className={`size-3.5 motion-safe:transition-transform ${isAll ? 'rotate-90' : ''}`} />{t('cloud.sharedChat.share.look.each')}
            </button>
          }>
            {shown === rows.length ? t('cloud.sharedChat.share.look.all', { count: rows.length }) : t('cloud.sharedChat.share.look.some', { count: rows.length, shown })}
          </SwitchLine>
          {isAll && <EachOne rows={rows} items={items} hides={hides} choose={choose} />}
        </li>
        {look.files.length > 0 && (
          <li>
            <SwitchLine name="files" isOn={!hides.files} onChange={(isOn) => choose({ ...hides, files: !isOn })} hint={hides.files ? t('cloud.sharedChat.share.look.filesHidden') : undefined}>
              <span title={look.files.join('\n')}>{t('cloud.sharedChat.share.look.files', { count: look.files.length })}</span>
            </SwitchLine>
          </li>
        )}
        {found.slice(0, isFoundOpen ? undefined : FOUND_FIRST).map((row) => <li key={row.item.id}><ItemLine row={row} items={items} hides={hides} choose={choose} isResult /></li>)}
        {found.length > FOUND_FIRST && !isFoundOpen && (
          <li className={LINE}><button type="button" className={LINK} onClick={() => setFoundOpen(true)} data-share-found-more="">{t('cloud.sharedChat.share.look.foundMore', { count: found.length - FOUND_FIRST })}</button></li>
        )}
        {look.secrets > 0 && (
          <li className={LINE} data-share-secrets={look.secrets}>
            <span className={`${TINY} bg-foreground/[0.07]`}>{t('cloud.sharedChat.share.look.hidden')}</span>
            <span className="min-w-0 text-label">{t('cloud.sharedChat.share.look.secrets', { count: look.secrets })}</span>
          </li>
        )}
      </ul>
      {media.length > 0 && <p className="pt-2 text-label-sm text-secondary" data-share-media="">{t('cloud.sharedChat.share.look.media', { what: formatList(media) })}</p>}
      {isAskable && isLeavingOut(rows, hides, look) && <p role="status" className="mt-2 rounded-lg bg-info-tint px-3 py-2 text-label-sm" data-share-askable="">{t('cloud.sharedChat.share.look.askable')}</p>}
    </>
  )
}

function SwitchLine({ name, isOn, isLocked = false, onChange, hint, end, children }: { name: string; isOn: boolean; isLocked?: boolean; onChange(isOn: boolean): void; hint?: string; end?: ReactNode; children: ReactNode }) {
  return (
    <div className={LINE}>
      <label className={`flex min-w-0 flex-1 items-center gap-2.5 ${isLocked ? '' : 'cursor-pointer'}`}>
        <SettingsSwitch checked={isOn} disabled={isLocked} onChange={(event) => onChange(event.target.checked)} data-share-switch={name} />
        <span className="flex min-w-0 flex-col text-label">
          <span className="line-clamp-2 min-w-0 wrap-anywhere">{children}</span>
          {hint && <span className="text-label-sm text-secondary">{hint}</span>}
        </span>
      </label>
      {end}
    </div>
  )
}

/** One message or step, with its own switch. `isResult`: beside the switches for all of it, where the words say what it is. */
function ItemLine({ row: { item, whyNot }, items, hides, choose, isResult = false, end }: { row: LookRow; items: readonly SharedChatLookItem[]; hides: SharedChatHides; choose(hides: SharedChatHides | null): void; isResult?: boolean; end?: ReactNode }) {
  const { t, i18n } = useTranslation()
  const { found } = item
  const isLocked = whyNot === 'locked' || whyNot === 'inside'
  const label = item.label || t('cloud.sharedChat.share.item.noWords')
  const hint = whyNot === 'locked' ? t('cloud.sharedChat.share.look.locked') : whyNot === 'inside' ? t('cloud.sharedChat.share.look.inside') : undefined
  const pill = !found ? null : found.kinds.length > 0 || found.isLocked ? t('cloud.sharedChat.share.look.personal') : t('cloud.sharedChat.share.look.unread')
  // The words of a step stand in the sentence as they are: nothing in them is read as markup
  const [before, after] = t('cloud.sharedChat.share.look.result', { step: '\n' }).split('\n')
  const kinds = found ? kindWords(found.kinds, i18n.language || 'en', t) : ''
  return (
    <SwitchLine
      name={item.id}
      isOn={whyNot === null}
      isLocked={isLocked}
      onChange={(isOn) => choose(withItem(items, hides, item.id, isOn))}
      hint={hint ?? (isResult && kinds ? kinds : undefined)}
      end={<>{end}{pill && <span className={`${TINY} bg-info-tint text-info`} data-share-pill="">{pill}</span>}</>}
    >
      {isResult && item.kind === 'step'
        ? <>{before}<code className="font-mono text-label-sm" title={label}>{label}</code>{after}</>
        : <><span className="text-secondary">{t(KIND_KEYS[item.kind])}</span>{' '}{item.kind === 'step' ? <code className="font-mono text-label-sm">{label}</code> : label}</>}
    </SwitchLine>
  )
}

/** Each message and step, the last ones first on the page, so that a long chat does not begin with a year ago. */
function EachOne({ rows, items, hides, choose }: { rows: LookRow[]; items: readonly SharedChatLookItem[]; hides: SharedChatHides; choose(hides: SharedChatHides | null): void }) {
  const { t } = useTranslation()
  const [count, setCount] = useState(PAGE)
  const [words, setWords] = useState('')
  const matching = rows.filter(({ item }) => holdsWords(words, item.label, ...item.files))
  const older = matching.length - count
  return (
    <div className="mb-2 flex min-w-0 flex-col rounded-lg bg-sunken px-3 py-1" data-share-items={matching.length}>
      {rows.length > SEARCH_FROM && (
        <label className="flex min-w-0 items-center gap-2 rounded-sm border-b border-[color:var(--border-control)] px-1 py-1.5 has-[input:focus-visible]:inset-ring-2 has-[input:focus-visible]:inset-ring-focus">
          <Search aria-hidden="true" className="size-4 shrink-0 text-secondary" />
          <input type="search" value={words} onChange={(event) => { setWords(event.target.value); setCount(PAGE) }} aria-label={t('cloud.sharedChat.share.look.search')} placeholder={t('cloud.sharedChat.share.look.search')} enterKeyHint="search" className="min-h-8 min-w-0 flex-1 bg-transparent text-label outline-none max-sm:min-h-11 pointer-coarse:min-h-11" data-share-search="" />
        </label>
      )}
      {older > 0 && <div className="py-1.5"><button type="button" className={LINK} onClick={() => setCount(count + PAGE)} data-share-older="">{t('cloud.sharedChat.share.look.older', { count: Math.min(PAGE, older) })}</button></div>}
      {matching.length === 0 && <p role="status" className="py-2 text-label-sm text-secondary">{t('cloud.sharedChat.share.look.noMatch')}</p>}
      <ul className="flex min-w-0 flex-col">
        {matching.slice(-count).map((row) => (
          <li key={row.item.id}>
            <ItemLine row={row} items={items} hides={hides} choose={choose} end={row.index > 0 && (
              <button type="button" className={`${LINK} shrink-0 opacity-0 focus-visible:opacity-100 group-hover/line:opacity-100 pointer-coarse:opacity-100`} aria-label={t('cloud.sharedChat.share.look.fromHereOf', { name: row.item.label || t('cloud.sharedChat.share.item.noWords') })} title={t('cloud.sharedChat.share.look.fromHereHint')} onClick={() => choose(fromHere(items, hides, row.item.id))} data-share-from={row.item.id}>
                {t('cloud.sharedChat.share.look.fromHere')}
              </button>
            )} />
          </li>
        ))}
      </ul>
    </div>
  )
}
