import { useEffect, useRef } from 'react'

export type BallLook = 'calm' | 'listens' | 'thinks' | 'speaks' | 'off'

/** The round sign of a talk. It grows with the voice of the answer; the words beside it say the same, so nobody has to see it. */
export function Ball({ look, loudness }: { look: BallLook; loudness?: () => number }) {
  const ball = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const own = ball.current
    if (!own || look !== 'speaks' || !loudness || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let frame = requestAnimationFrame(function draw() {
      own.style.setProperty('--loudness', loudness().toFixed(3))
      frame = requestAnimationFrame(draw)
    })
    return () => {
      cancelAnimationFrame(frame)
      own.style.removeProperty('--loudness')
    }
  }, [look, loudness])
  return <div ref={ball} aria-hidden="true" className="talk-ball mx-auto size-28 shrink-0 rounded-full" data-look={look} />
}
