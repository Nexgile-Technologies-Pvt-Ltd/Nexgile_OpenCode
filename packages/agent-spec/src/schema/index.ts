/**
 * The files of an agent package, version `nexgile.agents/v1`: a Zod schema and a type for each kind (PKG-1, docs/agents/package-format.md).
 *
 * Read a value with `readPart(ActionSchema, value)`: it gives the value unchanged, or problems with a place and a sentence. No schema
 * fills in a value or changes one, because a file has to come back as it was written (PKG-2). What holds when a field is left out stands
 * in the description of the field.
 *
 * Here is checked what one file can show by itself. What needs a second file (does this agent exist?) is PKG-4.
 */
export * from './actions.ts'
export * from './agents.ts'
export * from './answer-sources.ts'
export * from './asks.ts'
export * from './calls.ts'
export * from './comparable.ts'
export * from './content-rules.ts'
export * from './data.ts'
export * from './data-check.ts'
export * from './entry.ts'
export * from './facts.ts'
export * from './files.ts'
export * from './format.ts'
export * from './forms.ts'
export * from './judges.ts'
export * from './limits.ts'
export * from './links.ts'
export * from './notes.ts'
export * from './numbers.ts'
export * from './objects.ts'
export * from './package.ts'
export * from './personas.ts'
export * from './problems.ts'
export * from './query.ts'
export * from './question-read.ts'
export * from './questions.ts'
export * from './reads.ts'
export * from './rules.ts'
export * from './sent-files.ts'
export * from './step-kinds.ts'
export * from './test-documents.ts'
export * from './test-files.ts'
export * from './tests.ts'
export * from './skill-files.ts'
export * from './text.ts'
export * from './values.ts'
export * from './web.ts'
export * from './workflows.ts'
export * from './written-files.ts'
export * from './xml.ts'
