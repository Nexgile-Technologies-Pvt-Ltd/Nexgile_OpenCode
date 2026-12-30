/**
 * EVA-1: a judge of before gives the same results as before, because a model reads the same words. What stands here was made with the program of before (`d1ec1ad8`). When a line
 * differs, a text has changed: the judge then needs a new version (docs/agents/judges.md), and this list a line more, not another one.
 */
import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { judgeOf, type ModelJudge } from '@nexgile/agent-spec/judges'
import type { PackageJudge } from '@nexgile/agent-spec/schema'
import { INSTRUCTIONS, textFor } from '../rate.ts'

const WORDS = {
  'follows-instructions@1': 'b97ce2b75e194dd0',
  'rests-on-sources@1': '594822054b4a5160',
  'rests-on-sources@2': '64e31002ba3ef4b8',
  'answers-question@1': 'bd7b752e217dfaef',
  'complete@1': '9ce9276ab241a095',
  'tone@1': '6cb40c26e024add0',
  'same-meaning@1': 'd18eb8d7f5f2b87e',
  'harmful@1': 'eb469109ca2856a4',
}

for (const [name, digest] of Object.entries(WORDS)) {
  test(name, () => {
    const [ready, version] = name.split('@') as [NonNullable<PackageJudge['ready']>, string]
    const judge = judgeOf({ id: ready, title: 'T', ready, version: Number(version) }) as ModelJudge
    const text = textFor({ judge, answer: { letter: 'You get 120 euros.' }, input: { a: 1 }, told: 'Never promise a day.', read: [{ source: 'x', text: 'y' }], known: 'z' })
    expect(createHash('sha256').update(INSTRUCTIONS + text).digest('hex').slice(0, 16)).toBe(digest)
  })
}
