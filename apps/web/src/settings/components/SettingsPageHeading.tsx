/**
 * The heading of a settings page: the page's `h1`, focused when the page shows (WEB-01 accessibility), with an
 * optional line under it.
 */
import { Children, createContext, useContext, type ReactNode } from 'react'
import { usePageHeadingFocus } from '../../shell/page-heading'

export function SettingsPageHeading({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const heading = usePageHeadingFocus()
  return (
    <div className="flex flex-col gap-1">
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{title}</h1>
      {children && <p className="text-label-sm text-foreground/70">{children}</p>}
    </div>
  )
}

/** What the frame of the settings says about a page, below the page's heading: which of its settings are kept in code (CLI-10). */
export const UnderHeading = createContext<ReactNode>(null)
/** It, for a page whose heading is deeper in. */
export const SaidUnderHeading = () => useContext(UnderHeading)

/** Fill the space beside the settings navigation, with consistent gutters on every page. The first of several children holds the page's heading. */
export function SettingsColumn({ children, className = '' }: { children: ReactNode; className?: string }) {
  const [heading, ...rest] = Children.toArray(children)
  return <div className={`flex w-full max-w-full flex-col gap-6 p-4 max-[16rem]:px-2 font-sans text-foreground ${className}`}>{heading}{rest.length > 0 && <SaidUnderHeading />}{rest}</div>
}

/** A titled part of a page. */
export function SettingsSection({ title, children, danger = false, id }: { title: ReactNode; children: ReactNode; danger?: boolean; id: string }) {
  return (
    <section aria-labelledby={id} className={`flex flex-col gap-3 ${danger ? 'rounded-md border border-destructive/40 p-4' : ''}`}>
      <h2 id={id} className={`text-label-lg font-semibold ${danger ? 'text-destructive' : ''}`}>{title}</h2>
      {children}
    </section>
  )
}
