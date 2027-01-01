/**
 * Above the views of a project (CMP-5): that the company map has newer texts of what the project took from there, that one of them was taken out there, or that the map knows the sources which the
 * project connects. Nothing changes before a person takes it. On the view of the map it says it always, with the ways to take and to give; on the others only when there is something new.
 */
import { useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Map as MapIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioMapCopy, StudioProjectCompanyMap, StudioTakeEffect } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { entryName } from '../ontology/entry-words'
import type { EarlyAnswer } from './early'
import { MapDialogs, type OpenDialog } from './MapDialogs'
import { Newer } from './Newer'
import { useProjectMap } from './use-project-map'
import { copyOfWords, counted, kindsInWords, kindsOf, newerWords, TOUCH } from './words'

/** Names that stand in the line. */
const NAMED = 3

export interface CompanyMapLineProps {
  client: StudioClient
  project: { id: string; title: string }
  version: number
  /** The view of the map: the line is there always. */
  isMap: boolean
  early?: EarlyAnswer
  /** The project has a new version, or somebody else saved one. */
  onReload(): Promise<void>
}

const names = (t: TFunction, copies: readonly StudioMapCopy[]): string =>
  formatList([...copies.slice(0, NAMED).map((one) => `“${entryName(one)}”`), ...(copies.length > NAMED ? [t('studio.companyMap.message.more', counted(copies.length - NAMED))] : [])])

export default function CompanyMapLine({ client, project, version, isMap, early, onReload }: CompanyMapLineProps) {
  const { orgId } = useCurrentOrg()
  const read = useProjectMap(client, { orgId, projectId: project.id }, version, early)
  if (!read) return null
  // nobody misses it on another view when it could not be read: the project works as before
  if (!read.value) return isMap && read.error !== null ? <div className="border-b border-border px-4 py-3 sm:px-8"><Problem error={read.error} onRetry={read.again} reading={read.reading} /></div> : null
  return <Line client={client} project={project} version={version} isMap={isMap} onReload={onReload} of={read.value} again={read.again} />
}

function Line({ client, project, version, isMap, onReload, of, again }: CompanyMapLineProps & { of: StudioProjectCompanyMap; again(): void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<OpenDialog | null>(null)
  const [isPutOff, setPutOff] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const { map, copyOf, copies, own, offers, may } = of
  const newer = copies.filter(({ state }) => state === 'newer')
  const gone = copies.filter(({ state }) => state === 'gone')
  const isOffered = offers.length > 0 && may.take
  // what the map has about the sources is for the beginning: a project that has copies of it knows the way
  const isNew = newer.length > 0 || (isOffered && copies.length === 0)
  const isShown = isMap || said !== null || (isNew && !isPutOff)
  const given = own.length > 0 || copies.some(({ changed }) => changed)
  const say = (words: string) => { setOpen(null); setSaid(words); again() }
  const offered = t('studio.companyMap.line.offers', { ...counted(offers.reduce((sum, { entries }) => sum + entries, 0)), sources: formatList(offers.map(({ name }) => written(name))) })
  const first = newer.length > 0 && map !== null ? newerWords(t, map, kindsOf(newer))
    : copies.length > 0 ? t('studio.companyMap.line.has', { what: kindsInWords(t, kindsOf(copies)) })
    : isOffered ? offered
    : t(map === null ? 'studio.companyMap.line.empty' : 'studio.companyMap.line.nothing')
  const has = copyOf !== null && copies.length > 0 && (
    <span className="font-normal text-secondary" data-copy-of={copyOf.number ?? copyOf.at}> {t('studio.companyMap.line.sentence', { copy: copyOfWords(t, copyOf) })}</span>
  )
  const taken = ({ entries }: StudioTakeEffect) => {
    say(t('studio.companyMap.taken', counted(entries.filter(({ becomes }) => becomes !== 'same' && becomes !== 'kept').length)))
    void onReload()
  }
  const bar = ({ tests, buttons, refused }: { tests: string; buttons: JSX.Element | null; refused: JSX.Element | null }) => (
    <section
      aria-label={t('studio.companyMap.line.label')} className={`flex min-w-0 shrink-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-border px-4 py-3 text-label-sm sm:px-8 ${isNew ? 'bg-accent-tint' : 'bg-background'}`}
      data-company-map={newer.length > 0 ? 'newer' : copies.length > 0 ? 'same' : isOffered ? 'offers' : 'none'} data-copies={copies.length}
    >
      <MapIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-0.5">
        <p className="font-medium wrap-anywhere">{first}{tests !== '' && <span data-map-tests=""> {tests}</span>}{newer.length === 0 && has}</p>
        {newer.length > 0 && <p className="text-secondary wrap-anywhere" data-map-changed="">{t('studio.companyMap.line.changed', { names: names(t, newer) })}{has}</p>}
        {gone.length > 0 && <p className="wrap-anywhere" data-map-gone={gone.length}>{t('studio.companyMap.line.gone', { ...counted(gone.length), names: names(t, gone) })}</p>}
        {copies.length > 0 && isOffered && isMap && <p className="text-secondary wrap-anywhere" data-map-offers={offers.length}>{offered}</p>}
        <SaidHere isResult>{said !== null && <p className="font-medium" data-map-said="">{said}</p>}</SaidHere>
        {refused}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {buttons}
        {may.take && map !== null && (isMap || (isOffered && copies.length === 0)) && (
          <SecondaryButton className={TOUCH} onClick={() => setOpen({ is: 'choose', ...(copies.length === 0 && offers.length === 1 && { source: offers[0]!.key }) })} data-map-choose="">{t('studio.companyMap.choose.title')}</SecondaryButton>
        )}
        {isMap && may.give && given && <SecondaryButton className={TOUCH} onClick={() => setOpen({ is: 'give', keys: null })} data-map-give="">{t('studio.companyMap.give.title')}</SecondaryButton>}
        {!isMap && isNew && <SecondaryButton className={TOUCH} onClick={() => { setPutOff(true); setSaid(null) }} data-map-later="">{t('studio.store.newer.later')}</SecondaryButton>}
      </div>
    </section>
  )
  return (
    <>
      {isShown && (newer.length > 0 && map !== null
        ? <Newer client={client} projectId={project.id} version={version} map={map} keys={null} mayTake={may.take} onLook={() => setOpen({ is: 'take', keys: null })} onTaken={taken}>{bar}</Newer>
        : bar({ tests: '', buttons: null, refused: null }))}
      <MapDialogs
        client={client} project={project} open={open} mayTake={may.take} sources={offers} onClose={() => setOpen(null)}
        onTaken={(_saved, effect) => taken(effect)}
        onGiven={({ entries }) => say(t('studio.companyMap.gave', counted(entries.filter(({ becomes }) => becomes !== 'same').length)))}
      />
    </>
  )
}

