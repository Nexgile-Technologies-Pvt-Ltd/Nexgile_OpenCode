/** Why a plugin is not used although it is here (CTL-14, docs/cloud/plugin-rules.md), for the person who looks at it. */
import type { PluginHeldBack } from '@nexgile/shared/plugins/types'

/** The names of the sets of rules come as the end of a sentence, such as ` (set of rules: Strict)`. */
export const heldBackText = ({ why, by }: PluginHeldBack, t: (key: string, options?: Record<string, unknown>) => string): string => {
  switch (why) {
    case 'none': return t('settings.plugins.heldBack.none', { organization: by })
    case 'not_listed': return t('settings.plugins.heldBack.notListed', { organization: by })
    case 'taken': return t('settings.plugins.heldBack.taken', { organization: by })
    case 'forbidden': return t('settings.plugins.heldBack.forbidden', { organization: by })
    case 'forbidden_marketplace': return t('settings.plugins.heldBack.forbiddenMarketplace', { organization: by })
    case 'changed': return t('settings.plugins.heldBack.changed', { organization: by })
    case 'missing': return t('settings.plugins.heldBack.missing', { organization: by })
    case 'set': return t('settings.plugins.heldBack.set', { sets: by })
    case 'unknown': return t('settings.plugins.heldBack.unknown')
  }
}
