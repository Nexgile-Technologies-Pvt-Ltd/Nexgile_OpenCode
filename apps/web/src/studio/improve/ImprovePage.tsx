/**
 * An agent gets better from what went wrong in its real work (QUA-5, docs/agents/improve.md): the groups on the left, and on the right the change that
 * is proposed for the one that is open, with the tests before and after it. It is a page of the step Tests, behind the switch `studio.gaps.qua`.
 * Nothing here changes the project but the person who presses "Take it over".
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { ReadResult } from '@nexgile/agent-spec/files'
import type { StudioProject } from '@nexgile/platform-client'
import { Notice } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import { studioFindingPath } from '../paths'
import type { TestsPlace } from '../tests/place'
import { useKeptFresh } from '../tests/use-kept'
import { ByItself } from './ByItself'
import { Change } from './Change'
import { Refusals } from './Decisions'
import { ChangeDialogs, LookAgain } from './Dialogs'
import { Groups } from './Groups'
import { isOpen, linesOf, overSince, placeKey } from './improve'
import { Refused } from './parts'
import { AGAIN_MS, useAgain, useChange } from './use-change'
import { useRights } from './use-rights'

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
  project: StudioProject
  onReload(): Promise<void>
}

export function ImprovePage({ client, params, place, hrefOf, onMove, onShown, onSay, heading, model, project, onReload }: ImprovePageProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { orgId, projectId } = params
  const { mayWork: mayEdit, isProtected, hasBranches } = useRights(project)
  const page = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.improve.page', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId]))
  const { value } = page
  const { now, before } = useMemo(() => (value ? linesOf(value) : { now: [], before: [] }), [value])
  const group = [...now, ...before].find(({ id }) => id === place.group) ?? (place.group === null ? (now[0] ?? null) : null)
  const { again: pageAgain } = page
  const canPropose = value !== null && value.look !== null && group?.now != null && value.places.some((one) => one.isThere && placeKey(one) === placeKey({ runtimeId: value.look!.runtime.id, area: value.look!.area }))
  const open = useChange({ client, params, known: group?.change ?? null, about: value?.look && group ? { lookId: value.look.id, group: group.id, version: value.newestVersion } : null, pageAgain, onReload, onSay })
  const { look, doing } = open
  const changeId = group?.change?.id ?? null
  // a look, or a change for another group
  useAgain(value !== null && ((value.now !== null && isOpen(value.now)) || value.changes.some(isOpen)), pageAgain, AGAIN_MS)

  // what the page says about something under way is over with it
  const readBefore = useRef(value)
  useEffect(() => {
    const before = readBefore.current
    readBefore.current = value
    const now = before && value && overSince(before, value)
    if (now) onSay(now.over === 'look' ? t('studio.improve.did.looked') : now.over === 'change' ? t('studio.improve.did.tried', { group: now.group }) : null)
  }, [value, onSay, t])

  const [isAsking, setAsking] = useState(false)

  const isAlone = place.group !== null
  const isThere = value !== null && (changeId === null || look !== null || open.error !== null)
  useEffect(() => {
    if (isThere) onShown()
  }, [isThere, place.group, onShown])
  if (!value) return page.error !== null ? <Problem error={page.error} onRetry={page.again} /> : <div className={CARD}><LoadingRows label={t('studio.improve.reading')} /></div>
  return (
    <>
      {/* Before the first look there is nothing for the other side */}
      <div className={`grid min-w-0 items-start gap-4 ${value.look === null && !group ? 'max-w-2xl' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,2.55fr)]'}`} data-improve-ready={isThere ? '' : undefined}>
        {/* On a small screen a group that is open has the page to itself, with the way back above it */}
        <div className={`min-w-0 flex-col gap-4 ${isAlone ? 'hidden lg:flex' : 'flex'}`}>
          <Groups
            value={value} now={now} before={before} open={group?.id ?? null} mayEdit={mayEdit} busy={doing.busy !== null} orgSlug={slug} heading={isAlone ? undefined : heading}
            hrefOf={hrefOf} onMove={onMove} onLook={() => setAsking(true)} onStop={open.stop}
          />
          <Refusals decisions={value.decisions} model={model} mayEdit={mayEdit} busy={doing.busy !== null} onAllow={open.allow} />
          {value.package !== null && <ByItself client={client} params={params} orgSlug={slug} mayEdit={mayEdit} onChanged={pageAgain} />}
          {!isAlone && <div className="lg:hidden"><Refused error={doing.error} isSecond /></div>}
        </div>
        <div className={`min-w-0 flex-col gap-4 ${isAlone ? 'flex' : 'hidden lg:flex'}`}>
          {isAlone && <p className="lg:hidden"><ShellLink href={hrefOf({ page: 'improve' })} onClick={onMove} className={`${LINK} inline-flex items-center gap-1.5 rounded-lg py-1`} data-all-groups=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.improve.back')}</ShellLink></p>}
          {isAlone && !group && <Notice tone="info"><span data-group-gone="">{t('studio.improve.gone')}</span></Notice>}
          {!isAlone && !group && value.look !== null && <div className={CARD}><p className="text-secondary" data-nothing-open="">{t('studio.improve.nothingOpen')}</p></div>}
          {!group && <Refused error={doing.error} />}
          {group && changeId !== null && !look && (open.error !== null ? <Problem error={open.error} onRetry={open.lookAgain} /> : <div className={CARD}><LoadingRows label={t('studio.improve.reading')} /></div>)}
          {group?.now?.findingId && <p><ShellLink href={studioFindingPath(slug, projectId, group.now.findingId)} className={LINK} data-to-finding="">{t('studio.findings.toFinding')}</ShellLink></p>}
          {group && (changeId === null || look) && (
            <Change
              key={group.id} group={group} look={look} canPropose={canPropose} mayEdit={mayEdit} busy={doing.busy} error={doing.error} orgSlug={slug} projectId={projectId} model={model} newestVersion={look?.newestVersion ?? value.newestVersion}
              heading={isAlone ? heading : undefined} onPropose={open.propose} onStop={open.stop} onTake={open.take} onTakeInto={hasBranches ? () => open.setDialog('into') : null} isProtected={isProtected}
              onChangeFirst={() => open.setDialog('own')} onRefuse={() => open.setDialog('no')} onAllow={open.allow}
            />
          )}
        </div>
      </div>
      {isAsking && (
        <LookAgain
          places={value.places} last={value.now ?? value.look} onClose={() => setAsking(false)}
          onLook={async ({ place: { runtimeId, area }, days, usd }) => {
            const body = { runtimeId, area, days, usd }
            await open.once(body, (idempotencyKey) => client.call('studio.improve.look', { params: { orgId, projectId }, body }, { idempotencyKey }))
            setAsking(false)
            pageAgain()
            onSay(t('studio.improve.did.looking'))
          }}
        />
      )}
      <ChangeDialogs open={open} model={model} client={client} params={params} />
    </>
  )
}
