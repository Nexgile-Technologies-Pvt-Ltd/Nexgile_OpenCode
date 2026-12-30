/** The designs of emails that are in use in Studio and that this Runtime does not have: why not, and what somebody does about it. */
import { useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Designs } from '../designs.ts'

/** `mayChange`: the person administers this area, and the page Studio is there for them. */
export function NotHereYet({ area, mayChange, studio: { organization, isSignerTrusted, isOnPages, waiting } }: { area: string; mayChange: boolean; studio: NonNullable<Designs['studio']> }) {
  const { t } = useTexts()
  const isRefused = isSignerTrusted === false
  return (
    <div className="px-4 pb-4">
      <Notice title={t(isRefused ? 'outside.design.waits.refused' : 'outside.design.waits', { organization: visible(organization) })}>
        <ul className="list-disc space-y-1 pl-5">
          {waiting.map(({ name, title, number }) => (
            <li key={name} className="break-words">
              <bdi>{visible(title)}</bdi>, {t('outside.design.version', { number })}
            </li>
          ))}
        </ul>
        <p className="mt-2">{t(!isRefused ? 'outside.design.waits.more' : isOnPages ? 'outside.design.waits.page' : 'outside.design.waits.file')}</p>
        {isRefused && isOnPages && mayChange && (
          <p>
            <Link to={areaPath(area, 'studio')} className="font-medium underline underline-offset-2">
              {t('outside.design.waits.toPage')}
            </Link>
          </p>
        )}
      </Notice>
    </div>
  )
}
