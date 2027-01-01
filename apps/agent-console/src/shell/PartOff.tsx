import { useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { Said } from '../ui/Voice.tsx'

/** It goes away by itself: who the person is, is asked again from time to time, and the answer says which parts are on. */
export function PartOff() {
  const { t } = useTexts()
  const title = t('partOff.title')
  return (
    <Page title={title}>
      {/* it comes in the place of what somebody was reading, and nobody has pressed anything */}
      <Said isAnswer isAside className="max-w-prose">
        <span className="sr-only">{title}. </span>
        {t('partOff.more')}
      </Said>
    </Page>
  )
}
