/**
 * The HTML `popover` attribute (top-layer popovers). React 18's types do not
 * declare it yet (React 19's do), but React 18 passes the attribute through to
 * the DOM as written, and the Windows title bar's caption buttons use
 * `popover="manual"` so they stay above every other layer (TitleBar.tsx).
 */
import 'react'

declare module 'react' {
  interface HTMLAttributes<T> {
    popover?: '' | 'auto' | 'manual' | 'hint' | undefined
  }
}
