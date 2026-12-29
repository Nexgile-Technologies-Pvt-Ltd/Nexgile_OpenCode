/**
 * Simulated users (QUA-4, docs/agents/simulated-users.md): who talks with the agent and what they want, one of their conversations, and how
 * the last round went. It is a page of the step Tests and stands behind the switch `studio.gaps.qua`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { ReadResult } from '@nexgile/agent-spec/files'
import type { TalkReport } from '@nexgile/agent-spec/simulate'
import type { StudioRound, StudioRoundList, StudioRoundNew, StudioRoundPlace } from '@nexgile/platform-client'
import { Notice } from '../../pages/page-parts'
import { statusOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import type { TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import type { TestsPlace } from '../tests/place'
import { useKept, useKeptFresh } from '../tests/use-kept'
import { Conversation } from './Conversation'
import { Facts } from './Facts'
import { KeepTest } from './KeepTest'
import { LastRound } from './LastRound'
import { NewThing } from './NewThing'
import { NextRound } from './NextRound'
import { Refused } from './parts'
import { amountOf, type Choice, firstChoice, firstToRead, isOpen, usersOf, whoOfTalk, wishesOf } from './rounds'
import { SayOther } from './SayOther'
import { UserList } from './UserList'
import { roundProblem } from './words'

interface SimulatePageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  place: TestsPlace
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  /** What the person asked for is on the page, with its heading. */
  onShown(): void
  onSay(words: string | null): void
  onGo(to: Partial<TestsPlace>, words: string, focus: TakeFocus): void
  heading: RefObject<HTMLHeadingElement>
  /** What the files of the project say. */
  model: ReadResult['package']['model']
  version: number
  mayEdit: boolean
  onReload(): Promise<void>
}

/** So often a round at work is looked at again. */
const AGAIN_MS = 2_000
type Dialog = 'new' | 'keep' | 'say' | null

function useAgain(isWanted: boolean, again: () => void, ms: number): void {
  useEffect(() => {
    if (!isWanted) return
    const timer = setInterval(again, ms)
    return () => clearInterval(timer)
  }, [isWanted, again, ms])
}

