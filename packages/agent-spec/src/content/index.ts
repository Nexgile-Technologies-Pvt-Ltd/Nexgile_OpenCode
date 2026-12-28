/**
 * The words of the content checks (docs/agents/content-checks.md): what a Runtime finds in texts, on which way they are, and what it does then. They
 * stand here because Studio writes them too, for a unit of the organisation (ORG-3). The checks themselves are in `packages/agent-runtime/src/content-checks`.
 * The Runtime's own list is in `packages/agent-runtime/src/contracts/content.ts`, which imports nothing; a test there says when the two are not the same.
 */

/**
 * Where a value is on its way.
 *
 * - `input`: what starts a case, and what a person types into an answer
 * - `from_outside`: a document, and what a business system or a tool gave back
 * - `to_model`: everything that is about to go to a model, whatever it was made of
 * - `to_system`: what leaves the Runtime: the input of an action, an answer, an email
 */
export const CONTENT_PLACES = ['input', 'from_outside', 'to_model', 'to_system'] as const
export type ContentPlace = (typeof CONTENT_PLACES)[number]

/** What the Runtime finds by itself, in the order in which it is listed to people: by its shape, its check digits, the words beside it, or by what it means. */
export const CONTENT_SHAPES = [
  'card', 'iban', 'us_ssn', 'email', 'phone', 'secret',
  'name', 'address', 'birth_date', 'user_name',
  'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code',
  'ip_address', 'mac_address', 'location',
] as const
export type ContentShape = (typeof CONTENT_SHAPES)[number]

/**
 * What is done with a kind in a place, from what lets the most through to what lets the least.
 *
 * - `let_through`: nothing, and it is not counted
 * - `note`: it goes on, and the record says how many there were and where
 * - `hide`: a sign such as `[card 1 kfzqt]` takes its place
 * - `ask`: a person decides; until then the value is hidden
 * - `refuse`: the text does not go on, whatever a person says
 */
export const CONTENT_RULES = ['let_through', 'note', 'hide', 'ask', 'refuse'] as const
export type ContentRule = (typeof CONTENT_RULES)[number]

/** What somebody can write on top of the rules of a Runtime. To let something through adds nothing. */
export const STRICTER_RULES = ['note', 'hide', 'ask', 'refuse'] as const satisfies readonly ContentRule[]

/** Whether `a` lets less through than `b`. A word that nobody knows lets nothing through. */
export function isStricter(a: string, b: string): boolean {
  const order = (rule: string): number => {
    const at = (CONTENT_RULES as readonly string[]).indexOf(rule)
    return at === -1 ? CONTENT_RULES.length : at
  }
  return order(a) > order(b)
}

const isIn = (list: readonly string[], word: string): boolean => list.includes(word)
/** What is wrong with a rule for a kind of data in a place: the field that nobody knows. Null: nothing. */
export const contentProblem = ({ kind, place, rule }: { kind: string; place: string; rule: string }): 'kind' | 'place' | 'rule' | null =>
  !isIn(CONTENT_SHAPES, kind) ? 'kind' : !isIn(CONTENT_PLACES, place) ? 'place' : !isIn(STRICTER_RULES, rule) ? 'rule' : null
