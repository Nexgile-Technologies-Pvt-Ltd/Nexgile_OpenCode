/** From where people, programs and events hand in a link to a file, beside how large a file can be: whoever has a larger one looks for the way here. */
import { useId } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import type { LinkPlace } from '../link-places.ts'
import type { Space } from '../look.ts'

const CHANGED = { path: 'files/link-places', load: async () => (await withLateTexts(import('./PlacesToChange.tsx'), 'areaFiles', 'areaFiles.links', 'changes', 'setting')).PlacesToChange }

interface LinkPlacesProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<Space>
  refresh(): void
}

export function LinkPlaces({ area, me, known, refresh }: LinkPlacesProps) {
  const { t } = useTexts()
  const id = useId()
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} tabIndex={-1} className="mb-2 text-label-lg font-semibold">
        {t('areaFiles.byLink')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('areaFiles.byLink.about')}</p>
      <KnownPart known={known} isSecond>
        {known.data && (mayChange ? <OpenPage page={CHANGED} area={area.id} me={me.id} links={known.data.links} refresh={refresh} /> : <PlaceList places={known.data.links.places} />)}
      </KnownPart>
    </section>
  )
}

function PlaceList({ places }: { places: readonly LinkPlace[] }) {
  const { t } = useTexts()
  if (places.length === 0) return <p className="text-label">{t('areaFiles.byLink.none')}</p>
  return (
    <ul className="space-y-1 text-label">
      {places.map(({ place, title }) => (
        <li key={place} className="wrap-anywhere">
          {visible(title)}
        </li>
      ))}
    </ul>
  )
}
