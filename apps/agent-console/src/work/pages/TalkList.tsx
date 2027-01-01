/** The own conversations, the one with the newest message first, with a search in everything that was said. Beside a conversation it has the agents above it. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useEffect, useId, useState, type ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { AgentTile } from '../../chat/pages/AgentTile.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { workPath } from '../../state/address.ts'
import type { Known } from '../../state/answers.ts'
import { EVERY_MS, useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, MayCome } from '../../ui/Page.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { groupOf } from '../groups.ts'
import { FEW } from '../useFound.tsx'
import type { Agent } from './ChooseAgent.tsx'

type Conversation = Answer<'conversations.list'>['conversations'][number]

const PAGE = 40
/** A search looks into some conversations at a time. So many times it goes on by itself while it has found only a few. */
const [BY_ITSELF, ENOUGH] = [5, 8]
const REST_MS = 300
/** Older pages change seldom, and there can be many of them. */
const OLDER_EVERY_MS = 10 * EVERY_MS

export interface TalkListProps {
  area: AreaOfMe
  agents: Pick<Known<Answer<'conversations.agents'>>, 'data' | 'error'>
  /** The conversation that is open. */
  open: string | null
  /** The agent with whom the person talks now, or is about to. */
  chosen: Pick<Agent, 'package' | 'agent'> | null
  isWide: boolean
  /** Goes up when something of a conversation has changed here. */
  changes: number
}

export function TalkList({ area, agents, open, chosen, isWide, changes }: TalkListProps) {
  const { t } = useTexts()
  const id = useId()
  const [text, setText] = useOpened('find a talk', '')
  const [search, setSearch] = useState(startOf(text.trim(), 200))
  useEffect(() => {
    const timer = setTimeout(() => setSearch(startOf(text.trim(), 200)), REST_MS)
    return () => clearTimeout(timer)
  }, [text])
  const talks = (
    <>
      <form
        role="search"
        className="relative"
        onSubmit={(event) => {
          event.preventDefault()
          setSearch(startOf(text.trim(), 200))
        }}
      >
        <label htmlFor={`${id}-search`} className="sr-only">
          {t('work.talks.search')}
        </label>
        <Icon name="search" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-secondary" />
        <input id={`${id}-search`} type="search" maxLength={200} value={text} placeholder={t('work.talks.search')} onChange={(event) => setText(event.target.value)} className={`${FIELD} ps-9`} />
      </form>
      {isWide && search === '' && (agents.data ? agents.data.agents.length > 0 && <Agents area={area} agents={agents.data.agents} chosen={chosen} /> : <MayCome known={agents} />)}
      <Pages key={search} area={area} search={search} open={open} changes={changes} />
    </>
  )
  if (!isWide) {
    return (
      <section aria-labelledby={`${id}-talks`} className="space-y-3 border-t border-subtle bg-sunken px-4 py-5">
        <h2 id={`${id}-talks`} className="text-label-lg font-semibold">
          {t('work.talks')}
        </h2>
        {talks}
      </section>
    )
  }
  return (
    <nav aria-label={t('work.talks')} className="sticky top-14 max-h-[calc(100dvh-3.5rem)] w-72 shrink-0 space-y-3 overflow-y-auto border-e border-subtle bg-sunken p-3 print:hidden">
      <LinkButton look="main" to={workPath(area.id, 'chat')}>
        <Icon name="plus" />
        {t('work.talks.new')}
      </LinkButton>
      {talks}
    </nav>
  )
}

const HEADING = 'px-2 pt-2 pb-1 text-label font-semibold text-secondary'
const LINE = 'rounded-lg px-2 py-1.5 hover:bg-fill-hover aria-[current]:bg-accent-tint pointer-coarse:min-h-11'

