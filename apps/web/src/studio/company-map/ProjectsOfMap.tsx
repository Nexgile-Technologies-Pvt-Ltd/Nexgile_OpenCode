/**
 * On the page Versions of the company map (CMP-5): the projects of Studio with copies of its entries, each with the version that it has, what the newer one would change in it, and the entry that
 * it could give to the map. Projects that somebody may not open are not here, and nobody says that there are more of them.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Map as MapIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapVersionMark, StudioMapProject, StudioTakeEffect } from '@nexgile/platform-client'
import { useAnswer } from '../../cloud/use-answer'
import { SecondaryButton } from '../../pages/page-parts'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import { entryName } from '../ontology/entry-words'
import { studioProjectPath } from '../paths'
import { Badge } from '../skills/parts'
import { MapDialogs, type OpenDialog } from './MapDialogs'
import { Newer } from './Newer'
import { useFolded } from './parts'
import { copyOfWords, counted, newerWords, totalOf, TOUCH } from './words'

export interface ProjectsOfMapProps {
  client: StudioClient
  /** Another number: the map has changed, and everything is read again. */
  turn: number
  /** A project has something else of the map now, or the map has something new to decide. */
  onChanged(): void
}

export default function ProjectsOfMap({ client, turn, onChanged }: ProjectsOfMapProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const isOn = useSetFlag('studio.enabled', orgId)
  const read = useAnswer(isOn ? orgId : null, (signal) => client.call('studio.companyMap.projects', { params: { orgId } }, { signal }))
  const before = useRef(turn)
  const { again } = read
  useEffect(() => { if (before.current !== turn) { before.current = turn; again() } }, [turn, again])
  // those that are behind first, because somebody can do something about them
  const projects = (read.value?.projects ?? []).map((one, place) => ({ one, place })).sort((a, b) => Number(totalOf(b.one.newer) > 0) - Number(totalOf(a.one.newer) > 0) || a.place - b.place).map(({ one }) => one)
  const [shown, more, list] = useFolded(projects, 3)
  if (!isOn) return null
  if (read.error !== null) return <section className={CARD}><Problem error={read.error} onRetry={read.again} reading={read.reading} /></section>
  if (!read.value || projects.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-4" data-map-projects={projects.length}>
      <ul ref={list} role="list" className="flex min-w-0 flex-col gap-4">
        {shown.map((project) => <li key={project.project.id} className="min-w-0 outline-none"><Card of={project} map={read.value!.map} client={client} onChanged={() => { again(); onChanged() }} /></li>)}
      </ul>
      {more}
      {read.value.more > 0 && <p className="text-label-sm text-secondary" data-more-projects={read.value.more}>{t('studio.companyMap.projects.more', counted(read.value.more))}</p>}
    </div>
  )
}

function Card({ of: { project, version, copyOf, copies, newer, own, ownCount, may }, map, client, onChanged }: { of: StudioMapProject; map: CompanyMapVersionMark | null; client: StudioClient; onChanged(): void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const id = useId()
  const [open, setOpen] = useState<OpenDialog | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const title = written(project.title)
  const isBehind = totalOf(newer) > 0
  const say = (text: string) => { setOpen(null); setSaid(text); onChanged() }
  const taken = ({ entries }: StudioTakeEffect) => say(t('studio.companyMap.taken', counted(entries.filter(({ becomes }) => becomes !== 'same' && becomes !== 'kept').length)))
  const first = own[0]
  const inside = ({ tests, buttons, refused }: { tests: string; buttons: JSX.Element | null; refused: JSX.Element | null }) => (
    <section className={CARD} aria-labelledby={id} data-map-project={project.id} data-behind={isBehind || undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="flex min-w-0 items-start gap-2 text-label-lg font-semibold">
          <MapIcon aria-hidden="true" className="mt-1 size-4 shrink-0 text-secondary" />
          <span className="min-w-0 wrap-anywhere">{t('studio.companyMap.projects.title', { project: title })}</span>
        </h2>
        {copyOf !== null && <Badge look="plain" data-copy-of={copyOf.number ?? copyOf.at}>{copyOfWords(t, copyOf)}</Badge>}
      </div>
      <p className="text-label-sm wrap-anywhere" data-project-says="">{isBehind && map !== null ? `${newerWords(t, map, newer)} ${tests}`.trim() : t('studio.companyMap.projects.same', counted(copies))}</p>
      <SaidHere isResult>{said !== null && <p className="text-label-sm font-medium" data-map-said="">{said}</p>}</SaidHere>
      {refused}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {buttons}
        <ShellLink href={studioProjectPath(slug, project.id, 'map')} className={`${LINK} inline-flex min-h-8 items-center px-1 pointer-coarse:min-h-11`} aria-label={t('studio.companyMap.projects.openOf', { project: title })} data-project-open="">{t('studio.companyMap.projects.open')}</ShellLink>
        {may.give && first && (
          <span className="flex min-w-0 flex-wrap items-center gap-2 sm:ms-auto">
            {ownCount > 1 && <SecondaryButton className={TOUCH} onClick={() => setOpen({ is: 'give', keys: null })} data-give-others="">{t('studio.companyMap.projects.others')}</SecondaryButton>}
            <SecondaryButton className={TOUCH} onClick={() => setOpen({ is: 'give', keys: [{ kind: first.kind, id: first.id }] })} data-give-own={`${first.kind}/${first.id}`}><span className="min-w-0 wrap-anywhere">{t('studio.companyMap.projects.give', { name: entryName(first) })}</span></SecondaryButton>
          </span>
        )}
      </div>
    </section>
  )
  return (
    <>
      {isBehind && map !== null
        ? <Newer client={client} projectId={project.id} version={version} map={map} keys={null} mayTake={may.take} onLook={() => setOpen({ is: 'take', keys: null })} onTaken={taken}>{inside}</Newer>
        : inside({ tests: '', buttons: null, refused: null })}
      <MapDialogs
        client={client} project={project} open={open} mayTake={may.take} onClose={() => setOpen(null)} onTaken={(_saved, effect) => taken(effect)}
        onGiven={({ entries }) => say(t('studio.companyMap.gave', counted(entries.filter(({ becomes }) => becomes !== 'same').length)))}
      />
    </>
  )
}
