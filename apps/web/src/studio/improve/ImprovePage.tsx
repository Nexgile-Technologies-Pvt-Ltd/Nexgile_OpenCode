/**
 * An agent gets better from what went wrong in its real work (QUA-5, docs/agents/improve.md): the groups on the left, and on the right the change that
 * is proposed for the one that is open, with the tests before and after it. It is a page of the step Tests, behind the switch `studio.gaps.qua`.
 * Nothing here changes the project but the person who presses "Take it over".
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { ReadResult } from '@nexgile/agent-spec/files'
import type { ProposedEdit } from '@nexgile/agent-spec/improve'
import { Notice } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { untilGone } from '../studio-errors'
import type { TestsPlace } from '../tests/place'
import { useKept, useKeptFresh } from '../tests/use-kept'
import { Change, type Proposing } from './Change'
import { Refusals } from './Decisions'
import { ChangeFirst, LookAgain, SayNo } from './Dialogs'
import { Groups } from './Groups'
import { isOpen, linesOf, overSince, placeKey, proposalOf, triedOf } from './improve'
import { Refused } from './parts'
import { improveProblem } from './words'

interface ImprovePageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  place: TestsPlace
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  /** What the person asked for is on the page, with its heading. */
  onShown(): void
  onSay(words: string | null): void
  heading: RefObject<HTMLHeadingElement>
  /** What the files of the project say. */
  model: ReadResult['package']['model']
  mayEdit: boolean
  onReload(): Promise<void>
}

/** So often something that is under way is looked at again. */
const AGAIN_MS = 2_000
type Dialog = 'look' | 'own' | 'no' | null

function useAgain(isWanted: boolean, again: () => void, ms: number): void {
  useEffect(() => {
    if (!isWanted) return
    const timer = setInterval(again, ms)
    return () => clearInterval(timer)
  }, [isWanted, again, ms])
}

