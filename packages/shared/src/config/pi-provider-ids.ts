/**
 * Craft ↔ Pi SDK provider ids.
 *
 * Craft keeps the provider ids it persists on LLM connections
 * (`LlmConnection.piAuthProvider`, the API-key presets) and translates them
 * where they cross into the Pi SDK, so an upstream rename never needs a config
 * migration and a downgrade keeps working. Craft's preset keys are already a
 * Craft namespace (`openai-eu`, `minimax-global`, …).
 *
 * - `azure-openai-responses` → `azure` (Pi 1.0.3). Only the provider id moved;
 *   the API name `azure-openai-responses` and the `AZURE_OPENAI_*` env vars are
 *   unchanged.
 *
 * - `openai-eu`, `openai-us` → `openai` (PRV-05). The regional OpenAI presets are
 *   the `openai` provider at the region's base URL, which the Pi subprocess puts
 *   on the provider (`providerBaseUrlOverride`). One way only: a Pi `openai`
 *   model stays `openai` in Craft.
 *
 * Pure (no Pi imports) so the Pi subprocess and renderer-safe code can use it.
 */
const NEXGILE_TO_PI_PROVIDER_ID: Readonly<Record<string, string>> = {
  'azure-openai-responses': 'azure',
};

const PI_TO_CRAFT_PROVIDER_ID: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(NEXGILE_TO_PI_PROVIDER_ID).map(([craftId, piId]) => [piId, craftId]),
);

/** Craft presets that are another Pi provider at a regional endpoint (not reversed). */
const REGIONAL_PRESET_PI_PROVIDER_ID: Readonly<Record<string, string>> = {
  'openai-eu': 'openai',
  'openai-us': 'openai',
  // The API key screen's "Minimax Global" preset is the Pi SDK's `minimax` (api.minimax.io)
  'minimax-global': 'minimax',
};

/** The Pi SDK provider id for a provider id Craft stores. */
export function toPiProviderId(craftProviderId: string): string {
  return NEXGILE_TO_PI_PROVIDER_ID[craftProviderId] ?? REGIONAL_PRESET_PI_PROVIDER_ID[craftProviderId] ?? craftProviderId;
}

/** The provider id Craft stores for a Pi SDK provider id. */
export function fromPiProviderId(piProviderId: string): string {
  return PI_TO_CRAFT_PROVIDER_ID[piProviderId] ?? piProviderId;
}
