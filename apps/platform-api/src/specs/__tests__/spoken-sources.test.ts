/** Who answers the words that a source quotes from a meeting (QAL-2): the next voice, soon after, and only when its name is known. */
import { describe, expect, test } from 'bun:test'
import { transcriptMarkdown, type SpokenLine } from '@nexgile/file-readers/transcript-text'
import { chunkMarkdown } from '../../knowledge/chunker.ts'
import { answerIn } from '../spoken-sources.ts'

const say = (start: number, speaker: string | null, text: string): SpokenLine => ({ start, end: start + 3, speaker, text })
const DECIDED = 'The first reminder goes out when a premium is more than twenty-one days late.'
const TALK = [
  say(30, 'Mia', 'Nobody knows which number is right.'),
  say(42, 'Olivia', `Then let us say twenty-one days, that is three weeks. ${DECIDED}`),
  say(59, 'Mia', 'Agreed. And the second one stays as it is?'),
  say(67, 'Olivia', 'Yes, we do not touch it.'),
]
const blocks = (lines: SpokenLine[]) => chunkMarkdown(transcriptMarkdown(lines)).map((c) => ({ heading: c.headingPath.at(-1)!, text: c.text }))
const answer = (lines: SpokenLine[], quote: string) => answerIn(blocks(lines), quote)

describe('the answer to quoted words', () => {
  test('is what the next person says', () => {
    expect(answer(TALK, DECIDED)).toEqual({ speaker: 'Mia', second: 59, words: 'Agreed. And the second one stays as it is?' })
    // marks, spaces and the name before the turn are no part of the words
    expect(answer(TALK, `**Olivia** (00:00:42): Then let us  say *twenty-one* days`)?.speaker).toBe('Mia')
  })
  test('comes after the last of several quoted turns', () => {
    const quote = `**Mia** (00:00:30): Nobody knows which number is right.\n\n**Olivia** (00:00:42): Then let us say twenty-one days, that is three weeks. ${DECIDED}`
    expect(answer(TALK, quote)?.words).toStartWith('Agreed.')
  })
  test('is found in the next block of the transcript too', () => {
    const long = [say(10, 'Olivia', `${DECIDED} ${'We said that before. '.repeat(60)}`), say(20, 'Mia', 'Agreed.')]
    expect(blocks(long).length).toBeGreaterThan(1)
    expect(answer(long, DECIDED)).toEqual({ speaker: 'Mia', second: 20, words: 'Agreed.' })
  })
  test('is none: the last words, words that are not there, no name, a long silence, one voice alone', () => {
    expect(answer(TALK, 'Yes, we do not touch it.')).toBeNull()
    expect(answer(TALK, 'We pay nobody anything.')).toBeNull()
    expect(answer(TALK, ' ')).toBeNull()
    expect(answer([say(10, 'Olivia', DECIDED), say(14, null, 'Agreed.')], DECIDED)).toBeNull()
    expect(answer([say(10, null, DECIDED), say(14, 'Mia', 'Agreed.')], DECIDED)).toBeNull()
    expect(answer([say(10, 'Olivia', DECIDED), say(95, 'Mia', 'Next point.')], DECIDED)).toBeNull()
    expect(answer([say(10, 'Olivia', DECIDED), say(15, 'Olivia', 'Next point.')], DECIDED)).toBeNull()
    expect(answerIn([], DECIDED)).toBeNull()
  })
})
