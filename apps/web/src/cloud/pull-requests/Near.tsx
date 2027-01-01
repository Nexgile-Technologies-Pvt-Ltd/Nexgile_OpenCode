/** What is drawn only when it comes near the eye: until then a space of about its height stands there. Once drawn, it stays. Whoever searches the page with the browser finds all of it. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { usePageSearch } from '@nexgile/ui/page-search'

/** So far from the edge of the window it is drawn already. */
const NEAR = '1200px 0px'
const seen = new WeakMap<Element, () => void>()
let observer: IntersectionObserver | null = null
function watch(element: Element, tell: () => void): () => void {
  observer ??= new IntersectionObserver((entries) => { for (const { isIntersecting, target } of entries) if (isIntersecting) seen.get(target)?.() }, { rootMargin: NEAR })
  const own = observer
  seen.set(element, tell)
  own.observe(element)
  return () => {
    seen.delete(element)
    own.unobserve(element)
  }
}

export function Near({ height, isNeeded, onNear, children }: { /** About so high it will be, in pixels. */ height: number; /** Somebody goes there: it is drawn at once. */ isNeeded: boolean; onNear?: () => void; children: ReactNode }) {
  const [isNear, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const place = useRef<HTMLDivElement>(null)
  const isThere = usePageSearch(!isNear) || isNear || isNeeded
  const tell = useRef(onNear)
  tell.current = onNear
  useEffect(() => {
    if (isThere) tell.current?.()
    else if (place.current) return watch(place.current, () => setNear(true))
  }, [isThere])
  useEffect(() => { if (isNeeded) setNear(true) }, [isNeeded])
  return isThere ? <>{children}</> : <div ref={place} aria-hidden="true" style={{ height }} data-not-near="" />
}
