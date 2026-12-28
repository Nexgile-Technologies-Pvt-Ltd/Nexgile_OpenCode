/** Sequence and state diagrams as Mermaid allows them, read by `beautiful-mermaid`: nothing of them may be missing without a word. */
import { describe, expect, test } from 'bun:test'
import { renderMermaidSVG } from 'beautiful-mermaid'
import { normalizeMermaidSource, unreadMermaidStatement } from '../mermaid-source'

const wordsOf = (code: string) =>
  renderMermaidSVG(normalizeMermaidSource(code)).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n').split('\n').map(text => text.replaceAll('&#39;', "'").trim()).filter(Boolean)
const sequence = (...lines: string[]) => ['sequenceDiagram', ...lines.map(line => `  ${line}`)].join('\n')
const states = (...lines: string[]) => ['stateDiagram-v2', ...lines.map(line => `  ${line}`)].join('\n')

describe('names of several words in a sequence', () => {
  test('are drawn, each once and in the order in which they come', () => {
    const code = sequence('Customer->>Web shop: Sign in', 'Web shop->>Card service: Pay', 'Card service-->>Web shop: Paid', 'Web shop--)Customer: Done')
    expect(unreadMermaidStatement(code)).toBeNull()
    expect(wordsOf(code).sort()).toEqual(['Card service', 'Customer', 'Done', 'Paid', 'Pay', 'Sign in', 'Web shop'])
    const people = renderMermaidSVG(normalizeMermaidSource(code)).match(/<text[^>]*>(?:Customer|Web shop|Card service)</g)!.map(text => [Number(/ x="([\d.]+)"/.exec(text)![1]), text.slice(text.indexOf('>') + 1, -1)] as const)
    expect(people.sort((a, b) => a[0] - b[0]).map(([, name]) => name)).toEqual(['Customer', 'Web shop', 'Card service'])
  })

  test('are the same person in an introduction, a note and a message', () => {
    const code = sequence('actor Web shop', 'participant Card service as Cards', 'Web shop->>+Card service: Pay', 'note over Web shop,Card service: They know each other', 'Card service-->>-Web shop: Paid')
    expect(unreadMermaidStatement(code)).toBeNull()
    expect(wordsOf(code).sort()).toEqual(['Cards', 'Paid', 'Pay', 'They know each other', 'Web shop'])
  })

  test('get no name that somebody else has', () => {
    const code = sequence('person1->>Web shop: Hello')
    expect(wordsOf(code).sort()).toEqual(['Hello', 'Web shop', 'person1'])
  })

  test('stand inside of loops and choices', () => {
    const code = sequence('loop Every night', 'Clearing job->>Baskets: Remove old ones', 'end', 'alt Signed in', 'Web shop->>Baskets: Merge', 'else', 'Web shop->>Baskets: Keep', 'end')
    expect(unreadMermaidStatement(code)).toBeNull()
    expect(wordsOf(code)).toEqual(expect.arrayContaining(['Clearing job', 'Web shop', 'Baskets', 'Remove old ones', 'Merge', 'Keep']))
  })
})

describe('what a drawing leaves out is said', () => {
  test('of a sequence', () => {
    expect(unreadMermaidStatement(sequence('A->>B: One', 'this is no message', 'B->>A: Two'))).toBe('this is no message')
    expect(unreadMermaidStatement(sequence('A->>B'))).toBe('A->>B')
    expect(unreadMermaidStatement(sequence('A<<->>B: Both ways'))).toBe('A<<->>B: Both ways')
    expect(unreadMermaidStatement(sequence('Note over A: Above all', 'A->>B: One'))).toBe('Note over A: Above all')
    expect(unreadMermaidStatement(sequence('autonumber', '%% a remark', '', 'create participant C', 'A->>C: One', 'activate C', 'deactivate C', 'destroy C', 'box Shop', 'participant D', 'end'))).toBeNull()
    expect(wordsOf(sequence('A->>B:'))).toEqual(expect.arrayContaining(['A', 'B']))
  })

  test('of states', () => {
    expect(unreadMermaidStatement(states('[*] --> Draft', 'Draft --> In review', 'Draft --> Done : approved'))).toBe('Draft --> In review')
    expect(unreadMermaidStatement(states('Draft --> Done', 'note right of Draft: A remark', 'Done --> [*]'))).toBe('note right of Draft: A remark')
    expect(unreadMermaidStatement(states('direction LR', '[*] --> Draft', 'state "In review" as review', 'Draft --> review', 'state Work {', 'a --> b', '}', 'state pick <<choice>>', 'review --> pick', 'pick --> [*]'))).toBeNull()
  })

  test('a state that stands alone is drawn', () => {
    expect(wordsOf(states('state Paid', '[*] --> Draft'))).toEqual(expect.arrayContaining(['Paid', 'Draft']))
  })

  test('nothing is said of the other kinds', () => {
    expect(unreadMermaidStatement('classDiagram\n  hello world')).toBeNull()
  })
})
