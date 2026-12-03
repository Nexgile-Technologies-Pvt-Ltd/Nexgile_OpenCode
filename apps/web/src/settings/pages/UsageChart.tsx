/**
 * The daily view's bar chart (WEB-18 step 2): `packages/ui`'s `ArtifactChart`, which takes plain labels and values,
 * with hover and arrow-key values, View data and its own export. It draws with the artifact tokens (`--art-*`, ART-12),
 * which the web shell does not load on its own: the scoped token stylesheet is added once (the same `<style>` the
 * shared app adds) and the chart sits in an element with `data-art-theme` following the app's light or dark.
 */
import { useEffect } from 'react'
import { ArtifactChart, useDocumentScheme, type ChartSpec } from '@nexgile/ui/charts'
import { artifactScopedThemeCss } from '@nexgile/shared/artifacts/design-tokens'

/** The id `packages/ui`'s `ensureArtifactTheme` gives the same stylesheet, so it is never added twice. */
const ARTIFACT_THEME_STYLE_ID = 'nexgile-artifact-theme'

function ensureArtifactTheme(): void {
  if (typeof document === 'undefined' || document.getElementById(ARTIFACT_THEME_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = ARTIFACT_THEME_STYLE_ID
  style.textContent = artifactScopedThemeCss()
  document.head.appendChild(style)
}

export default function UsageChart({ spec }: { spec: ChartSpec }) {
  const scheme = useDocumentScheme()
  useEffect(() => ensureArtifactTheme(), [])
  return (
    <div data-art-theme={scheme} data-usage-chart="" className="rounded-md border border-border p-3">
      <ArtifactChart spec={spec} scheme={scheme} height={220} />
    </div>
  )
}
