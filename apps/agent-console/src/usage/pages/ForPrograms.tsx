/** For a finance program: the address of the report that the page shows, and the key for it. A time with a name stays a name, so the program always asks for its last month. */
import type { RefObject } from 'react'
import { addressOf } from '../../api/client.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { Link } from '../../ui/Link.tsx'
import { type Asked, daysAsked } from '../asked.ts'

export function ForPrograms({ area, heading, asked: { time, by, then } }: { area: AreaOfMe; heading: RefObject<HTMLHeadingElement>; asked: Asked }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const url = new URL(address.base + addressOf('usage.report', { area: area.id }, { ...daysAsked(time), by, then: then ?? undefined, format: 'csv' }), globalThis.location.href).href
  return (
    <section aria-labelledby="for-programs" className="min-w-0 rounded-lg border bg-paper px-4 py-4">
      <h2 id="for-programs" ref={heading} tabIndex={-1} className="mb-2 text-label-lg font-semibold">
        {t('usage.programs.title')}
      </h2>
      <CopyText text={url} name={t('usage.programs.address')} label={t('usage.programs.copy')} copied="usage.programs.copied" notCopied="usage.programs.notCopied" />
      <p className="mt-3 text-label text-secondary">
        {t('usage.programs.key')}{' '}
        {maySee({ needs: 'access_keys.create' }, area.roles) && (
          <Link to={areaPath(area.id, 'access')} className="underline underline-offset-2">
            {t('usage.programs.makeKey')}
          </Link>
        )}
      </p>
    </section>
  )
}
