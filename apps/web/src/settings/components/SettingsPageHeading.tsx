/**
 * The heading of a settings page: the page's `h1`, focused when the page shows (WEB-01 accessibility), with an
 * optional line under it.
 */
import type { ReactNode } from 'react'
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

/**
 * A settings page's column: wider than the auth pages, left-aligned beside the navigation. `wide` is for a page whose
 * table has many columns (Secrets).
 */
export function SettingsColumn({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <div className={`flex w-full ${wide ? 'max-w-5xl' : 'max-w-3xl'} flex-col gap-6 px-4 py-6 font-sans text-foreground md:px-8 md:py-8`}>{children}</div>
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
