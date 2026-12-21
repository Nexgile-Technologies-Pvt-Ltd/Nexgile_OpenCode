/**
 * Models a provider serves that the pinned Pi SDK's catalog does not list yet.
 *
 * A new model often reaches a provider before the next Pi release lists it there. Without an entry
 * the model cannot be picked, and one the provider's own live list offers (GitHub Copilot's
 * `GET /models`) resolves to nothing in the Pi subprocess. Each entry copies a sibling the catalog
 * does list: same API, limits and prices, another id and name. Add an entry only when the provider's
 * own documentation names the model and gives it the sibling's prices and limits, and delete it once
 * the catalog has the model (`__tests__/pi-catalog-additions.test.ts` fails then).
 *
 * Pure (no Pi imports), so the Pi subprocess can use it too.
 */

export interface PiCatalogAddition {
  /** Pi SDK provider id. */
  provider: string;
  id: string;
  name: string;
  /** The model of the same provider it copies. */
  sibling: string;
}

/**
 * Checked 2026-12-21 against Anthropic's "Claude on Amazon Bedrock" page (Opus 5.6 and Sonnet 5.6:
 * `us.` and `global.` inference profiles, the prices of the 5.5 models) and GitHub's supported
 * models page (Copilot: both generally available).
 */
export const PI_CATALOG_ADDITIONS: readonly PiCatalogAddition[] = [
  { provider: 'amazon-bedrock', id: 'us.anthropic.claude-opus-5-6', name: 'Claude Opus 5.6 (US)', sibling: 'us.anthropic.claude-opus-5-5' },
  { provider: 'amazon-bedrock', id: 'global.anthropic.claude-opus-5-6', name: 'Claude Opus 5.6 (Global)', sibling: 'global.anthropic.claude-opus-5-5' },
  { provider: 'amazon-bedrock', id: 'us.anthropic.claude-sonnet-5-6', name: 'Claude Sonnet 5.6 (US)', sibling: 'us.anthropic.claude-sonnet-5-5' },
  { provider: 'amazon-bedrock', id: 'global.anthropic.claude-sonnet-5-6', name: 'Claude Sonnet 5.6 (Global)', sibling: 'global.anthropic.claude-sonnet-5-5' },
  { provider: 'github-copilot', id: 'claude-opus-5.6', name: 'Claude Opus 5.6', sibling: 'claude-opus-5.5' },
  { provider: 'github-copilot', id: 'claude-sonnet-5.6', name: 'Claude Sonnet 5.6', sibling: 'claude-sonnet-5.5' },
];

/** `models` (the Pi catalog of `provider`, a Pi SDK id) with the additions it lacks, each after its sibling. */
export function withCatalogAdditions<T extends { id: string; name: string }>(provider: string, models: readonly T[]): T[] {
  const additions = PI_CATALOG_ADDITIONS.filter(a => a.provider === provider && !models.some(m => m.id === a.id));
  if (additions.length === 0) return [...models];
  return models.flatMap(model => [
    model,
    ...additions.filter(a => a.sibling === model.id).map(a => ({ ...model, id: a.id, name: a.name })),
  ]);
}

/** The addition for a model id of a provider (Pi SDK ids), or undefined. */
export function findCatalogAddition(provider: string, id: string): PiCatalogAddition | undefined {
  return PI_CATALOG_ADDITIONS.find(a => a.provider === provider && a.id === id);
}
