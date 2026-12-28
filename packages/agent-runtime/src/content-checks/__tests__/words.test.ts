/** The interfaces that all parts of the Runtime share import nothing, so the words of content rules stand in two places: there, and in the format that Studio writes too (SAF-1). */
import { expect, test } from 'bun:test'
import * as format from '@nexgile/agent-spec/content-rules'
import * as contracts from '../../contracts/index.ts'

test('the words of the shared interfaces are those of the format of content rules, in the same order: the order says what is stricter', () => {
  const lists = ['CONTENT_PLACES', 'CONTENT_SHAPES', 'CONTENT_RULES', 'CONTENT_HARMS', 'HARM_LEVELS', 'HARM_RULES', 'ORDER_MARKS'] as const
  for (const name of lists) expect({ [name]: contracts[name] as readonly string[] }).toEqual({ [name]: format[name] })
})