export function ImprovePage({ client, params, place, hrefOf, onMove, onShown, onSay, heading, model, mayEdit, onReload }: ImprovePageProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { orgId, projectId } = params
  const page = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.improve.page', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId]))
  const { value } = page
  const { now, before } = useMemo(() => (value ? linesOf(value) : { now: [], before: [] }), [value])
  const group = [...now, ...before].find(({ id }) => id === place.group) ?? (place.group === null ? (now[0] ?? null) : null)
  const changeId = group?.change?.id ?? null
  const askChange = useCallback((signal: AbortSignal) => client.call('studio.improve.get', { params: { orgId, projectId, changeId: changeId! } }, { signal }), [client, orgId, projectId, changeId])
  const answer = useKept(changeId === null ? null : askChange)
  // the answer about the group before stays until the next one is there, but it is not that of this group
  const look = answer.value?.change.id === changeId ? answer.value : null
  const isTrying = look !== null && isOpen(look.change)
  const { again: lookAgain } = answer
  const { again: pageAgain } = page
  useAgain(isTrying, lookAgain, AGAIN_MS)
  // a look, or a change for another group
  useAgain(value !== null && ((value.now !== null && isOpen(value.now)) || value.changes.some(isOpen)), pageAgain, AGAIN_MS)
  // the list says how it ended a moment before or after the change itself does
  const isBehind = look !== null && group?.change?.state !== look.change.state
  useAgain(isBehind && !isTrying, pageAgain, AGAIN_MS)
  const isSaidOver = group?.change != null && !isOpen(group.change) && isTrying
  useEffect(() => { if (isSaidOver) lookAgain() }, [isSaidOver, lookAgain])

  // what the page says about something under way is over with it
  const readBefore = useRef(value)
  useEffect(() => {
    const before = readBefore.current
    readBefore.current = value
    const now = before && value && overSince(before, value)
    if (now) onSay(now.over === 'look' ? t('studio.improve.did.looked') : now.over === 'change' ? t('studio.improve.did.tried', { group: now.group }) : null)
  }, [value, onSay, t])

  const [dialog, setDialog] = useState<Dialog>(null)
  const once = useOnce()
  const refresh = () => {
    pageAgain()
    if (changeId !== null) lookAgain()
  }
  const doing = useStep(refresh, improveProblem)
  const canPropose = value !== null && value.look !== null && group?.now != null && value.places.some((one) => one.isThere && placeKey(one) === placeKey({ runtimeId: value.look!.runtime.id, area: value.look!.area }))
  const begin = async (asked: { usd: string; ways: number; own?: ProposedEdit[] }) => {
    const body = { lookId: value!.look!.id, group: group!.id, version: value!.newestVersion, ...asked }
    await once(body, (idempotencyKey) => client.call('studio.improve.start', { params: { orgId, projectId }, body }, { idempotencyKey }))
    pageAgain()
  }
  const propose = (asked: Proposing) => void doing.run('propose', async () => {
    onSay(null)
    await begin(asked)
    onSay(t('studio.improve.did.started'))
  })
  const stop = (orderId: string) => void doing.run('stop', async () => {
    await client.call('studio.improve.stop', { params: { orgId, projectId, orderId } })
    refresh()
    onSay(t('studio.improve.did.stopped'))
  })
  const take = () => void doing.run('take', async () => {
    onSay(null)
    const { version } = await client.call('studio.improve.take', { params: { orgId, projectId, changeId: changeId! }, body: { newestVersion: look!.newestVersion } })
    refresh()
    await onReload()
    onSay(t('studio.improve.did.taken', { version }))
  })
  const allow = (decisionId: string) => void doing.run('allow', async () => {
    await untilGone(client.call('studio.improve.allow', { params: { orgId, projectId, decisionId } }))
    refresh()
    onSay(t('studio.improve.did.allowed'))
  })
  // somebody saved a version since: what the project shows is that one
  const isOldPage = reasonOf(doing.error) === 'changed'
  useEffect(() => { if (isOldPage) void onReload() }, [isOldPage, onReload])

  const isAlone = place.group !== null
  const isThere = value !== null && (changeId === null || look !== null || answer.error !== null)
  useEffect(() => {
    if (isThere) onShown()
  }, [isThere, place.group, onShown])
  const way = proposalOf(triedOf(look))
  if (!value) return page.error !== null ? <Problem error={page.error} onRetry={page.again} /> : <div className={CARD}><LoadingRows label={t('studio.improve.reading')} /></div>
  return (
    <>
      {/* Before the first look there is nothing for the other side */}
      <div className={`grid min-w-0 items-start gap-4 ${value.look === null && !group ? 'max-w-2xl' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,2.55fr)]'}`} data-improve-ready={isThere ? '' : undefined}>
        {/* On a small screen a group that is open has the page to itself, with the way back above it */}
        <div className={`min-w-0 flex-col gap-4 ${isAlone ? 'hidden lg:flex' : 'flex'}`}>
          <Groups
            value={value} now={now} before={before} open={group?.id ?? null} mayEdit={mayEdit} busy={doing.busy !== null} orgSlug={slug} heading={isAlone ? undefined : heading}
            hrefOf={hrefOf} onMove={onMove} onLook={() => setDialog('look')} onStop={stop}
          />
          <Refusals decisions={value.decisions} model={model} mayEdit={mayEdit} busy={doing.busy !== null} onAllow={allow} />
          {!isAlone && <div className="lg:hidden"><Refused error={doing.error} isSecond /></div>}
        </div>
        <div className={`min-w-0 flex-col gap-4 ${isAlone ? 'flex' : 'hidden lg:flex'}`}>
          {isAlone && <p className="lg:hidden"><ShellLink href={hrefOf({ page: 'improve' })} onClick={onMove} className={`${LINK} inline-flex items-center gap-1.5 rounded-lg py-1`} data-all-groups=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.improve.back')}</ShellLink></p>}
          {isAlone && !group && <Notice tone="info"><span data-group-gone="">{t('studio.improve.gone')}</span></Notice>}
          {!isAlone && !group && value.look !== null && <div className={CARD}><p className="text-secondary" data-nothing-open="">{t('studio.improve.nothingOpen')}</p></div>}
          {!group && <Refused error={doing.error} />}
          {group && changeId !== null && !look && (answer.error !== null ? <Problem error={answer.error} onRetry={lookAgain} /> : <div className={CARD}><LoadingRows label={t('studio.improve.reading')} /></div>)}
          {group && (changeId === null || look) && (
            <Change
              key={group.id} group={group} look={look} canPropose={canPropose} mayEdit={mayEdit} busy={doing.busy} error={doing.error} orgSlug={slug} projectId={projectId} model={model} newestVersion={look?.newestVersion ?? value.newestVersion}
              heading={isAlone ? heading : undefined} onPropose={propose} onStop={stop} onTake={take} onChangeFirst={() => setDialog('own')} onRefuse={() => setDialog('no')} onAllow={allow}
            />
          )}
        </div>
      </div>
      {dialog === 'look' && (
        <LookAgain
          places={value.places} last={value.now ?? value.look} onClose={() => setDialog(null)}
          onLook={async ({ place: { runtimeId, area }, days, usd }) => {
            const body = { runtimeId, area, days, usd }
            await once(body, (idempotencyKey) => client.call('studio.improve.look', { params: { orgId, projectId }, body }, { idempotencyKey }))
            setDialog(null)
            pageAgain()
            onSay(t('studio.improve.did.looking'))
          }}
        />
      )}
      {dialog === 'own' && way?.edits && look && (
        <ChangeFirst
          changeId={look.change.id} edits={way.edits} model={model} lastUsd={look.change.usd} onClose={() => setDialog(null)}
          onTry={async (own, usd) => {
            await begin({ own, usd, ways: 1 })
            setDialog(null)
            onSay(t('studio.improve.did.started'))
          }}
        />
      )}
      {dialog === 'no' && look && (
        <SayNo
          changeId={look.change.id}
          onClose={() => { setDialog(null); refresh() }}
          onSay={async (why) => {
            await client.call('studio.improve.refuse', { params: { orgId, projectId, changeId: look.change.id }, body: { why } })
            setDialog(null)
            refresh()
            onSay(t('studio.improve.did.refused'))
          }}
        />
      )}
    </>
  )
}
