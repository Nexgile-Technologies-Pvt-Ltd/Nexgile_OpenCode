/** One source of the company map (CMP-3): how a question gets there now, who is responsible, who sees it, and what is in it. Whoever looks after the databases changes it here. */
import { lazy, Suspense, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Route, Waypoints } from 'lucide-react'
import { createIdempotencyKey, type CompanySource, type CompanySourcePatch, type CompanySourceWay, type DataSystem } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../shell/use-now'
import { Fact, NotRead, Pill } from '../../cloud/data/parts'
import { connectDataPath, dataSettingsPath } from '../../cloud/data/paths'
import { namesOf } from '../../cloud/data/words'
import { CARD, LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmByTyping } from '../../settings/components/ConfirmByTyping'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { apart, nameProps, shortName } from '../../shell/display'
import { useFlag, useSetFlag } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { studioRuntimesPath } from '../../studio/paths'
import { sourcesPath } from '../paths'
import { Entries } from './Entries'
import { ChangeDialog } from './ChangeDialog'
import { Changes, ChangesPill, useChanges } from './ChangesCard'
import { JoinDialog } from './JoinDialog'
import { MayNotAsk } from './MayNotAsk'
import { SeparateDialog } from './SeparateDialog'
import { REREAD_MS } from './SourceList'
import { TablesCard } from './TablesCard'
import { isForCowork, isInCowork, isInRuntime, isShared, placeOfWay, shareWords, sourceProblem, stateOf, stateOfWay, systemWords, titleOfSystem } from './words'

/** Only for whoever looks after the databases. */
const SourceRows = lazy(() => import('./SourceRows'))

const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'

function Back() {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  return (
    <ShellLink href={sourcesPath(slug)} className="inline-flex items-center gap-1.5 self-start text-label-sm text-secondary no-underline hover:text-foreground pointer-coarse:min-h-11" data-back="">
      <ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />{t('companyMap.sources.back')}
    </ShellLink>
  )
}

/** There is no such source, or it is not open for this person: for them it is the same. */
export function NotThere() {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-3" data-source-gone="">
      <Back />
      <h2 tabIndex={-1} className="text-title font-semibold outline-none" data-sources-heading="">{t('companyMap.sources.gone.title')}</h2>
      <p className="text-label text-secondary">{t('companyMap.sources.gone.text')}</p>
    </div>
  )
}

