/**
 * A small mark behind words, such as the source of a sentence. On the page its ground sets it apart. Copied into another program it has no ground:
 * "at most 12" with the source 3 behind it was "at most 123 Handbook". So it is copied in brackets, which nobody sees and nobody hears
 * (`copied-only` in styles/copied.css).
 */
import type { ReactNode } from 'react'

export function InBrackets({ children }: { children: ReactNode }) {
  return (
    <>
      <span aria-hidden="true" className="copied-only">[</span>
      {children}
      <span aria-hidden="true" className="copied-only">]</span>
    </>
  )
}
