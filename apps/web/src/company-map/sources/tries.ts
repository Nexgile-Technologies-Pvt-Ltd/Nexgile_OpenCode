/**
 * How many ways around the walls of the map somebody tried, by what they wanted (PRV-3). They are counted in `docs/security/company-map-tries.md`, where each of them stands with its test:
 * `scripts/__tests__/company-map-tries.test.ts` holds these numbers to that page, and every rule of the page to one of these kinds. What got through was repaired, and its test says so each time.
 */
export const TRIES = [
  { key: 'companyMap.sources.tried.others', rules: ['S1', 'S2', 'S8', 'S9', 'K1', 'K4', 'K5', 'D3', 'D4'], tried: 72 },
  { key: 'companyMap.sources.tried.rows', rules: ['S3', 'S4', 'S5', 'P3'], tried: 32 },
  { key: 'companyMap.sources.tried.counts', rules: ['S6', 'S7', 'S10'], tried: 13 },
  { key: 'companyMap.sources.tried.orders', rules: ['O1', 'O2', 'O3', 'O4'], tried: 58 },
  { key: 'companyMap.sources.tried.keys', rules: ['K2', 'K3', 'C6'], tried: 17 },
  { key: 'companyMap.sources.tried.sql', rules: ['C5', 'P1', 'P2', 'P5'], tried: 128 },
  { key: 'companyMap.sources.tried.approvals', rules: ['C1', 'C2', 'C3', 'C4', 'C7', 'D1', 'D2', 'Z1', 'Z2'], tried: 30 },
  { key: 'companyMap.sources.tried.endless', rules: ['P4'], tried: 43 },
] as const
