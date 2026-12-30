/** The examples beside the slider in Studio say what the small model says. */
import { expect, test } from 'bun:test'
import { SENSE_EXAMPLES } from '@nexgile/agent-spec/content-rules'
import { judgeSense, senseModel } from '../judge.ts'

test('the examples of the page are what the model says', async () => {
  const model = await senseModel()
  expect(SENSE_EXAMPLES.map(({ text }) => ({ text, ...judgeSense(text, model) }))).toEqual([...SENSE_EXAMPLES])
})
