/** A picture in a place that is smaller than it, as an image, a diagram and a design are shown. */
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useRichBlockInteractions } from '../../overlay/useRichBlockInteractions'

const BOX = { width: 1_200, height: 900 }

function Picture() {
  const place = useRef<HTMLDivElement>(null)
  const [pressed, setPressed] = useState(0)
  const { scale, translate, zoomByStep, zoomToPreset, isAnimating, setIsAnimating, surface } = useRichBlockInteractions({ isOpen: true, containerRef: place, keyboardShortcuts: false })
  return (
    <>
      <button type="button" onClick={() => zoomByStep('in')}>Closer</button>
      <button type="button" onClick={() => zoomToPreset(25)}>Small</button>
      <div
        ref={place} {...surface} data-place
        style={{ width: 360, height: 300, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', userSelect: 'none' }}
      >
        <div
          data-picture onTransitionEnd={() => setIsAnimating(false)}
          style={{ ...BOX, flexShrink: 0, position: 'relative', background: '#ddd', transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`, transition: isAnimating ? 'transform 50ms' : 'none' }}
        >
          <button type="button" onClick={(event) => { event.stopPropagation(); setPressed((now) => now + 1) }} style={{ position: 'absolute', left: 560, top: 430, width: 80, height: 40 }}>Frame</button>
        </div>
      </div>
      <p data-pressed>{pressed}</p>
      <div style={{ height: 2_000 }} />
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Picture />)
