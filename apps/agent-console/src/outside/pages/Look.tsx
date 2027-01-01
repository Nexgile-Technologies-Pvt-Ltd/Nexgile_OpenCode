/** The page of somebody outside in the design of the email that they have opened (docs/agents/mail-designs.md): its colours, its logo, and what stands above and below. */
import { createContext, useContext, type CSSProperties } from 'react'
import { visible } from '../../ui/outside.ts'
import type { Door } from '../link.ts'

export type Design = NonNullable<Door['design']>
/** Null: the page looks as it always did. */
export const LookOfPage = createContext<Design | null>(null)
export const useLook = (): Design | null => useContext(LookOfPage)

/** The colour of the buttons, for everything inside. */
export const inColours = (design: Design | null): CSSProperties | undefined => (design === null ? undefined : ({ '--accent-solid': design.colours.button, '--on-accent': design.colours.buttonWords } as CSSProperties))

export function Head({ design: { colours, logo, header } }: { design: Design }) {
  return (
    <header style={{ background: colours.header, color: colours.headerWords }}>
      <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4">
        {/* its words stand beside it, or are the only ones that a screen reader has */}
        {/* with a contrast theme the ground of the bar goes, and a white logo would stand on white: it keeps its own */}
        {logo && <img src={logo.address} alt={logo.alt === header ? '' : logo.alt} width={logo.width} className="h-auto max-h-24 max-w-full object-contain forced-color-adjust-none" style={{ background: colours.header }} />}
        {header !== '' && (
          <p dir="auto" className="min-w-0 font-semibold break-words">
            {visible(header)}
          </p>
        )}
      </div>
    </header>
  )
}

export function Foot({ design: { footer } }: { design: Design }) {
  if (footer === '') return null
  return (
    <p dir="auto" className="mb-4 border-t border-subtle pt-4 text-label break-words whitespace-pre-line text-secondary [unicode-bidi:plaintext]">
      {visible(footer)}
    </p>
  )
}
