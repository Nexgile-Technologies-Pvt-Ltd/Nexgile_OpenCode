/** RPL-2 and the epic TST: a template a spec starts from can be turned off for an organisation. */
import type { SpecStarterTemplate } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { AppDeps } from '../http/deps.ts'
import { AI_FEATURES_FLAG, aiFeaturesOn } from '../testing/ai-sets/flag.ts'
import { DATA_MIGRATION_FLAG } from './rehearsals.ts'

export const STARTER_FLAGS = { data_migration: DATA_MIGRATION_FLAG, ai_feature: AI_FEATURES_FLAG } as const satisfies Record<SpecStarterTemplate, string>

/** 403 `feature_disabled` while `template` is turned off; nothing for the usual one. */
export function requireTemplateOn(flags: AppDeps['flags'], orgId: string, userId: string, template: SpecStarterTemplate | undefined): void {
  if (template === 'data_migration' && !flags.isEnabled(DATA_MIGRATION_FLAG, { orgId, userId })) {
    throw new ApiError('feature_disabled', 'The Data migration template is turned off for now in this organisation.', { details: { flag: DATA_MIGRATION_FLAG } })
  }
  if (template === 'ai_feature' && !aiFeaturesOn(flags, orgId, userId)) {
    throw new ApiError('feature_disabled', 'The template of a feature that uses AI is turned off for now in this organisation.', { details: { flag: AI_FEATURES_FLAG } })
  }
}
