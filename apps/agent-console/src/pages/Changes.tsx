/** `areas/<area>/changes`: which settings of the area administrators have changed here, and why. `changes/<number>`: one of them (docs/agents/area-settings.md). */
import { ChangeList } from '../settings/pages/ChangeList.tsx'
import { ChangePage } from '../settings/pages/ChangePage.tsx'
import { useTexts } from '../state/console.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'

export function Changes({ area, me, rest: [number] }: ConsolePageProps) {
  const { t } = useTexts()
  if (number === undefined) return <ChangeList area={area} me={me} />
  if (/^[1-9]\d{0,8}$/.test(number)) return <ChangePage key={number} area={area} me={me} number={number} />
  return (
    <Page title={t('changes.title')}>
      <ErrorNotice error={{ code: 'not_found', requestId: null }} isPage />
    </Page>
  )
}
