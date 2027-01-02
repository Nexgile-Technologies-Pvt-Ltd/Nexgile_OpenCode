import { useTexts } from '../../state/console.tsx'
import { NoRealWork } from '../../ui/ForTests.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { isForReal } from '../read-first.ts'
import type { Approval } from '../words.ts'

/**
 * Beside each yes in an area for tests: that it is no real work, or that nobody has called the system behind the action one for tests. Where somebody outside would
 * get it for real, that stands above (`RealNow.tsx`), and nothing here may say otherwise. In an area for real work nothing stands here.
 */
export function HowReal({ view }: { view: Pick<Approval, 'checks' | 'realSystem'> }) {
  const { t } = useTexts()
  if (isForReal(view)) return null
  return view.realSystem === undefined ? <NoRealWork /> : <Notice>{t('inbox.decide.realSystem', { system: visible(view.realSystem) })}</Notice>
}
