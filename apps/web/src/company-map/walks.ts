/**
 * The walks through the whole of the company map (PRV-6), each with the tests that make it again and again. `docs/cloud/walks.md` says what each one does and how to run it, and
 * `scripts/__tests__/company-map-walks.test.ts` holds this list to that page and to the files: a walk stands here only while its tests are there and none of them is left out.
 */
export const WALKS = [
  { id: 'answer', tests: ['apps/web/e2e/company-map-walk-first-answer.e2e.ts'] },
  { id: 'places', tests: ['apps/web/e2e/company-map-walk-places.e2e.ts', 'scripts/company-map/__tests__/places.integration.ts'] },
  { id: 'meaning', tests: ['apps/web/e2e/company-map-walk-change.e2e.ts'] },
  { id: 'breaks', tests: ['apps/web/e2e/company-map-walk-breaks.e2e.ts'] },
  { id: 'rights', tests: ['apps/web/e2e/company-map-walk-rights.e2e.ts'] },
  { id: 'house', tests: ['apps/agent-runtime/src/__tests__/conversations-across.integration.ts', 'infra/dev/company/__tests__/both-worlds.integration.ts'] },
] as const
