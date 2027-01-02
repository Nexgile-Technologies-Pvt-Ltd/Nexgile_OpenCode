import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'

export const ToModels = ({ area }: { area: string }) => {
  const { t } = useTexts()
  return (
    <p className="mb-3">
      <Link to={areaPath(area, 'models')} className="text-label underline underline-offset-2">
        {t('models.makers.back')}
      </Link>
    </p>
  )
}
