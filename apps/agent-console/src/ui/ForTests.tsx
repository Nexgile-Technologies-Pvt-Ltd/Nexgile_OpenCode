/**
 * What the pages say of an area that the settings of the Runtime call one for tests (`isForTests`). Beside the name of the area in the frame it stands all the
 * time, and where somebody decides or starts something it stands once more. Of an area for real work nothing is said, so whoever reads nothing knows it too.
 */
import { createContext, useContext } from 'react'
import type { Texts } from '../i18n/index.ts'
import type { AreaOfMe } from '../pages/index.ts'
import { useTexts } from '../state/console.tsx'
import { Pill } from './Pill.tsx'

type Named = Pick<AreaOfMe, 'name' | 'isForTests'>

/** Of the area whose pages stand below it. The title of the window begins with it. */
const InTests = createContext(false)
export const PagesForTests = InTests.Provider
export const useInTests = (): boolean => useContext(InTests)

export function TestMark({ area }: { area: Pick<Named, 'isForTests'> | null }) {
  const { t } = useTexts()
  return area?.isForTests ? <span title={t('shell.forTests.more')} className="shrink-0"><Pill tone="info">{t('shell.forTests')}</Pill></span> : null
}

/** In a list of areas, whose entries hold text alone. */
export const nameInList = (t: Texts['t'], { name, isForTests }: Named): string => (isForTests ? `${name} (${t('shell.forTests')})` : name)

/** Beside a button that does something for good. Where it reaches a system that nobody has called one for tests, the page says that in its place: nobody may press lightly there. */
export function NoRealWork() {
  const { t } = useTexts()
  return useInTests() ? <p className="text-label">{t('shell.forTests.more')}</p> : null
}
