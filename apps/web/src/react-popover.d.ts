/**
 * The HTML `popover` attribute, which the shared app's Windows caption buttons use
 * (packages/app-ui/src/renderer/components/app-shell/TitleBar.tsx) and the installed React 18
 * types do not list yet. The desktop typecheck reports the same line; declaring it here keeps
 * `bun run typecheck:platform` green without changing the shared app (WEB-01).
 */
import 'react'

declare module 'react' {
  interface HTMLAttributes<T> {
    popover?: '' | 'auto' | 'manual' | 'hint' | undefined
  }
}
