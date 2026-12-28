/** **Mark as do not touch** beside a place in the code (MAP-5). Nothing where the person may not add one, or the page has no form for it. */
import { CircleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { askToMark, useMayMark, type MarkedPlace } from './marking'
import './do-not-touch.css'

/** `named`: the page has several of these buttons, so each says which file it is about. */
export function MarkButton({ place, named = false }: { place: MarkedPlace; named?: boolean }) {
  const { t } = useTranslation()
  const mayMark = useMayMark()
  if (!mayMark) return null
  return (
    <button type="button" className="mark-button" onClick={() => askToMark({ places: [place] })} data-mark-this={place.path} data-print-hide="">
      <CircleAlert aria-hidden="true" />
      {t('specs.doNotTouch.mark.action')}
      {named && <span className="sr-only"> {place.path}</span>}
    </button>
  )
}
