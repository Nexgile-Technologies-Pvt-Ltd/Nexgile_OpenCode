/** All systems with which agents can work without anybody having to write something: found by their name, or by the task, "send a mail". */
import { type AppSummary, loadSummaries, type SystemSummary } from '@nexgile/agent-connectors/late'
import { type Group, GROUPS } from '@nexgile/agent-connectors/schema'
import { Fragment, memo, type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { addPath, connectionsPath, onePath } from '../../connections/address.ts'
import { kindName } from '../../connections/kind-names.ts'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Page, Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { cataloguePath, systemPath } from '../address.ts'
import { Mark, StatePill } from '../parts.tsx'
import { type Card, Catalogue } from '../catalogue.ts'
import { connectedIn, type Connected, isFree, systemState } from '../state.ts'
import { isWebFound, placeOfWeb, websIn, webState } from '../web.ts'
import { AskForSystem } from './AskForSystem.tsx'
import { SystemPanel } from './SystemPanel.tsx'

/** A person who writes does not want a new address with each letter, and a browser takes only a hundred of them in half a minute. */
const WRITTEN_MS = 400
const NONE: readonly Connected[] = []

interface Asked {
  find: string
  group: Group | null
  system: string | null
}
function askedIn(query: URLSearchParams): Asked {
  const group = query.get('group')
  return { find: query.get('find') ?? '', group: GROUPS.find((one) => one === group) ?? null, system: query.get('system') }
}

/** All that every system can do, kept for the next time that somebody opens the page. */
let whole: readonly AppSummary[] | null = null
/** The list stands there at once, and what the systems can do comes after it: that is many times as much, and only the search and an open system need it. */
function useApps(systems: readonly SystemSummary[]): { apps: readonly AppSummary[]; isWhole: boolean } {
  const [known, setKnown] = useState(whole)
  const [fault, setFault] = useState<{ error: unknown } | null>(null)
  useEffect(() => {
    if (known) return
    let isGone = false
    loadSummaries().then(
      (all) => {
        whole = all
        if (!isGone) setKnown(all)
      },
      (error: unknown) => {
        if (!isGone) setFault({ error })
      },
    )
    return () => {
      isGone = true
    }
  }, [known])
  // the frame around the page says so, as for a page whose code does not come
  if (fault) throw fault.error
  const alone = useMemo(() => systems.map((one) => ({ ...one, actions: [], starts: [] })), [systems])
  return { apps: known ?? alone, isWhole: known !== null }
}

/** `systems`: those of the catalogue, which are loaded beside the code of this page. `above`: the way to the other lists of this page. */
export function CataloguePage({ systems, area, above }: { systems: readonly SystemSummary[]; area: AreaOfMe; above?: ReactNode }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const place = usePlace()
  const { apps, isWhole } = useApps(systems)
  const catalogue = useMemo(() => new Catalogue(apps), [apps])
  // a group in which nothing is yet would be a button that leads to nothing
  const groups = useMemo(() => GROUPS.filter((one) => apps.some(({ group }) => group === one)), [apps])
  const known = useAnswer('connections.list', { params: { area: area.id } })
  const [asked, setAsked] = useState<Asked>(() => askedIn(address.query()))
  // the button "back", or the link to this page in the navigation
  useEffect(() => setAsked(askedIn(address.query())), [address, place])
  const path = cataloguePath(area.id, asked)
  useEffect(() => {
    const timer = setTimeout(() => `/${path}` !== address.here() && address.go(path, { replace: true }), WRITTEN_MS)
    return () => clearTimeout(timer)
  }, [address, path])

  const bySystem = useMemo(() => Map.groupBy(connectedIn(known.data?.connections ?? []), ({ ready }) => ready.app), [known.data])
  const used = [...bySystem.keys()].sort().join(' ')
  const [text, group] = [useDeferredValue(asked.find), useDeferredValue(asked.group)]
  const cards = useMemo(() => catalogue.find({ text, group, inUse: new Set(used.split(' ')) }), [catalogue, text, group, used])
  const hasWeb = isHere({ feature: 'web' }, area)
  const webs = websIn(known.data?.connections ?? [])
  const isWebShown = hasWeb && group === null && isWebFound(text, `${t('connections.web')} ${t('connections.web.finds')}`)
  const webAt = isWebShown ? placeOfWeb(cards, { name: t('connections.web'), isUsed: webs.length > 0, inUse: new Set(used.split(' ')), isSearch: text.trim() !== '' }) : cards.length
  const [found, all] = [cards.length + (isWebShown ? 1 : 0), catalogue.apps.length + (hasWeb ? 1 : 0)]
  const count = found === all ? t('connections.count', { count: all }) : t('connections.count.of', { found, all })
  // a search in the names alone would say that nothing is there
  const isSearching = !isWhole && text.trim() !== ''
  useHeard(() => (isSearching ? null : found === 0 ? t('connections.find.none') : count), { when: `${text.trim()} ${group}` })

  const focusOn = useFocusAfterDrawing()
  const panel = useRef<HTMLHeadingElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const chosen = catalogue.apps.find(({ id }) => id === asked.system)
  const choose = useMemo(() => (system: string) => {
    setAsked((before) => ({ ...before, system }))
    focusOn(() => panel.current)
  }, [focusOn])
  return (
    <Page
      title={t('connections.ready')}
      above={above}
      known={known}
      actions={<AskForSystem suggested={found === 0 ? text : ''} />}
    >
      <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('connections.about')}</p>
      <div className="mb-4 flex flex-wrap items-end gap-x-4 gap-y-3">
        <label className="w-full text-label sm:w-72">
          <span className="mb-1 block text-secondary">{t('connections.find')}</span>
          <input ref={search} type="search" value={asked.find} maxLength={200} onChange={({ target: { value: find } }) => setAsked((before) => ({ ...before, find }))} className={FIELD} />
        </label>
        <div role="group" aria-label={t('connections.groups')} className="flex flex-wrap gap-1">
          {([null, ...groups] as const).map((one) => (
            <Button key={one ?? 'all'} aria-pressed={asked.group === one} onClick={() => setAsked((before) => ({ ...before, group: one }))} className="aria-pressed:border-accent aria-pressed:bg-fill-selected">
              {t(`connections.group.${one ?? 'all'}`)}
            </Button>
          ))}
        </div>
        {!isSearching && <p className="ms-auto pb-2 text-label text-secondary">{count}</p>}
      </div>
      {isSearching ? (
        <Waiting />
      ) : found === 0 ? (
        <div className="space-y-3 rounded-lg border border-subtle bg-paper px-4 py-4">
          <p className="font-medium">{t('connections.find.none')}</p>
          <p className="text-label text-secondary">{t('connections.find.none.more')}</p>
          <Button
            onClick={() => {
              setAsked({ find: '', group: null, system: null })
              search.current?.focus()
            }}
          >
            {t('connections.find.clear')}
          </Button>
        </div>
      ) : (
        <ul aria-label={t('connections.ready')} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
          {[cards.slice(0, webAt), cards.slice(webAt)].map((some, index) => (
            <Fragment key={index}>
              {index === 1 && isWebShown && <WebCard area={area.id} webs={webs} />}
              {some.map((card) => (
                <SystemCard key={card.app.id} area={area.id} catalogue={catalogue} card={card} language={language} connections={bySystem.get(card.app.id) ?? NONE} isChosen={card.app.id === asked.system} choose={choose} />
              ))}
            </Fragment>
          ))}
        </ul>
      )}
      {chosen && !isWhole && <Waiting />}
      {chosen && isWhole && <SystemPanel key={chosen.id} heading={panel} area={area} app={chosen} connections={bySystem.get(chosen.id) ?? NONE} known={known} timeZone={known.data?.timeZone} />}
      {chosen && <AreaClock timeZone={known.data?.timeZone} />}
    </Page>
  )
}