export function SimulatePage({ client, params, place, hrefOf, onMove, onShown, onSay, onGo, heading, model, version, mayEdit, onReload }: SimulatePageProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { orgId, projectId } = params
  const list = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.rounds.list', { params: { orgId, projectId }, query: {} }, { signal }), [client, orgId, projectId]))
  const newest = list.value?.rounds[0] ?? null
  const roundId = place.round ?? newest?.id ?? null
  const askRound = useCallback((signal: AbortSignal) => client.call('studio.rounds.get', { params: { orgId, projectId, roundId: roundId! } }, { signal }), [client, orgId, projectId, roundId])
  const lookAnswer = useKept(roundId === null ? null : askRound)
  // the answer of the round before stays until the next one is there, but it is not that of this address
  const look = lookAnswer.value?.round.id === roundId ? lookAnswer.value : null
  const isWorking = look !== null && isOpen(look.round)
  useAgain(isWorking, lookAnswer.again, AGAIN_MS)
  /** Older ones that the person asked for. */
  const [older, setOlder] = useState<Pick<StudioRoundList, 'rounds' | 'more'> | null>(null)
  const rounds = useMemo((): StudioRound[] => {
    const all = [...(list.value?.rounds ?? []), ...(older?.rounds ?? [])].map((one) => (one.id === look?.round.id ? look.round : one))
    const known = [...new Map(all.map((one) => [one.id, one])).values()]
    return look && !known.some(({ id }) => id === look.round.id) ? [...known, look.round] : known
  }, [list.value, older, look])
  const isRunning = rounds.some(isOpen)
  // another one than the one that is looked at
  useAgain(rounds.some((one) => isOpen(one) && one.id !== look?.round.id), list.again, 2 * AGAIN_MS)
  const wasWorking = useRef<string | null>(null)
  useEffect(() => {
    // it is over: what a conversation costs is known better now, and what the page says about it is over too
    if (wasWorking.current !== null && !isWorking) list.again()
    if (wasWorking.current !== null && look?.round.id === wasWorking.current && look.round.state === 'done') onSay(t('studio.rounds.did.over'))
    wasWorking.current = isWorking ? look!.round.id : null
  }, [isWorking, list, look, onSay, t])

  // The first conversation that is shown stays, also when a worse one comes after it
  const first = useRef<{ round: string; place: number } | null>(null)
  if (first.current !== null && first.current.round !== roundId) first.current = null
  if (first.current === null && look !== null) {
    const at = firstToRead(look.talks)
    if (at !== null) first.current = { round: look.round.id, place: at }
  }
  const asked = look && place.talk !== null && place.talk < look.round.users.length * look.round.wishes.length ? place.talk : null
  const open = look === null ? null : (asked ?? first.current?.place ?? null)
  const line = look?.talks.find((one) => one.place === open) ?? null
  const isOver = line !== null
  const askTalk = useCallback((signal: AbortSignal) => client.call('studio.rounds.talk', { params: { orgId, projectId, roundId: roundId!, place: open! } }, { signal }), [client, orgId, projectId, roundId, open])
  const talkAnswer = useKept(isOver ? askTalk : null)
  const shownTalk = talkAnswer.value && (talkAnswer.value.talk as unknown as TalkReport).place === open ? talkAnswer.value : null
  const who = look && open !== null ? whoOfTalk(look.round, open) : null
  const [user, wish] = who ? [look!.round.users[who.user]!, look!.round.wishes[who.wish]!] : [null, null]

  const users = useMemo(() => usersOf(model), [model])
  const wishes = useMemo(() => wishesOf(model), [model])
  const [changed, setChanged] = useState<Partial<Choice>>({})
  const choice = useMemo((): Choice => {
    const all = { ...firstChoice(model, newest), ...changed }
    // what is not in the project any more is not asked for, and the same choice always has the same order
    return { ...all, users: users.map(({ name }) => name).filter((name) => all.users.includes(name)), wishes: wishes.map(({ id }) => id).filter((id) => all.wishes.includes(id)) }
  }, [model, newest, changed, users, wishes])
  const [dialog, setDialog] = useState<Dialog>(null)
  const once = useOnce()
  const starting = useStep(undefined, roundProblem)
  const changing = useStep(undefined, roundProblem)

  const start = ({ runtimeId, area }: StudioRoundPlace) => void starting.run('start', async (press) => {
    onSay(null)
    const body: StudioRoundNew = { version, runtimeId, area, users: choice.users, wishes: choice.wishes, turns: choice.turns, usd: amountOf(choice.usd)!, atOnce: choice.atOnce, seed: choice.seed }
    const made = await once(body, (idempotencyKey) => client.call('studio.rounds.start', { params: { orgId, projectId }, body }, { idempotencyKey }))
    list.again()
    onGo({ page: 'simulate', round: made.id }, t('studio.rounds.did.started'), press.focus)
  })
  const stop = () => void changing.run('stop', async () => {
    await client.call('studio.rounds.stop', { params: { orgId, projectId, roundId: roundId! } })
    lookAnswer.again()
    list.again()
    onSay(t('studio.rounds.did.stopped'))
  })
  const takeBack = () => void changing.run('takeBack', async () => {
    await client.call('studio.rounds.judge', { params: { orgId, projectId, roundId: roundId!, place: open! }, body: { verdict: null, seen: shownTalk!.verdict!.at } })
    lookAnswer.again()
    talkAnswer.again()
    onSay(t('studio.rounds.did.takenBack'))
  })
  const readMore = () => void changing.run('more', async () => {
    const last = (older?.rounds ?? list.value!.rounds).at(-1)!
    const { rounds: next, more } = await client.call('studio.rounds.list', { params: { orgId, projectId }, query: { before: last.id } })
    setOlder((before) => ({ rounds: [...(before?.rounds ?? []), ...next], more }))
  })

  const isThere = list.value !== null && (roundId === null || look !== null || lookAnswer.error !== null)
  const isAlone = place.talk !== null
  const noLook = lookAnswer.error !== null && !look
  const isGone = noLook && statusOf(lookAnswer.error) === 404
  useEffect(() => {
    if (isThere) onShown()
  }, [isThere, roundId, place.talk, onShown])
  const partnerOf = (): string => {
    const has = wish && Object.hasOwn(model.wishes, wish.id) ? model.wishes[wish.id]!.with : null
    const found = has && ('agent' in has ? (Object.hasOwn(model.agents, has.agent) ? model.agents[has.agent] : null) : Object.hasOwn(model.workflows, has.workflow) ? model.workflows[has.workflow] : null)
    return found?.title ?? t('studio.rounds.talk.agent')
  }
  const talk = shownTalk && !shownTalk.isCut ? (shownTalk.talk as unknown as TalkReport) : null
  const canKeep = talk !== null && Object.hasOwn(model.wishes, talk.wish.id) && talk.messages.some(({ by, role }) => by === 'user' && role === undefined)
  return (
    <>
      {list.error !== null && !list.value && <Problem error={list.error} onRetry={list.again} />}
      {!isThere && (list.error === null || list.value) && <div className={CARD}><LoadingRows label={t('studio.rounds.reading')} /></div>}
      {isThere && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1.52fr)_minmax(0,0.92fr)]" data-simulate-ready="">
          {/* On a small screen a conversation that is open has the page to itself, with the way back above it */}
          <div className={`min-w-0 flex-col gap-4 ${isAlone ? 'hidden lg:flex' : 'flex'}`}>
            <UserList
              round={look?.round ?? null} talks={look?.talks ?? []} open={open} next={users.filter(({ name }) => choice.users.includes(name))} mayEdit={mayEdit} heading={isAlone ? undefined : heading}
              onNew={() => setDialog('new')} onMove={onMove} hrefOf={hrefOf}
            />
            {mayEdit && (
              <NextRound
                orgSlug={slug} projectId={projectId} users={users} wishes={wishes} choice={choice} onChoice={(change) => setChanged((now) => ({ ...now, ...change }))} places={list.value!.places} eachUsd={list.value!.eachUsd}
                isRunning={isRunning} busy={starting.busy !== null} error={starting.error} onStart={start} onNew={() => setDialog('new')}
              />
            )}
          </div>
          <div className={`min-w-0 flex-col gap-4 ${isAlone || noLook ? 'flex' : 'hidden lg:flex'}`}>
            {isAlone && <p className="lg:hidden"><ShellLink href={hrefOf({ page: 'simulate', round: roundId })} onClick={onMove} className={`${LINK} inline-flex items-center gap-1.5 rounded-lg py-1`} data-all-users=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.rounds.back')}</ShellLink></p>}
            {isGone && (
              <div className="flex flex-col items-start gap-2" data-round-gone="">
                <Notice>{t('studio.rounds.refused.gone')}</Notice>
                {newest && <ShellLink href={hrefOf({ page: 'simulate' })} onClick={onMove} className={`${LINK} py-1`}>{t('studio.rounds.toNewest')}</ShellLink>}
              </div>
            )}
            {noLook && !isGone && <Problem error={lookAnswer.error} onRetry={lookAnswer.again} />}
            {roundId === null && <div className={CARD}><p className="text-secondary" data-no-rounds="">{t(mayEdit ? 'studio.rounds.nothing' : 'studio.rounds.nothingYet')}</p></div>}
            {look && open === null && <div className={CARD}><p className="text-secondary" data-no-talks="">{t(isWorking ? 'studio.rounds.noTalksYet' : 'studio.rounds.noTalks')}</p></div>}
            {look && user && wish && <Conversation round={look.round} user={user} wish={wish} line={line} value={shownTalk} error={shownTalk ? null : talkAnswer.error} onRetry={talkAnswer.again} partner={partnerOf()} heading={isAlone ? heading : undefined} />}
          </div>
          {look && (
            <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 xl:col-start-auto">
              <Refused error={changing.error} />
              {line && shownTalk && user && wish && (
                <div className={isAlone ? '' : 'hidden lg:block'}>
                  <Facts user={user} wish={wish} line={line} value={shownTalk} mayEdit={mayEdit} busy={changing.busy !== null} onKeep={canKeep ? () => setDialog('keep') : null} onSay={() => setDialog('say')} onTakeBack={takeBack} />
                </div>
              )}
              <div className={isAlone ? 'hidden lg:block' : ''}>
                <LastRound
                  look={look} rounds={rounds} more={older ? older.more : list.value!.more} isReadingMore={changing.busy === 'more'} mayEdit={mayEdit} busy={changing.busy !== null}
                  onStop={stop} onMore={readMore} onChoose={(id) => navigateShell(hrefOf({ page: 'simulate', round: id }))}
                />
              </div>
            </div>
          )}
        </div>
      )}
      {dialog === 'new' && mayEdit && (
        <NewThing
          client={client} params={{ orgId, projectId }} orgSlug={slug} model={model} version={version} onClose={() => setDialog(null)}
          onMade={async ({ kind, id, title }) => {
            await onReload()
            // whoever makes one wants to hear it
            setChanged((now) => (kind === 'personas' ? { ...now, users: [...choice.users, id] } : { ...now, wishes: [...choice.wishes, id] }))
            setDialog(null)
            onSay(t(kind === 'personas' ? 'studio.rounds.did.newUser' : 'studio.rounds.did.newWish', { title }))
          }}
        />
      )}
      {dialog === 'keep' && talk && (
        <KeepTest
          client={client} params={{ orgId, projectId }} model={model} version={version} talk={talk} onClose={() => setDialog(null)}
          onMade={async (path) => {
            await onReload()
            setDialog(null)
            onSay(t('studio.rounds.did.test', { path }))
          }}
        />
      )}
      {dialog === 'say' && line && (
        <SayOther
          client={client} params={{ orgId, projectId, roundId: roundId!, place: open! }} line={line}
          onClose={() => {
            setDialog(null)
            // somebody else can have said something while it was written
            lookAnswer.again()
            talkAnswer.again()
          }}
          onSaid={() => {
            setDialog(null)
            lookAnswer.again()
            talkAnswer.again()
            onSay(t('studio.rounds.did.said'))
          }}
        />
      )}
    </>
  )
}
