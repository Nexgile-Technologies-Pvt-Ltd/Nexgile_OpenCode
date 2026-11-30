/**
 * The artifact look in the app's own document (ART-12, #245).
 *
 * The app's `:root` belongs to its own theme, so the artifact tokens go in scoped: only an element with
 * `data-art-theme="light"` or `"dark"` gets them (`artifactScopedThemeCss`, one `<style>` added once).
 * Frames and exports link `kit:artifact-theme.css` instead, the page-contract shape of the same tokens.
 */
import {
  ARTIFACT_FONT_FILES,
  artifactScopedThemeCss,
  type ArtifactTheme,
} from '@nexgile/shared/artifacts/design-tokens'
import { artifactDocumentKitUrl } from '@nexgile/shared/artifacts/frame-policy'
import { useEffect } from 'react'

export const ARTIFACT_THEME_STYLE_ID = 'nexgile-artifact-theme'
export const ARTIFACT_FONT_LINK_ATTRIBUTE = 'data-artifact-font'

/** Adds the scoped token stylesheet to the document once. */
export function ensureArtifactTheme(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): void {
  if (!doc || doc.getElementById(ARTIFACT_THEME_STYLE_ID)) return
  const style = doc.createElement('style')
  style.id = ARTIFACT_THEME_STYLE_ID
  style.textContent = artifactScopedThemeCss()
  doc.head.appendChild(style)
}

/**
 * Links the three kit faces the tokens name (Fraunces, IBM Plex Sans, IBM Plex Mono) once: from the
 * `kit:` protocol in the desktop app, from the frames origin's kit in the web (WEB-13); where neither
 * answers, the tokens' system fallbacks are used.
 */
export function ensureArtifactFonts(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  href: (file: string) => string = artifactDocumentKitUrl,
): void {
  if (!doc) return
  for (const file of ARTIFACT_FONT_FILES) {
    if (doc.head.querySelector(`link[${ARTIFACT_FONT_LINK_ATTRIBUTE}="${file}"]`)) continue
    const link = doc.createElement('link')
    link.rel = 'stylesheet'
    link.href = href(file)
    link.setAttribute(ARTIFACT_FONT_LINK_ATTRIBUTE, file)
    doc.head.appendChild(link)
  }
}

/** Makes sure the scoped tokens are in the document while a component that uses them is mounted. */
export function useArtifactTheme(): void {
  useEffect(() => ensureArtifactTheme(), [])
}

/** The theme an artifact shows in: the view's own choice when it made one, else the app's. */
export function resolveArtifactTheme(appIsDark: boolean, override?: ArtifactTheme | null): ArtifactTheme {
  return override ?? (appIsDark ? 'dark' : 'light')
}

/** The other theme, for a light/dark toggle. */
export function otherArtifactTheme(theme: ArtifactTheme): ArtifactTheme {
  return theme === 'dark' ? 'light' : 'dark'
}