function Agents({ area, agents, chosen }: Pick<TalkListProps, 'area' | 'chosen'> & { agents: readonly Agent[] }) {
  const { t } = useTexts()
  const id = useId()
  const isLong = agents.length > FEW
  const isChosen = (agent: Agent): boolean => chosen?.package === agent.package && chosen.agent === agent.agent
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={HEADING}>
        {t('work.agents')}
      </h2>
      <ul>
        {agents.filter((agent) => !isLong || isChosen(agent)).map((agent) => (
          <li key={`${agent.package} ${agent.agent}`}>
            <Link to={workPath(area.id, 'chat', 'new', agent.package, agent.agent)} aria-current={isChosen(agent) ? 'true' : undefined} className={`flex min-w-0 items-center gap-3 ${LINE}`}>
              <AgentTile title={agent.title} />
              <span className="min-w-0">
                <span className="block font-semibold break-words">{visible(agent.title)}</span>
                {agent.description !== null && <span className="line-clamp-2 text-label break-words text-secondary">{visible(agent.description)}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {isLong && (
        <Link to={workPath(area.id, 'chat')} className={`flex items-center underline underline-offset-2 ${LINE}`}>
          {t('work.agents.all')}
        </Link>
      )}
    </section>
  )
}

function Pages({ area, search, open, changes }: Pick<TalkListProps, 'area' | 'open' | 'changes'> & { search: string }) {
  const { t } = useTexts()
  const [count, setCount] = useState(1)
  return (
    <ul aria-label={t('work.talks')} data-tour-at="talks">
      <OnePage area={area} search={search} open={open} changes={changes} before={null} left={count} behind={null} found={0} onMore={() => setCount(count + 1)} />
    </ul>
  )
}

interface OnePageProps extends Pick<TalkListProps, 'area' | 'open' | 'changes'> {
  search: string
  before: string | null
  /** So many pages are shown from here on, with this one. */
  left: number
  /** The heading under which the last one above stands. */
  behind: TextKey | null
  /** So many stand above. */
  found: number
  onMore(): void
}

/** Each page asks for what is behind the one above it, so that a new conversation moves the others down, and none is missing or there twice. */
function OnePage({ area, search, open, changes, before, left, behind, found, onMore }: OnePageProps) {
  const { t } = useTexts()
  const now = useNow(60_000)
  const known = useAnswer('conversations.list', { params: { area: area.id }, query: { limit: PAGE, ...(before !== null && { before }), ...(search !== '' && { search }) } }, before === null ? {} : { every: OLDER_EVERY_MS })
  const { data, refresh } = known
  useEffect(() => {
    if (changes > 0) void refresh()
  }, [changes])
  const all = found + (data?.conversations.length ?? 0)
  const next = data?.next ?? null
  const isLast = left <= 1
  const goesOn = isLast && next !== null && search !== '' && all < ENOUGH && found >= 0
  const [times, setTimes] = useState(0)
  useEffect(() => {
    if (!goesOn || times >= BY_ITSELF) return
    setTimes(times + 1)
    onMore()
  }, [goesOn, next])
  const isDone = isLast && data !== undefined && !goesOn
  useHeard(() => (isDone && search !== '' ? t('work.talks.found', { count: all }) : null), { when: `${search} ${all}`, isAnswer: true })
  if (!data) return <li className="px-2 py-2"><KnownPart known={known} /></li>
  const lines: ReactNode[] = []
  let last = behind
  for (const one of data.conversations) {
    const group = groupOf(Date.parse(one.lastAt), now)
    if (group !== last) lines.push(<li key={group} className={HEADING}>{t(group)}</li>)
    last = group
    lines.push(<Line key={one.id} area={area.id} conversation={one} isOpen={one.id === open} />)
  }
  return (
    <>
      {lines}
      {all === 0 && isDone && next === null && <li className="px-2 py-2 text-label text-secondary">{t(search === '' ? 'work.talks.none' : 'work.talks.notFound')}</li>}
      {next !== null && (isLast ? (
        <li className="px-2 py-2">
          <Button onClick={onMore}>{t(search === '' ? 'work.talks.more' : 'work.talks.lookOn')}</Button>
        </li>
      ) : (
        <OnePage key={next} area={area} search={search} open={open} changes={changes} before={next} left={left - 1} behind={last} found={all} onMore={onMore} />
      ))}
    </>
  )
}

function Line({ area, conversation: { id, title, state, isAtWork, excerpt }, isOpen }: { area: string; conversation: Conversation; isOpen: boolean }) {
  const { t } = useTexts()
  const stands: TextKey | null = state === 'waits' ? 'work.talks.waits' : isAtWork ? 'work.talks.works' : null
  return (
    <li>
      <Link to={workPath(area, 'chat', id)} aria-current={isOpen ? 'page' : undefined} className={`block break-words ${LINE} aria-[current=page]:font-semibold`}>
        <bdi>{title ? visible(title) : t('work.talks.untitled')}</bdi>
        {excerpt != null && <bdi className="line-clamp-2 text-label font-normal text-secondary">{visible(excerpt)}</bdi>}
        {stands && (
          <span className="flex items-center gap-1.5 text-label font-normal text-secondary">
            <Dot tone="waiting" />
            {t(stands)}
          </span>
        )}
      </Link>
    </li>
  )
}
