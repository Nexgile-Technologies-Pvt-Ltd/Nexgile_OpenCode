/** Where the parts of a knowledge base are searched: in the database of the Runtime, or in an index of the company (KBS-7). An administrator connects one on a page of its own. */
import { type ReactNode, useId } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { useTexts } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { basePath, indexPath } from '../address.ts'
import { nameOfIndex } from '../name-of-index.ts'
import type { OneBase } from '../words.ts'

interface OfPlace {
  area: Pick<AreaOfMe, 'id' | 'roles'>
  base: OneBase
}
const mayConnectIndex = (roles: readonly string[]): boolean => maySee({ needs: 'knowledge_bases.save_index' }, roles)

/** At the end of the sources. */
export function WhereIndexIs({ area, base: { id: base, index } }: OfPlace) {
  const { t } = useTexts()
  const id = useId()
  const may = mayConnectIndex(area.roles)
  return (
    <section aria-labelledby={id} className="max-w-3xl rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.place')}
      </h2>
      <ul className="space-y-2 text-label">
        <Place isUsed={index?.use !== 'read'}>
          <span className="font-medium">{t('bases.place.ours')}</span>
          {index === null && <Used />}
          {index?.use === 'write' && <span className="basis-full text-secondary">{t(index.texts ? 'bases.place.ours.texts' : 'bases.place.ours.write')}</span>}
        </Place>
        <Place isUsed={index !== null} go={may && (index ? <LinkButton to={indexPath(area.id, base)}>{t('bases.place.see')}</LinkButton> : <LinkButton to={indexPath(area.id, base)} aria-label={t('bases.place.connect.of')}>{t('bases.place.connect')}</LinkButton>)}>
          {index ? (
            <>
              <span className="min-w-0 font-medium wrap-anywhere">{nameOfIndex(index)}</span>
              <Used />
            </>
          ) : (
            <span className="min-w-0">
              {t('bases.place.theirs')} {!may && <span className="text-secondary">{t('bases.place.administrator')}</span>}
            </span>
          )}
        </Place>
      </ul>
    </section>
  )
}

function Used() {
  const { t } = useTexts()
  return <Pill tone="good">{t('bases.place.used')}</Pill>
}

/** The dot repeats what the words say. */
function Place({ isUsed, go, children }: { isUsed: boolean; go?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Dot tone={isUsed ? 'good' : 'plain'} />
      {/* the button stands below the words where both have too little room beside each other */}
      <span className="flex min-w-0 flex-1 basis-44 flex-wrap items-center gap-x-2 gap-y-1">{children}</span>
      {go}
    </li>
  )
}

const LINK = 'inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11'

/** Only administrators have that page. */
export function SeeIndex({ area, base }: OfPlace) {
  const { t } = useTexts()
  if (!mayConnectIndex(area.roles)) return null
  return (
    <Link to={indexPath(area.id, base.id)} className={LINK}>
      {t('bases.place.see')}
    </Link>
  )
}

/** In place of what only documents of the Runtime have. `children`: what is not here because of that. `hasTest`, `hasIndex`: the page has no other way there. */
export function StandsOutside({ area, base, hasTest = true, hasIndex = true, children }: OfPlace & { hasTest?: boolean; hasIndex?: boolean; children?: ReactNode }) {
  const { t } = useTexts()
  const { may, index } = base
  return (
    <div className="max-w-3xl">
      <Notice title={t('bases.outside', { index: nameOfIndex(index!) })}>
        <p>{children ?? t('bases.outside.more')}</p>
        <p className="flex flex-wrap gap-x-4">
          {hasTest && (may.search || may.set) && (
            <Link to={basePath(area.id, base.id, 'test')} className={LINK}>
              {t('bases.tab.test')}
            </Link>
          )}
          {hasIndex && <SeeIndex area={area} base={base} />}
        </p>
      </Notice>
    </div>
  )
}
