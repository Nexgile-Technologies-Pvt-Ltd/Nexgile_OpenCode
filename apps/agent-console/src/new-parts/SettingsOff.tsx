/** Why no page changes settings in this area, and for an administrator the way to the page where they turn the part "Changing settings" on. */
import type { TextKey } from '../i18n/index.ts'
import { type AreaOfMe, maySee } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'
import { useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'

/** `says`: the sentence of the page around it, with the name of the part in it. Its words come from `area-parts.ts`, which is too large for these pages. */
export function SettingsOff({ area, says }: { area: AreaOfMe; says: TextKey }) {
  const { t } = useTexts()
  return (
    <>
      <p>{t(says)}</p>
      {maySee({ needs: 'new_parts.list' }, area.roles) && (
        <p>
          <Link to={areaPath(area.id, 'new-parts')} className="inline-flex min-h-6 items-center font-medium underline underline-offset-2 pointer-coarse:min-h-11">
            {t('newParts.title')}
          </Link>
        </p>
      )}
    </>
  )
}
