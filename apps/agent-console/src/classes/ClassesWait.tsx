import { type AreaOfMe, maySee } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'

/** Above the inbox: how many cases and files wait for this person to agree to a lower class. */
export function ClassesWait({ area }: { area: Pick<AreaOfMe, 'id' | 'roles'> }) {
  const { t } = useTexts()
  const mayDecide = maySee({ needs: 'class_changes.decide' }, area.roles)
  const known = useAnswer('class_changes.list', { params: { area: area.id } }, { waits: !mayDecide })
  const count = known.data?.changes.filter(({ may }) => may.includes('decide')).length ?? 0
  if (count === 0) return null
  return (
    <div className="mb-4">
      <Notice>
        <Link to={areaPath(area.id, 'inbox', 'classes')} className="font-medium underline underline-offset-2">
          {known.data?.more ? t('classes.waitMany', { count }) : t('classes.wait', { count })}
        </Link>
      </Notice>
    </div>
  )
}
