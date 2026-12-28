/** What a ready beginning is made of (SAF-2). A ready set of rules for a law (SAF-8) has the same two parts. */
import type { RuleExample } from '../examples.ts'
import type { OrganizationRules } from '../rules.ts'

export interface RuleBeginning {
  /** A word that never changes: it stands in the database beside the examples that came with it. */
  id: string
  /** No subjects and no servers: a Runtime without a model or without this server could not hold them. */
  rules: OrganizationRules
  /** Each has its place in the list as its number, so a new one goes to the end. */
  examples: readonly RuleExample[]
}

type Wanted = Partial<Omit<RuleExample, 'text' | 'place'>>
const at = (place: RuleExample['place']) => (text: string, wanted: Wanted = {}): RuleExample => ({ place, text, then: 'pass', waits: false, hidden: [], note: '', ...wanted })

/** What a customer or a colleague writes. */
export const input = at('input')
/** What a system of somebody else says, or a file. */
export const fromOutside = at('from_outside')
/** What a model reads besides. */
export const toModel = at('to_model')
/** What an agent sends out. */
export const toSystem = at('to_system')

export const hides = (...hidden: string[]): Wanted => ({ hidden })
/** Nothing of it is touched, though a program could think so. */
export const stays = (note: string): Wanted => ({ note })
