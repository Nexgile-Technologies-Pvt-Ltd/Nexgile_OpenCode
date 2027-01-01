import { useAnswer, useTexts } from '../../state/console.tsx'
import { StopsOnTheMap } from '../../systems/pages/OnTheMap.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'

/** Who can no longer work with a connection, before somebody removes it, and why it cannot be removed yet. */
export function Losing({ area, name, kind }: { area: string; name: string; kind: string | undefined }) {
  const { t, language } = useTexts()
  const known = useAnswer('connections.uses', { params: { area, connection: name } })
  const { packages = [], index = null, people = 0 } = known.data ?? {}
  const listed = (all: ReadonlyArray<{ title: string }>): string => new Intl.ListFormat(language).format([...new Set(all.map(({ title }) => visible(title)))])
  const active = packages.filter(({ isActive }) => isActive)
  // only runs that began with a version before it still need it
  const before = packages.filter((one) => !one.isActive && !active.some(({ package: name }) => name === one.package))
  const [bases, schedules] = [known.data?.bases ?? [], known.data?.schedules ?? []]
  const first = [
    active.length > 0 && t('connect.remove.used', { packages: listed(active), count: active.length }), before.length > 0 && t('connect.remove.openRuns', { packages: listed(before) }),
    packages.length === 0 && !index && t('connect.remove.unused'), t('connect.remove.secret'),
  ]
  return (
    <KnownPart known={known} isSecond>
      <div className="space-y-2 text-label wrap-anywhere">
        {index && <p className="font-medium">{t('connect.remove.index', { base: visible(index.title) })}</p>}
        <p>{first.filter(Boolean).join(' ')}</p>
        <StopsOnTheMap entries={known.data?.map ?? []} />
        {people > 0 && <p>{t('connect.remove.people', { count: people })}</p>}
        {bases.length > 0 && <p>{t(kind === 'document_system' ? 'connect.remove.documents' : 'connect.remove.bases', { bases: listed(bases), count: bases.length })}</p>}
        {schedules.length > 0 && <p>{t('connect.remove.schedules', { schedules: listed(schedules), count: schedules.length })}</p>}
      </div>
    </KnownPart>
  )
}
