/** On the page of an entry in a project (CMP-5): whether it is a copy of the company map, how it stands beside what the map says now, and the ways from here. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CompanyMapVersionMark, STUDIO_SHARED_KINDS, type StudioSharedKey, type StudioSharedKind, type StudioTakeEffect } from '@nexgile/platform-client'
import { entryPath } from '../../company-map/paths'
import { versionInText } from '../../company-map/versions/words'
import { SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import type { MapKey } from '../ontology/map-entry'
import { Section } from '../ontology/parts'
import { MapDialogs, type OpenDialog } from './MapDialogs'
import { Newer } from './Newer'
import { useProjectMap } from './use-project-map'
import { counted, sameKeys, TOUCH } from './words'

const isShared = ({ kind }: MapKey): boolean => STUDIO_SHARED_KINDS.includes(kind as StudioSharedKind)

export interface FromMapProps {
  client: StudioClient
  project: { id: string; title: string }
  version: number
  entry: MapKey
  onReload(): Promise<void>
}

export default function FromMap(props: FromMapProps) {
  const { orgId } = useCurrentOrg()
  const { client, project, version, entry } = props
  const isOne = isShared(entry)
  const read = useProjectMap(client, { orgId, projectId: project.id }, version)
  if (!isOne || !read?.value) return null
  return <Part {...props} of={read.value} again={read.again} />
}

function Part({ client, project, version, entry, onReload, of: { copies, own, map, may }, again }: FromMapProps & { of: NonNullable<NonNullable<ReturnType<typeof useProjectMap>>['value']>; again(): void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const [open, setOpen] = useState<OpenDialog | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const key = { kind: entry.kind as StudioSharedKind, id: entry.id } satisfies StudioSharedKey
  const copy = copies.find((one) => sameKeys(one, key))
  const mine = own.find((one) => sameKeys(one, key))
  // a draft in no file, or one that was taken out of the package
  if (!copy && !mine) return null
  const of = (version: CompanyMapVersionMark) => ({ version: versionInText(t, version) })
  const words = mine ? t(mine.inMap ? 'studio.companyMap.entry.ownInMap' : 'studio.companyMap.entry.own')
    : copy!.state === 'closed' ? t('studio.companyMap.entry.closed')
    : copy!.state === 'gone' ? t('studio.companyMap.entry.gone')
    : copy!.state === 'part' ? t('studio.companyMap.entry.part')
    : t(copy!.state === 'newer' ? 'studio.companyMap.entry.newer' : 'studio.companyMap.entry.same', copy!.version ? of(copy!.version) : { version: '' })
  const isInMap = mine?.inMap === true || (copy !== undefined && copy.state !== 'closed' && copy.state !== 'gone')
  const say = (text: string) => { setOpen(null); setSaid(text); again() }
  const look = () => setOpen({ is: 'take', keys: [key] })
  const taken = ({ entries }: StudioTakeEffect) => {
    say(t('studio.companyMap.taken', counted(entries.filter(({ becomes }) => becomes !== 'same' && becomes !== 'kept').length)))
    void onReload()
  }
  const inside = ({ tests, buttons, refused }: { tests: string; buttons: JSX.Element | null; refused: JSX.Element | null }) => (
    <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-from-company-map={copy?.state ?? (mine?.inMap ? 'beside' : 'own')} data-copy-changed={copy?.changed || undefined}>
      <p className="wrap-anywhere">{words}{copy?.changed && ` ${t('studio.companyMap.entry.changed')}`}{tests !== '' && ` ${tests}`}</p>
      <SaidHere>{said !== null && <p className="font-medium" data-map-said="">{said}</p>}</SaidHere>
      {refused}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {buttons}
        {mine?.inMap === true && <SecondaryButton className={TOUCH} onClick={look} data-entry-difference="">{t('studio.companyMap.difference')}</SecondaryButton>}
        {may.give && (mine !== undefined || (copy!.changed && copy!.state !== 'closed')) && <SecondaryButton className={TOUCH} onClick={() => setOpen({ is: 'give', keys: [key] })} data-entry-give="">{t('studio.companyMap.give.title')}</SecondaryButton>}
        {isInMap && <ShellLink href={entryPath(slug, key)} className={`${LINK} inline-flex min-h-8 items-center px-1 pointer-coarse:min-h-11`} data-entry-in-map="">{t('studio.companyMap.entry.open')}</ShellLink>}
      </div>
    </div>
  )
  return (
    <Section title={t('studio.companyMap.entry.title')} name="company-map">
      {copy?.state === 'newer' && map !== null
        ? <Newer client={client} projectId={project.id} version={version} map={map} keys={[key]} mayTake={may.take} onLook={look} onTaken={taken}>{inside}</Newer>
        : inside({ tests: '', buttons: null, refused: null })}
      <MapDialogs
        client={client} project={project} open={open} mayTake={may.take} onClose={() => setOpen(null)}
        onTaken={(_saved, effect) => taken(effect)}
        onGiven={({ entries }) => say(t('studio.companyMap.gave', counted(entries.filter(({ becomes }) => becomes !== 'same').length)))}
      />
    </Section>
  )
}
