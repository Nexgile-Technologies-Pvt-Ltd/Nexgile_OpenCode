/**
 * BIG-1: how much room a project has left for features or for designs, once nine tenths are used, and what helps (docs/specs/features.md,
 * "How much room a project has"). It stands on the Features page, on Requirements and on the design map. Nobody with a part of the project
 * sees it: the server does not tell them, for the number says how many others there are.
 *
 * **Show what can go** is for everybody who sees the project; **Divide the project** for those who may make one.
 */
import { useEffect, useState } from 'react'
import { Gauge } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { roomLeft, type RoomLeft, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { canCreateProject } from '../permissions'
import { specsProblem } from '../specs-errors'
import { DivideProjectDialog } from './DivideProjectDialog'
import { forgetDivision, keptDivision, type Division } from './kept-division'
import { MayGoDialog } from './MayGoDialog'

export type RoomOf = 'features' | 'designs'

export interface RoomNoticeProps {
  of: RoomOf
  /** Null while there is room enough: nothing is shown then, except a dialog that is open still. */
  room: RoomLeft | null | undefined
  org: Pick<CurrentOrg, 'orgId' | 'slug' | 'personal' | 'role'>
  project: SpecProjectDetail
  client: SpecsClient
  /** Features were deleted here. */
  onChanged?(): void
}

export function RoomNotice({ of, room: now, org, project, client, onChanged }: RoomNoticeProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'mayGo' | 'divide' | null>(null)
  // whoever divides a project here makes the room that ends the notice: it stays until their dialog is closed
  const [last, setLast] = useState(now)
  if (now && now !== last) setLast(now)
  const [kept, setKept] = useState<Division | null>(null)
  useEffect(() => {
    const division = keptDivision(project.id, of)
    if (!division) return
    let isHere = true
    // nothing is deleted here for a project that is gone by now
    client.call('specs.projects.get', { params: { orgId: org.orgId, projectId: division.copy.projectId } }).then(
      () => {
        if (!isHere) return
        setKept(division)
        setOpen((other) => other ?? 'divide')
      },
      (error: unknown) => {
        if (specsProblem(error).gone) forgetDivision(project.id)
      },
    )
    return () => {
      isHere = false
    }
  }, [client, org.orgId, project.id, of])
  const close = () => {
    setKept(null)
    setOpen(null)
  }
  const room = now ?? (open ? last : null)
  const divide = open === 'divide' && <DivideProjectDialog org={org} project={project} client={client} of={of} kept={kept} onClose={close} onChanged={onChanged} />
  if (!room) return divide || null
  const isFull = roomLeft(room) === 0
  const { used, max, weeksLeft } = room
  const title = [
    t(of === 'features' ? 'specs.room.used.features' : 'specs.room.used.designs', { used: formatNumber(used), max: formatNumber(max) }),
    ...(isFull ? [t('specs.room.full')] : weeksLeft !== null ? [t('specs.room.weeks', { count: weeksLeft })] : []),
  ].join(' ')
  const text = of === 'features' ? t(isFull ? 'specs.room.help.featuresFull' : 'specs.room.help.features') : t(isFull ? 'specs.room.help.designsFull' : 'specs.room.help.designs')
  return (
    <section aria-label={title} className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-info/50 bg-info-tint px-4 py-3 text-foreground" data-room-notice={of} data-room-used={used}>
      {/* on a phone, and over the picture of the map, the buttons come below the words */}
      <div className="flex min-w-0 flex-[1_1_20rem] items-start gap-3 text-label-sm">
        <Gauge aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
        <div className="min-w-0 wrap-anywhere">
          <p className="font-semibold">{title}</p>
          <p className="text-foreground/80">{text}</p>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2 [&>button]:max-sm:min-h-11 [&>button]:pointer-coarse:min-h-11">
        <SecondaryButton onClick={() => setOpen('mayGo')} data-room-may-go="">{t('specs.room.show')}</SecondaryButton>
        {canCreateProject(org.role) && <PrimaryButton onClick={() => setOpen('divide')} data-room-divide="">{t('specs.room.divide')}</PrimaryButton>}
      </div>
      {open === 'mayGo' && <MayGoDialog of={of} orgId={org.orgId} orgSlug={org.slug} project={project} client={client} onClose={() => setOpen(null)} />}
      {divide}
    </section>
  )
}
