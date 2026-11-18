import { useEffect, useRef, useState } from 'react'
import { revealMore, streamRevealTickMs } from './stream-reveal'

/**
 * The part of a streaming text to show now: it comes into view a few words per beat
 * (stream-reveal.ts), as in Claude's apps, instead of in lumps as deltas arrive. Text there when
 * the component mounts (a session switch mid-stream) shows at once; the whole text once the
 * stream ends. Used by the answer card and by the turn's commentary, which is where a reply
 * streams until it is known to be the answer. Pair it with Markdown `streamingFade`.
 *
 * @param streaming - The text is still streaming
 * @param held - Hold the beat (the answer is buffered and not on screen yet), so its first words
 *   flow in once it shows instead of appearing as a block
 */
export function useStreamReveal(text: string, streaming: boolean, held = false): string {
  const [shown, setShown] = useState(text)
  const textRef = useRef(text)
  textRef.current = text

  useEffect(() => {
    if (!streaming) setShown(text)
  }, [text, streaming])

  useEffect(() => {
    if (!streaming || held) return
    let timer: ReturnType<typeof setTimeout>
    const beat = () => {
      setShown(current => revealMore(textRef.current, current))
      timer = setTimeout(beat, streamRevealTickMs(textRef.current.length))
    }
    timer = setTimeout(beat, streamRevealTickMs(textRef.current.length))
    return () => clearTimeout(timer)
  }, [streaming, held])

  return streaming ? shown : text
}
