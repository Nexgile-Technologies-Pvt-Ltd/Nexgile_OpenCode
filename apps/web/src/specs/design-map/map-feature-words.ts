/** What a feature on the map says of itself (DGN-4): what is open, and what says that it lives on a part. Pure. */
import type { TFunction } from 'i18next'
import type { MapFeature, MapFeatureBox } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { flagsWords, WORK_WORDS } from '../features/in-depth/words'

/** "1 flag, planned"; of one with nothing open only how far it is. */
export const openWords = (t: TFunction, { flags, work }: Pick<MapFeature, 'flags' | 'work'>): string => [flags > 0 && flagsWords(flags, t), t(WORK_WORDS[work])].filter(Boolean).join(', ')

/** "its code, 3 files, and Olivia Owner". */
export function byWords(t: TFunction, { by, files }: MapFeatureBox, said: MapFeature['said'], locale: string): string {
  const words = by.map((one) => {
    if (one === 'code') return t('specs.designMap.features.by.code', { count: files })
    if (one === 'design') return t('specs.designMap.features.by.design')
    return said?.by ? t('specs.designMap.features.by.person', { name: said.by }) : t('specs.designMap.features.by.somebody')
  })
  return formatList(words, { locale })
}
