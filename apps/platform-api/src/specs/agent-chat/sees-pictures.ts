/**
 * DPH-8: whether a model can look at a picture. Of a model on a server of the organisation's own, what its settings say (left out: no,
 * as the workspaces take it); of any other, what the catalogue of the models says; undefined for one that no catalogue has.
 */
import type { AiModelDetails } from '@nexgile/platform-client'
import { piModelAcceptsImages } from '@nexgile/shared/config/models-pi'
import { orgConnectionTakesModelDetails } from '@nexgile/shared/config/org-ai-connections'

export interface ModelAddress {
  presetId: string
  baseUrl: string | null
  details: Record<string, AiModelDetails> | null
}

export function seesPictures(at: ModelAddress, model: string): boolean | undefined {
  if (orgConnectionTakesModelDetails(at)) return at.details?.[model]?.readsImages === true
  return piModelAcceptsImages(model, at.presetId)
}
