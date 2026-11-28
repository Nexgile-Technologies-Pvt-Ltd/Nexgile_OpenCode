/**
 * The theme artifacts are drawn in (ART-35): Settings → Artifacts → Default theme for artifacts,
 * which follows the app unless the person chose light or dark. The viewer's own light/dark
 * button still flips one artifact for the moment.
 */

import { useAtomValue } from 'jotai'
import { artifactDefaultThemeAtom, artifactPaperTheme } from '@/atoms/artifact-panel'
import { useTheme } from '@/hooks/useTheme'

export function useArtifactPaperTheme(): 'light' | 'dark' {
  const { isDark } = useTheme()
  const choice = useAtomValue(artifactDefaultThemeAtom)
  return artifactPaperTheme(choice, isDark)
}
