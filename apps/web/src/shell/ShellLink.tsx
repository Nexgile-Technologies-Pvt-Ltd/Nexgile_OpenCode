/** A link that moves within the shell without a reload, for the pages of every area (SPC-16, STU-1). */
import type { AnchorHTMLAttributes, ReactNode } from 'react'
import { navigateShell } from './router'

/**
 * A same-origin link of the shell: a plain click moves without a reload; Ctrl, Cmd, Shift or a middle click open a tab. `state`: what the new
 * entry of the history keeps after a plain click. With `target="_blank"` every click is the browser's: the page here stays as it is.
 */
export function ShellLink({ href, onClick, state, children, className = '', ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; state?: Record<string, unknown>; children: ReactNode }) {
  return (
    <a
      href={href}
      className={`rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0 || rest.target === '_blank') return
        event.preventDefault()
        navigateShell(href, { byLink: true, ...(state ? { state } : {}) })
      }}
      {...rest}
    >
      {children}
    </a>
  )
}
