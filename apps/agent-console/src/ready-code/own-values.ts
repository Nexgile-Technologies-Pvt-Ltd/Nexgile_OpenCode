/** The values that somebody types for the example (TLK-3), in place of the made-up ones: what they have written so far, and what the example gets of it. */
import { useMemo, useState } from 'react'
import { type Chosen, type CodeFacts, type CodeWish, jsonOf, treeOf, withoutFiles } from '@nexgile/agent-spec/program-code'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { type Draft, draftOf, inputOf } from '../starts/input.ts'

/** What stands in the example now, as somebody would have typed it. */
export const sampleOf = (schema: ObjectData): Draft => draftOf(schema, jsonOf(treeOf(schema).tree, () => '')) ?? {}

export interface Typed {
  input?: Draft
  answer?: Draft
  text?: string
  reply?: string
  hook?: string
  connections?: Readonly<Record<string, string>>
}
export interface Own {
  typed: Typed
  change(more: Typed): void
  wish: Partial<CodeWish>
  /** The numbers that could be read in two ways: in the example stands the made-up value until they are clear. */
  unclear: { input: readonly string[]; answer: readonly string[] }
}
const NONE: ObjectData = { type: 'object', properties: {} }

export function useOwnValues(facts: CodeFacts, { way }: Pick<Chosen, 'way'>): Own {
  const [typed, setTyped] = useState<Typed>({})
  const { input, question } = facts
  return useMemo(() => {
    const given = typed.input === undefined ? null : inputOf(withoutFiles(input ?? NONE), typed.input)
    const answer = typed.answer === undefined ? null : inputOf(withoutFiles(question?.form ?? NONE), typed.answer)
    return {
      typed, change: (more) => setTyped((all) => ({ ...all, ...more })), unclear: { input: given?.unclear ?? [], answer: answer?.unclear ?? [] },
      wish: {
        ...(given && { values: given.input }), ...(answer && { answer: answer.input }), ...(typed.text !== undefined && { text: typed.text }), ...(typed.reply !== undefined && { reply: typed.reply }),
        ...(typed.connections && { connections: typed.connections }),
        ...(way === 'told' && typed.hook !== undefined && { hook: typed.hook }),
      },
    }
  }, [typed, input, question, way])
}

const orNull = (schema: ObjectData): ObjectData | null => (Object.keys(schema.properties).length > 0 ? schema : null)
/** The fields that somebody can fill in for this way. Null: there are none. */
export const formsOf = ({ input, question }: Pick<CodeFacts, 'input' | 'question'>, way: Chosen['way']): Record<'input' | 'answer', ObjectData | null> =>
  ({ input: orNull(withoutFiles(input ?? NONE)), answer: way === 'answer' && question ? orNull(withoutFiles(question.form)) : null })
export function hasOwnValues(facts: CodeFacts, way: Chosen['way']): boolean {
  const { input, answer } = formsOf(facts, way)
  return facts.kind === 'agent' || Object.keys(facts.connections ?? {}).length > 0 || way === 'told' || input !== null || answer !== null
}
