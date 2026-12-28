/** The place of the menu "Help" in a frame. Its code comes after the page, only in an area with short tours, and nothing is missing without it. */
import { useEffect, useState, type ComponentType } from 'react'
import { withLateTexts } from '../i18n/index.ts'
import { isHere } from '../pages/index.ts'
import type { ToursProps } from '../tours/Tours.tsx'
import { PageGuard } from './OpenPage.tsx'

let loaded: ComponentType<ToursProps> | null = null

export function Help(props: ToursProps) {
  const isOn = isHere({ feature: 'tours' }, props.area)
  const [Tours, setTours] = useState<ComponentType<ToursProps> | null>(() => loaded)
  useEffect(() => {
    if (!isOn || Tours) return
    let isGone = false
    withLateTexts(import('../tours/Tours.tsx'), 'tour').then((file) => {
      loaded = file.Tours
      if (!isGone) setTours(() => file.Tours)
    }, () => {})
    return () => void (isGone = true)
  }, [isOn, Tours])
  return isOn && Tours && (
    <PageGuard fallback={null}>
      <Tours {...props} />
    </PageGuard>
  )
}