export function OneSource({ sourceKey, onOff }: { sourceKey: string; onOff(): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { orgId, slug, personal } = useCurrentOrg()
  const [dialog, setDialog] = useState<'change' | 'join' | 'takeOut' | CompanySourceWay | null>(null)
  const [done, setDone] = useState<{ words: string; key: string | null } | null>(null)
  const [closings, setClosings] = useState(0)
  const params = { orgId, source: sourceKey }
  const read = useAnswer(`${orgId}|${sourceKey}`, async (signal) => {
    try {
      return (await platform.call('companySources.get', { params }, { signal })).source
    } catch (error) {
      if (sourceProblem(error).key === 'web.flags.disabled') onOff()
      throw error
    }
  })
  const { value: source } = read
  const changes = useChanges(sourceKey)
  usePeriodicRefresh(() => { if (!read.reading) read.again() }, REREAD_MS)
  if (!source) {
    if (read.error !== null && sourceProblem(read.error).gone) return <NotThere />
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <Back />
        <h2 tabIndex={-1} className="sr-only" data-sources-heading="">{t('companyMap.tabs.sources')}</h2>
        {read.error !== null && sourceProblem(read.error).notAllowed ? <MayNotAsk /> : read.error !== null ? <NotRead error={read.error} reading={read.reading} onRetry={read.again} describe={sourceProblem} /> : <LoadingRows label={t('companyMap.sources.loading')} />}
      </div>
    )
  }
  const { name, about, owner, audience, people, ways, may: { manage }, readAt } = source
  /** What is on the page is old: the next answer has what somebody else did. */
  const onOld = (refused: unknown) => { if (sourceProblem(refused).isOld) read.again() }
  const save = async (body: Omit<CompanySourcePatch, 'expectedVersion'>) => {
    try {
      read.put((await platform.call('companySources.update', { params, body: { ...body, expectedVersion: source.version! } })).source)
    } catch (refused) {
      onOld(refused)
      throw refused
    }
  }
  const close = () => setDialog(null)
  // where its database in Cowork is gone, nobody may ask that one any more
  const seenBy = audience === 'cowork' && !isInCowork(source) ? t('companyMap.sources.seenBy.managers') : audience === 'people' ? (people.length === 0 ? t('companyMap.sources.seenBy.managers') : namesOf(people.map((one) => one.name ?? t('web.data.record.gone')), t)) : t(`companyMap.sources.seenBy.${audience}`)
  const mayTakeOut = manage && !isInCowork(source)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-one-source={source.key} data-source-state={source.state}>
      <Back />
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <h2 tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere" data-sources-heading="" {...nameProps(name, 200)} />
          {about && <p className="text-label text-secondary wrap-anywhere" dir="auto">{about}</p>}
          <span className="flex min-w-0 flex-wrap gap-1.5"><Pill said={stateOf(source)} name="source" /><ChangesPill count={changes.value?.items[0]?.total ?? 0} /></span>
        </div>
        {manage && (
          <div className="flex min-w-0 flex-wrap gap-2">
            <SecondaryButton aria-haspopup="dialog" onClick={() => setDialog('change')} data-change-source="">{t('companyMap.sources.change.button')}</SecondaryButton>
            <SecondaryButton aria-haspopup="dialog" onClick={() => setDialog('join')} data-join-source="">{t('companyMap.sources.join.button')}</SecondaryButton>
            {mayTakeOut && <DangerButton aria-haspopup="dialog" onClick={() => setDialog('takeOut')} data-take-out="">{t('companyMap.sources.takeOut.button')}</DangerButton>}
          </div>
        )}
      </div>
      <p role="status" data-press-result="" className="empty:sr-only rounded-md bg-success-tint px-3 py-2 text-label-sm wrap-anywhere" data-sources-done="">
        {done && <>{done.words}{done.key !== null && <>{' '}<ShellLink href={sourcesPath(slug, done.key)} className={LINK}>{t('companyMap.sources.done.look')}</ShellLink></>}</>}
      </p>
      <Changes read={changes} onChanged={read.again} />
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <section aria-labelledby="source-ways" className={`${CARD} flex min-w-0 flex-col gap-2 p-4`}>
          <h3 id="source-ways" className="flex items-center gap-2 text-label-lg font-semibold"><Route aria-hidden="true" className="size-4 text-accent" />{t('companyMap.sources.ways.title')}</h3>
          <ul className="flex min-w-0 flex-col divide-y divide-border" data-ways={ways.length}>
            {ways.map((way) => <Way key={way.id} way={way} onSeparate={manage && ways.length > 1 ? () => setDialog(way) : null} />)}
            {manage && <Missing source={source} />}
          </ul>
          {isShared(source) && <p className={SAID} data-shared="">{t('companyMap.sources.ways.share.apart')}</p>}
        </section>
        <section aria-labelledby="source-facts" className={`${CARD} flex min-w-0 flex-col gap-1 p-4`}>
          <h3 id="source-facts" className="flex items-center gap-2 text-label-lg font-semibold"><Waypoints aria-hidden="true" className="size-4 text-accent" />{t('companyMap.sources.facts.title')}</h3>
          <dl className="flex min-w-0 flex-col">
            <Fact label={t('companyMap.sources.column.system')} name="system">{systemWords(source, t)}</Fact>
            {!personal && <Fact label={t('companyMap.sources.facts.responsible')} name="responsible">{owner ? <bdi>{owner.name ?? t('web.data.record.gone')}</bdi> : <span className="text-secondary">{t('companyMap.sources.facts.nobody')}</span>}</Fact>}
            {manage && !personal && <Fact label={t('companyMap.sources.facts.seenBy')} name="seen-by">{seenBy}</Fact>}
            <Fact label={t('companyMap.sources.column.read')} name="read">{readAt === null ? t('companyMap.sources.neverRead') : <time dateTime={readAt} title={formatDateTime(readAt)}>{formatRelative(readAt)}</time>}</Fact>
            <Fact label={t('companyMap.sources.column.entries')} name="entries"><Entries source={source} /></Fact>
          </dl>
          <p className="pt-2 text-label-sm text-secondary">{t('companyMap.sources.rowsStay')}</p>
        </section>
      </div>
      {manage && isInCowork(source) && <Suspense fallback={<div data-answer-waits="" />}><SourceRows source={source} onChanged={() => setClosings((n) => n + 1)} /></Suspense>}
      <TablesCard source={source} closings={closings} />
      {dialog === 'change' && <ChangeDialog source={source} onClose={close} onSave={save} />}
      {dialog === 'join' && (
        <JoinDialog
          source={source} onClose={close} onOld={onOld}
          onJoined={(next, other) => { read.put(next); close(); setDone({ words: t('companyMap.sources.done.one', { one: t('companyMap.sources.found.source', { name: apart(shortName(other)) }), other: t('companyMap.sources.found.source', { name: apart(shortName(next.name)) }) }), key: null }) }}
        />
      )}
      {dialog !== null && typeof dialog === 'object' && (
        <SeparateDialog
          source={source} way={dialog} onClose={close}
          onSeparate={async () => {
            try {
              const { source: next, back } = await platform.call('companySources.separate', { params, body: { expectedVersion: source.version!, wayId: dialog.id } }, { idempotencyKey: createIdempotencyKey() })
              read.put(next)
              setDone({ words: back ? t('companyMap.sources.done.back', { name: apart(shortName(back.name)) }) : t('companyMap.sources.done.away', { name: apart(shortName(dialog.name)) }), key: back?.key ?? null })
            } catch (refused) {
              onOld(refused)
              throw refused
            }
          }}
        />
      )}
      {dialog === 'takeOut' && (
        <ConfirmByTyping
          name="take-out-source" title={t('companyMap.sources.takeOut.title', { name: shortName(name) })} description={t('companyMap.sources.takeOut.about')} expected={name} typeLabel={t('companyMap.sources.takeOut.type')}
          confirmLabel={t('companyMap.sources.takeOut.button')} busyLabel={t('companyMap.sources.takeOut.busy')} onClose={close} describe={sourceProblem}
          onConfirm={async () => { const leadOn = wayFromHere(); await platform.call('companySources.delete', { params }); leadOn(sourcesPath(slug), { isGone: true }) }}
        />
      )}
    </div>
  )
}

