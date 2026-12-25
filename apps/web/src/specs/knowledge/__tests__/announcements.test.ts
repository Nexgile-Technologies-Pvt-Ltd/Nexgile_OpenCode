/** What the knowledge pages say aloud: news of the list never takes the place of what the person was just told. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SAID_TOGETHER_MS, withNews } from '../announcements'

const SAVED = 'The description of screen.png was saved.'
const READ = 'The scanned pages of screen.png were read.'

describe('withNews', () => {
  test('news that comes with the answer to what the person did is said after it', () => {
    expect(withNews({ text: SAVED, at: 5_000 }, READ, 5_000)).toEqual({ text: `${SAVED} ${READ}`, at: 5_000 })
    expect(withNews({ text: SAVED, at: 5_000 }, READ, 5_000 + SAID_TOGETHER_MS - 1).text).toBe(`${SAVED} ${READ}`)
  })

  test('later news is said alone, and so is the first of a page', () => {
    expect(withNews({ text: SAVED, at: 5_000 }, READ, 5_000 + SAID_TOGETHER_MS)).toEqual({ text: READ, at: 5_000 + SAID_TOGETHER_MS })
    expect(withNews({ text: '', at: 0 }, READ, 0)).toEqual({ text: READ, at: 0 })
  })

  test('the same words are not said twice in one message', () => {
    expect(withNews({ text: READ, at: 5_000 }, READ, 5_100).text).toBe(READ)
  })
})

test('the files and the sources say what they find in the list as news', () => {
  for (const file of ['KnowledgePanel.tsx', 'KnowledgeSources.tsx']) {
    const source = readFileSync(join(import.meta.dir, '..', file), 'utf8')
    expect(source).toContain("if (said.length > 0) announceNews(said.join(' '))")
    expect(source).not.toMatch(/setAnnouncement\(said\.join/)
  }
})
