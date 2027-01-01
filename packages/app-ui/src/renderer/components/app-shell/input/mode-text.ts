/**
 * Display text of a mode (MSH-01). Built-in modes keep the Coding Agent's names in every
 * language (they are also the `/slug` commands); their descriptions are translated
 * (`modes.<slug>.description`). Custom modes show their own text.
 */

import { useTranslation } from 'react-i18next'
import { getModeBySlug, isBuiltinModeSlug, resolveSessionMode, type ModeConfig } from '@nexgile/shared/modes'

export function useModeText() {
  const { t } = useTranslation()
  return {
    name: (mode: ModeConfig): string => mode.name,
    description: (mode: ModeConfig): string => {
      if (!mode.description) return ''
      if (!isBuiltinModeSlug(mode.slug) || mode.source) return mode.description
      // A built-in description changed in Settings → Modes (MSH-05) is shown as written
      if (mode.description !== getModeBySlug(mode.slug)?.description) return mode.description
      return t(`modes.${mode.slug}.description`, { defaultValue: mode.description })
    },
  }
}

/** Names of the custom modes seen so far (MSH-05), for labels that only have a slug. */
const customModeNames = new Map<string, string>()

export function rememberCustomModeNames(modes: readonly ModeConfig[]): void {
  for (const mode of modes) if (mode.source) customModeNames.set(mode.slug, mode.name)
}

/** The display name of a session's mode slug ('Code' when unset). */
export function modeNameForSlug(slug: string | undefined): string {
  return (slug ? customModeNames.get(slug) : undefined) ?? resolveSessionMode(slug).name
}

/**
 * Whether the other end said that it does not know a mode which this app was built with (WIS-5): a workspace that started before
 * the last update. A mode of one's own that somebody deleted meanwhile is unknown for another reason.
 */
export function isModeOfNewerApp(slug: string, error: unknown): boolean {
  return isBuiltinModeSlug(slug) && (error instanceof Error ? error.message : String(error)).includes('Unknown mode:')
}
