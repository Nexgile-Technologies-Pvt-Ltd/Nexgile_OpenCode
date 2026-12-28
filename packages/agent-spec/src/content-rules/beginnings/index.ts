/**
 * Ready beginnings for the rules of an organisation (SAF-2, docs/agents/content-rules.md#ready-beginnings): what a bank, an insurance, a practice, a shop
 * or a public office usually starts with, each with 20 examples. Somebody puts one into the draft, changes what is different with them, and a second
 * person approves it like every other version. All people, numbers and addresses in them are made up.
 *
 * `packages/agent-runtime/src/content-checks/alone/__tests__/beginnings.test.ts` looks at each example with the real checks.
 */
import { bank } from './bank.ts'
import type { RuleBeginning } from './beginning.ts'
import { health } from './health.ts'
import { insurance } from './insurance.ts'
import { publicOffice } from './public-office.ts'
import { shop } from './shop.ts'

export type { RuleBeginning }
export const RULE_BEGINNINGS: readonly RuleBeginning[] = [bank, insurance, health, shop, publicOffice]
