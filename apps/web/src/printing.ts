import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

/**
 * Whether the page is just put on paper (Ctrl+P, "Save as PDF"). A long list that draws only the rows in view draws all
 * of them meanwhile: paper does not scroll, so what is not drawn is missing on it, with an empty place where it stands.
 */
export function usePrinting(): boolean {
  const [isPrinting, setPrinting] = useState(false)
  useEffect(() => {
    // the browser takes the page as it is when the event's listeners return
    const before = () => flushSync(() => setPrinting(true))
    const after = () => setPrinting(false)
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [])
  return isPrinting
}
