/** The lines of the code that show a sentence. */
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { History } from 'lucide-react'
import type { WikiLines } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { FOCUS } from '../looks'
import { linesWord, wholeLinesWord } from './shape'

const LOOK = `rounded-sm font-medium text-accent hover:text-foreground hover:underline ${FOCUS}`

export function LineLink({ lines, isWhole = false }: { lines: WikiLines; isWhole?: boolean }) {
  const { t } = useTranslation()
  const whole = written(wholeLinesWord(lines))
  const says = (
    <>
      <span dir="ltr" className="wrap-anywhere">{isWhole ? whole : written(linesWord(lines))}</span>
      {lines.isChanged && <><History aria-hidden="true" className="ms-0.5 inline size-3.5 align-[-0.15em]" /><span className="sr-only"> ({t('web.wiki.lines.changed')})</span></>}
    </>
  )
  const title = lines.isChanged ? t('web.wiki.lines.changedAt', { place: whole }) : whole
  if (!lines.url) return <span title={title} className="font-medium text-secondary" data-lines={whole}>{says}</span>
  return <a href={lines.url} target="_blank" rel="noreferrer" title={title} className={LOOK} data-lines={whole}>{says}</a>
}

/** `places`: which of the part's `lines`. */
export function LineLinks({ places, lines }: { places: readonly number[]; lines: readonly WikiLines[] }) {
  const shown = places.flatMap((place) => lines[place] ?? [])
  return <>{shown.map((one, n) => <Fragment key={wholeLinesWord(one)}>{n > 0 && ', '}<LineLink lines={one} /></Fragment>)}</>
}