function Line({ name, state, title, pill, children, action }: { name: string; state: string; title: ReactNode; pill: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 py-3" data-way={name} data-way-state={state}>
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><span className="text-label font-medium wrap-anywhere">{title}</span>{pill}</span>
        {children}
      </div>
      {action}
    </li>
  )
}
const SAID = 'text-label-sm text-secondary wrap-anywhere'

function Way({ way, onSeparate }: { way: CompanySourceWay; onSeparate: (() => void) | null }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { kind, name, state, readAt, tables, connectionId, runtime, part } = way
  const place = placeOfWay(way, t)
  const facts = [
    runtime && t('companyMap.sources.ways.area', { area: runtime.area }),
    tables !== null && t('companyMap.sources.ways.tables', { count: tables, number: formatNumber(tables) }),
    readAt !== null && t('companyMap.sources.readAt', { when: formatRelative(readAt) }),
    runtime?.lastSeenAt && t('companyMap.sources.ways.heard', { when: formatRelative(runtime.lastSeenAt) }),
  ].filter(Boolean).join(' · ')
  const called = t('companyMap.sources.ways.as', { place, name: apart(name) })
  return (
    <Line
      name={kind} state={state} pill={<Pill said={stateOfWay(state)} name="way" />}
      title={connectionId === null ? called : <ShellLink href={dataSettingsPath(slug, connectionId)} className={`${LINK} !text-label`} data-open-database="">{called}</ShellLink>}
      action={onSeparate && <SecondaryButton className={SMALL} aria-haspopup="dialog" aria-label={t('companyMap.sources.separate.for', { way: called })} onClick={onSeparate} data-separate="">{t('companyMap.sources.separate.button')}</SecondaryButton>}
    >
      {facts !== '' && <span className={SAID}>{facts}</span>}
      {part && <span className={SAID} data-way-part={part.key}>{t('companyMap.sources.ways.part', { name: apart(shortName(part.name)) })}</span>}
      {state !== 'ready' && <span className={SAID}>{t(kind === 'cowork' ? `companyMap.sources.ways.cowork.${state}` : `companyMap.sources.ways.runtime.${state}`)}</span>}
      {shareWords(way, t).map((words) => <span key={words} className={SAID} data-way-share="">{words}</span>)}
    </Line>
  )
}

/** The way that it does not have, and how to add it. */
function Missing({ source }: { source: CompanySource }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const hasCowork = useFlag('cloud.data_agent', orgId)
  const hasStudio = useSetFlag('studio.enabled', orgId)
  const { system } = source
  const title = titleOfSystem(system)
  return (
    <>
      {!isInCowork(source) && (
        <Line
          name="no-cowork" state="missing" title={t('companyMap.sources.notInCowork')} pill={null}
          action={hasCowork && isForCowork(system) && <ShellLink href={connectDataPath(slug, system as DataSystem)} className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`} data-add-cowork="">{t('companyMap.sources.missing.coworkGo')}</ShellLink>}
        >
          <span className={SAID}>{t(!isForCowork(system) ? 'companyMap.sources.missing.coworkNever' : hasCowork ? 'companyMap.sources.missing.cowork' : 'companyMap.sources.missing.coworkOff', { system: title })}</span>
        </Line>
      )}
      {!isInRuntime(source) && hasStudio && (
        <Line
          name="no-runtime" state="missing" title={t('companyMap.sources.notInRuntime')} pill={null}
          action={<ShellLink href={studioRuntimesPath(slug)} className={`${LINK} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`} data-add-runtime="">{t('companyMap.sources.missing.runtimeGo')}</ShellLink>}
        >
          <span className={SAID}>{t('companyMap.sources.missing.runtime')}</span>
        </Line>
      )}
    </>
  )
}
