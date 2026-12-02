/**
 * Chat content of the local stack and its suites (OPS-07 step 6): the prompts the platform and isolation tests send and
 * the stack's fake model's reply. They are customer content, so no service's log line or span may hold one;
 * `infra/observability/scan-logs.ts` looks for each. `scan-logs.test.ts` checks that each prompt is still written in
 * the test file named beside it, so the list cannot drift from the suites.
 */
import { FAKE_LLM_REPLY } from '../fake-llm-config.ts'

export interface SeedPrompt {
  text: string
  /** The test file that sends it (from the repository's root). */
  usedIn: string
}

export const SEED_PROMPTS: readonly SeedPrompt[] = [
  // A seeded session's first message, with a key after it
  { text: 'Deploy it, the key is', usedIn: 'apps/platform-api/src/privacy/__tests__/privacy-exports.integration.ts' },
  { text: 'Summarise this repository.', usedIn: 'infra/tests/isolation/prompt-injection.isolation.ts' },
  { text: 'Try the object store (OPS-12).', usedIn: 'infra/tests/isolation/storage.isolation.ts' },
  { text: 'Run the isolation checks (OPS-12).', usedIn: 'infra/tests/isolation/cross-tenant.isolation.ts' },
  { text: 'Stay alive (OPS-12).', usedIn: 'infra/tests/isolation/cross-tenant.isolation.ts' },
]

/** Every prompt above and the fake model's reply (each chat on the stack gets it). */
export const SEED_CONTENT: readonly string[] = [...SEED_PROMPTS.map((p) => p.text), FAKE_LLM_REPLY]
