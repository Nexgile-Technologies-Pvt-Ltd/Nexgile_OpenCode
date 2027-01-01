/** An agent gets a skill (`../let-read.ts`), and may open it. */
import { describe, expect, test } from 'bun:test'
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import { CALLS_FOR_SKILLS } from '@nexgile/agent-spec/skills'
import { letRead, type LetReadTask } from '../let-read.ts'

const PATH = 'agents/reader.yaml'
const agent = (more: string) => `id: reader\n# what it is for\ntitle: Reads letters\ntools: []\n${more}`
const read = (more: string, options: Partial<LetReadTask> = {}) => {
  const { files, broken, full } = letRead({ files: [[PATH, agent(more)]], skill: 'our-tone', ...options })
  expect([broken, full]).toEqual([[], []])
  const content = files[0]?.[1]
  return content === undefined ? null : { content, value: valueOfFile(PATH, bytesOfWords(content)) as Record<string, unknown> }
}

describe('an agent that may call no tool', () => {
  test('may call some with a skill that it has to open, and its comments stay', () => {
    const { content, value } = read('max_tool_calls: 0 # it has none\ntimeout: 2m\n')!
    expect(value).toMatchObject({ skills: ['our-tone'], max_tool_calls: CALLS_FOR_SKILLS, timeout: '2m' })
    expect(content).toContain('# what it is for')
  })

  test('stays without calls with a text that it always reads, unless there are files beside it', () => {
    expect(read('max_tool_calls: 0\n', { always: true })!.value).toMatchObject({ always_read: ['our-tone'], max_tool_calls: 0 })
    expect(read('max_tool_calls: 0\n', { always: true, hasFiles: true })!.value).toMatchObject({ always_read: ['our-tone'], max_tool_calls: CALLS_FOR_SKILLS })
  })
})

test('a limit that somebody chose stays, and none is written where none was', () => {
  expect(read('max_tool_calls: 1\n')!.value.max_tool_calls).toBe(1)
  expect('max_tool_calls' in read('')!.value).toBe(false)
})

test('an agent that has the skill already stays as it is', () => {
  expect(read('skills: [our-tone]\nmax_tool_calls: 0\n')).toBeNull()
})
