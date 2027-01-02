/** On the page of a run that has not begun: what it was started with, and the way to the decision when it waits because its sender has sent so much. */
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Brought, type BroughtProps } from './Brought.tsx'

export interface NotBegunProps extends BroughtProps {
  /** It waits at this start until somebody has looked. */
  heldAt: string | undefined
}

export function NotBegun({ heldAt, ...of }: NotBegunProps) {
  const { t } = useTexts()
  return (
    <div className="mt-4 max-w-3xl space-y-3">
      {heldAt !== undefined && (
        <Notice title={t('runs.brought.held')}>
          <Link to={areaPath(of.area, 'starts', 'systems')} className="underline underline-offset-2">{t('runs.brought.held.go')}</Link>
        </Notice>
      )}
      <Brought {...of} />
    </div>
  )
}
