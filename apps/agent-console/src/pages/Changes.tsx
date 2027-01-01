/** `areas/<area>/changes`: which settings of the area administrators have changed here, and why. `changes/<number>`: one of them (docs/agents/area-settings.md). `changes/print`: the overview for paper. */
import type { Texts } from '../i18n/index.ts'
import { titleOf } from '../new-parts/title.ts'
import { Paper } from '../settings/overview/Paper.tsx'
import { ChangeList } from '../settings/pages/ChangeList.tsx'
import { ChangePage } from '../settings/pages/ChangePage.tsx'
import { useWhileOff } from '../shell/while-off.tsx'
import { InOtherWords, useTexts } from '../state/console.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { Page } from '../ui/Page.tsx'
import { type ConsolePageProps, isHere } from './index.ts'

export function Changes({ area, me, rest: [number] }: ConsolePageProps) {
  const { t } = useTexts()
  const hasPaper = isHere({ feature: 'changes_overview' }, area)
  const whileOff = useWhileOff(hasPaper)
  if (number === 'print') return !hasPaper ? whileOff : <InOtherWords words={withTitles}><Paper area={area} me={me} /></InOtherWords>
  if (number === undefined || /^[1-9]\d{0,8}$/.test(number)) return <InOtherWords words={withTitles}>{number === undefined ? <ChangeList area={area} me={me} /> : <ChangePage key={number} area={area} me={me} number={number} />}</InOtherWords>
  return (
    <Page title={t('changes.title')}>
      <ErrorNotice error={{ code: 'not_found', requestId: null }} isPage />
    </Page>
  )
}

/** A part of the area by its title and not by its name in the settings file. The words of the parts come with this page alone, because the other pages with settings have none of them. */
const withTitles = (texts: Texts): Texts => ({ ...texts, t: (key, values) => texts.t(key, key === 'setting.parts' ? { ...values, key: titleOf(texts, String(values?.key)) } : values) })
