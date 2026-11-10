/**
 * Display text of a mode (MSH-01). Built-in modes keep the Coding Agent's names in every
 * language (they are also the `/slug` commands); their descriptions are translated
 * (`modes.<slug>.description`). Custom modes show their own text.
 */

import { useTranslation } from 'react-i18next'
import { isBuiltinModeSlug, resolveSessionMode, type ModeConfig } from '@nexgile/shared/modes'

export function useModeText() {
  const { t } = useTranslation()
  return {
    name: (mode: ModeConfig): string => mode.name,
    description: (mode: ModeConfig): string => {
      if (!mode.description) return ''
      if (!isBuiltinModeSlug(mode.slug) || mode.source) return mode.description
      return t(`modes.${mode.slug}.description`, { defaultValue: mode.description })
    },
  }
}

/** The display name of a session's mode slug ('Code' when unset). */
export function modeNameForSlug(slug: string | undefined): string {
  return resolveSessionMode(slug).name
}
