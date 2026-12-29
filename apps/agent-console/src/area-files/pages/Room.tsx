/** How much room the files of the area take: in one line, and as a notice from 80 % on. */
import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { sizeOf } from '../../ui/size.ts'
import { useHeard } from '../../ui/Voice.tsx'
import type { Space } from '../look.ts'

/** `12,418 files · 38.2 GB of 100 GB` */
export function roomText({ t, language }: Texts, { files, bytes, most }: Space): string {
  const size = sizeOf(language, bytes)
  return `${t('areaFiles.count', { count: files, files: files.toLocaleString(language) })} · ${most === null ? size : t('areaFiles.room', { size, most: limitText(language, most) })}`
}
/** A limit is a round number: `100 GB`. */
const limitText = (language: Texts['language'], bytes: number): string => sizeOf(language, bytes).replace(/[.,]0(?=\s)/, '')

export function SpaceNotice({ space: { state, bytes, most } }: { space: Space }) {
  const { t, language } = useTexts()
  // never "100 %" while there is a little left
  const share = new Intl.NumberFormat(language, { style: 'percent' }).format(Math.floor((bytes / Math.max(most ?? 1, 1)) * 100) / 100)
  const title = state === 'full' ? t('areaFiles.full') : t('areaFiles.tight', { share })
  const isHere = state !== 'free' && most !== null
  useHeard(() => (isHere ? title : ''), { when: state, isAside: true })
  if (!isHere) return null
  return (
    <div className="mb-4 max-w-4xl">
      <Notice kind={state === 'full' ? 'bad' : 'info'} title={title}>
        {t(state === 'full' ? 'areaFiles.full.more' : 'areaFiles.tight.more')}
      </Notice>
    </div>
  )
}
