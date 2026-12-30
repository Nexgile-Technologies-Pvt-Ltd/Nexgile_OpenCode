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
 * None at present: Pi 1.12 lists Opus 5.6 and Sonnet 5.6 for Amazon Bedrock and GitHub Copilot itself, with the names,
 * prices and limits that the entries here gave them.
 */
export const PI_CATALOG_ADDITIONS: readonly PiCatalogAddition[] = [];

/** `models` (the Pi catalog of `provider`, a Pi SDK id) with the additions it lacks, each after its sibling. */
export function withCatalogAdditions<T extends { id: string; name: string }>(provider: string, models: readonly T[], entries = PI_CATALOG_ADDITIONS): T[] {
  const additions = entries.filter(a => a.provider === provider && !models.some(m => m.id === a.id));
  if (additions.length === 0) return [...models];
  return models.flatMap(model => [
    model,
    ...additions.filter(a => a.sibling === model.id).map(a => ({ ...model, id: a.id, name: a.name })),
  ]);
}

/** The addition for a model id of a provider (Pi SDK ids), or undefined. */
export function findCatalogAddition(provider: string, id: string, entries = PI_CATALOG_ADDITIONS): PiCatalogAddition | undefined {
  return entries.find(a => a.provider === provider && a.id === id);
}
