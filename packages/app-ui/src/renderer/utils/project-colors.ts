/**
 * Shared palette + treatment types for project accent colors.
 *
 * Projects optionally carry a `color` (hex string). Sessions bound to a project
 * are highlighted in the SessionList using this color. The user picks how the
 * highlight is drawn via Settings → Appearance ("Stripe only" / "Stripe + tint").
 */

export { PROJECT_COLOR_PALETTE } from '@nexgile/shared/projects/colors'

export type ProjectColorTreatment = 'stripe' | 'stripe-tint'

export const DEFAULT_PROJECT_COLOR_TREATMENT: ProjectColorTreatment = 'stripe'
