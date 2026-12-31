/** What a page asks for the connection to a Neo4j of the customer, made from the schema that checks the settings (docs/agents/knowledge-facts.md, "In a Neo4j of your own"). */
import { describe, type FormField, formFields } from '../form-fields.ts'
import { FactGraphSchema } from './settings.ts'

/** The base stands in the address of the page, and where the facts lie and what agents may see is asked in a way of its own. */
const NOT_ASKED = ['base', 'store', 'keeps', 'reads']

let made: FormField[] | null = null
/** The schema is the same as long as the program runs. */
export const graphFields = (): FormField[] => (made ??= formFields(describe(FactGraphSchema), NOT_ASKED))