interface SystemCardProps {
  area: string
  catalogue: Catalogue
  card: Card
  language: 'en' | 'de'
  connections: readonly Connected[]
  isChosen: boolean
  choose(system: string): void
}
/** There may be a thousand, and none of them changes while somebody writes into the search. */
const SystemCard = memo(function SystemCard({ area, catalogue, card: { app, found }, language, connections, isChosen, choose }: SystemCardProps) {
  const { t } = useTexts()
  return (
    <li className={`flex flex-col rounded-xl border bg-paper [content-visibility:auto] [contain-intrinsic-size:auto_7rem] ${isChosen ? 'border-accent' : 'border-subtle'}`}>
      <button type="button" aria-pressed={isChosen} onClick={() => choose(app.id)} className="flex w-full grow items-start gap-3 rounded-xl px-3 py-3 text-start hover:bg-fill-hover">
        <Mark name={app.name} />
        <span className="min-w-0">
          <span className="block font-semibold break-words">{app.name}</span>
          <span className="mb-1.5 block text-label break-words text-secondary">{app.short[language]}</span>
          <StatePill state={systemState(connections)} isFree={isFree(app)} />
        </span>
      </button>
      {found.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 border-t border-subtle px-3 py-1 text-label">
          {found.map(({ kind, id }) => (
            <li key={`${kind}/${id}`} className="min-w-0">
              <Link to={systemPath(area, app.id, { [kind]: id })} className="inline-flex min-h-8 items-center break-words underline underline-offset-2 pointer-coarse:min-h-11">
                {catalogue.titleOf(app.id, { kind, id }, language)}
                <span className="sr-only"> {t('connections.found.in', { system: app.name })}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
})

/** The web has no actions of its own to look at, so its card leads to the form, to the one connection, or to the list with all of them. */
function WebCard({ area, webs }: { area: string; webs: ReturnType<typeof websIn> }) {
  const { t } = useTexts()
  const state = webState(webs)
  const [only, ...others] = webs
  const to = !only ? addPath(area, { kind: 'web' }) : others.length === 0 ? onePath(area, only.name) : connectionsPath(area, kindName(t, 'web'))
  return (
    <li className="flex flex-col rounded-xl border border-subtle bg-paper">
      <Link to={to} className="flex w-full grow items-start gap-3 rounded-xl px-3 py-3 text-start hover:bg-fill-hover">
        <Mark name={t('connections.web')} />
        <span className="min-w-0">
          <span className="block font-semibold break-words">{t('connections.web')}</span>
          <span className="mb-1.5 block text-label break-words text-secondary">{t('connections.web.short')}</span>
          {state === 'no_key' ? <Pill tone="info">{t('connections.web.state.no_key')}</Pill> : <StatePill state={state} />}
        </span>
      </Link>
    </li>
  )
}
