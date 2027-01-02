import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'

export interface MeanwhileProps {
  /** An answer is on its way. */
  isOff: boolean
  onRead(): void
}

/** In the place of the button for a yes: what came while the page was open stands above, and nobody says yes to something that they have not seen. */
export function Meanwhile({ isOff, onRead }: MeanwhileProps) {
  const { t } = useTexts()
  return (
    <Notice title={t('came.meanwhile')}>
      <p>{t('came.meanwhile.more')}</p>
      <Button className="mt-2" disabled={isOff} onClick={onRead}>
        {t('came.read')}
      </Button>
    </Notice>
  )
}
