import { useTexts } from '../../state/console.tsx'
import { NoRealWork } from '../../ui/ForTests.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'

/** Beside each yes in an area for tests. `system`: nobody has called the one behind the action one for tests, so nobody may press lightly. In an area for real work nothing stands here. */
export function HowReal({ system }: { system: string | undefined }) {
  const { t } = useTexts()
  return system === undefined ? <NoRealWork /> : <Notice>{t('inbox.decide.realSystem', { system: visible(system) })}</Notice>
}
