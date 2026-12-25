import type { ReactNode } from 'react'

/** Decorative heading icons share a frame while each glyph keeps its optical size. */
export function SpecsIcon({ children, large = false }: { children: ReactNode; large?: boolean }) {
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center bg-accent-tint text-accent ${large ? 'size-10 rounded-xl' : 'size-9 rounded-lg'}`}>
      {children}
    </span>
  )
}
