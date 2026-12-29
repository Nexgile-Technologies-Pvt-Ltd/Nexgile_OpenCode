/** A question stays where it was asked when the answer changes the text, and never goes to words that are only like it: `commentPlaces`. */
import { describe, expect, test } from 'bun:test'
import type { Transaction } from '@tiptap/pm/state'
import * as Y from 'yjs'
import { yjsAdapter as A, type SpecAnchor } from '../collab/adapter.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { decideSuggestion, proposeSuggestion } from '../suggestions.ts'

const KIND: SpecDocumentKind = 'requirements'
const LINK = 'WHEN the link is older than 15 minutes THEN the system SHALL refuse it'
const CODE = 'WHEN the code is older than 15 minutes THEN the system SHALL refuse it'
const TEXT = `# Requirements Document

## Introduction

Sign-in links let people in. They work for 15 minutes. Nobody else can open one.

### Requirement 1: Sign out

#### Acceptance Criteria

1. ${LINK}
2. ${CODE}
3. WHEN a person signs out THEN the system SHALL end every session

| Name | Value |
|---|---|
| retries | 3 |
| timeout | 10 |
`

const open = (text = TEXT, kind: SpecDocumentKind = KIND) => A.fromMarkdown(text, kind)
/** The same document in another browser, which keeps nothing of what was deleted. */
function elsewhere(doc: Y.Doc): Y.Doc {
  const other = A.createDoc()
  A.applyUpdate(other, A.encodeState(doc), 'test')
  return other
}
function anchorOf(doc: Y.Doc, exact: string, prefix = '', suffix = '', kind: SpecDocumentKind = KIND): SpecAnchor {
  const found = A.findQuote(doc, kind, { exact, prefix, suffix })
  if (found.count !== 1) throw new Error(`"${prefix}${exact}" occurs ${found.count} times`)
  return JSON.parse(JSON.stringify(A.anchorAt(doc, kind, found.from!, found.to!))) as SpecAnchor
}
const edit = (doc: Y.Doc, change: (tr: Transaction) => void, kind: SpecDocumentKind = KIND) => A.edit(doc, kind, change, 'test')
const rangeOf = (doc: Y.Doc, exact: string, prefix = '', kind: SpecDocumentKind = KIND) => {
  const { count, from, to } = A.findQuote(doc, kind, { exact, prefix, suffix: '' })
  if (count !== 1) throw new Error(`"${prefix}${exact}" occurs ${count} times`)
  return { from: from!, to: to! }
}
/** Selects words and types others over them, letter by letter: the first one takes the place of the selection. */
function typeOver(doc: Y.Doc, exact: string, by: string, prefix = '', kind: SpecDocumentKind = KIND): void {
  const { from, to } = rangeOf(doc, exact, prefix, kind)
  edit(doc, (tr) => tr.insertText(by[0]!, from, to), kind)
  for (let i = 1; i < by.length; i++) edit(doc, (tr) => tr.insertText(by[i]!, from + i), kind)
}
const drop = (doc: Y.Doc, exact: string, prefix = '') => {
  const { from, to } = rangeOf(doc, exact, prefix)
  edit(doc, (tr) => tr.delete(from, to))
}
/** What the comment is on now, in the line where that is; `~` when the words are others. The other browser says the same. */
function now(doc: Y.Doc, anchor: SpecAnchor, kind: SpecDocumentKind = KIND): string | null {
  const [here, there] = [doc, elsewhere(doc)].map((one) => {
    const [at] = A.commentPlaces(one, kind, [anchor])
    if (!at) return null
    const pm = A.read(one, kind)
    const line = pm.resolve(at.from).parent.textContent
    const words = pm.textBetween(at.from, at.to, '\n')
    if (at.textNow !== null) expect(at.textNow).toBe(words)
    return `${at.isMoved ? '>' : ''}${at.textNow === null ? '' : '~'}${words} | ${line}`
  })
  expect(there).toEqual(here)
  return here!
}

describe('the answer changes the words', () => {
  test('typed over: the new words, also where they share a letter with the old ones, and not the same words of another criterion', () => {
    for (const by of ['5 minutes', '1 hour', 'an hour', 'a quarter of an hour', '15 minutes and a half', 'the 15']) {
      const doc = open()
      const anchor = anchorOf(doc, '15 minutes', 'link is older than ')
      typeOver(doc, '15 minutes', by, 'link is older than ')
      expect(now(doc, anchor)).toBe(`~${by} | ${LINK.replace('15 minutes', by)}`)
    }
  })

  test('typed over again and again, and at last as it was', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'every', 'end ')
    for (const [from, to] of [['every', 'each'], ['each', 'any'], ['any', 'the last']] as const) {
      typeOver(doc, from, to, 'end ')
      expect(now(doc, anchor)).toBe(`~${to} | WHEN a person signs out THEN the system SHALL end ${to} session`)
    }
    typeOver(doc, 'the last', 'every', 'end ')
    expect(now(doc, anchor)).toBe('every | WHEN a person signs out THEN the system SHALL end every session')
  })

  test('only a part of them', () => {
    const doc = open()
    const anchor = anchorOf(doc, '15 minutes', 'link is older than ')
    typeOver(doc, '15', '30', 'link is older than ')
    expect(now(doc, anchor)).toBe(`~30 minutes | ${LINK.replace('15', '30')}`)
  })

  test('a suggestion for them: they stand while it waits, and when it is rejected; accepted, the new ones', () => {
    for (const decision of ['accept', 'reject'] as const) {
      const doc = open()
      const anchor = anchorOf(doc, '15 minutes', 'link is older than ')
      edit(doc, (tr) => proposeSuggestion(tr, { id: 's', kind: 'replace', ...rangeOf(doc, '15 minutes', 'link is older than '), text: '1 hour' }))
      expect(now(doc, anchor)).toStartWith('15 minutes | ')
      edit(doc, (tr) => decideSuggestion(tr, 's', decision))
      expect(now(doc, anchor)).toBe(decision === 'accept' ? `~1 hour | ${LINK.replace('15 minutes', '1 hour')}` : `15 minutes | ${LINK}`)
    }
  })

  test('words at the beginning and at the end of a line, a whole line, a heading, a cell and a sentence', () => {
    const cases: Array<[string, string, string, string]> = [
      ['WHEN', 'the code is older', 'IF', ''],
      ['refuse it', 'link', 'say so', ''],
      ['Sign out', '', 'Leave', 'Requirement 1: '],
      ['timeout', '', 'wait', ''],
      ['10', '', '2,000', ''],
      ['Nobody else can open one.', '', 'Only you can.', ''],
      ['They work for 15 minutes.', '', 'Each works for one hour.', ''],
      ['Sign-in links let people in.', '', 'A link lets somebody in.', ''],
    ]
    for (const [exact, , by, prefix] of cases) {
      const doc = open(TEXT.replace(`2. ${CODE}\n`, ''))
      const anchor = anchorOf(doc, exact, prefix, exact === 'WHEN' ? ' the link' : '')
      const at = A.commentPlaces(doc, KIND, [anchor])[0]!
      edit(doc, (tr) => tr.insertText(by, at.from, at.to))
      expect(now(doc, anchor)).toStartWith(`~${by} | `)
    }
  })

  test('the whole line written anew: the line, and not the one that is like it', () => {
    const doc = open()
    const anchor = anchorOf(doc, '15 minutes', 'link is older than ')
    typeOver(doc, LINK, 'Somebody who waits for an hour has to ask again')
    expect(now(doc, anchor)).toBe('~Somebody who waits for an hour has to ask again | Somebody who waits for an hour has to ask again')
  })

  test('the lines of a file', () => {
    const file = 'openapi: 3.1.0\ninfo:\n  title: Shop\n  version: 1.0.0\npaths: {}\n'
    const doc = open(file, 'contract')
    const anchor = anchorOf(doc, 'Shop', '', '', 'contract')
    typeOver(doc, 'Shop', 'Market', '', 'contract')
    expect(now(doc, anchor, 'contract')).toStartWith('~Market | ')
  })
})

describe('the words move', () => {
  test('beside words that change they stand where they are', () => {
    const doc = open()
    const anchor = anchorOf(doc, '15 minutes', 'link is older than ')
    typeOver(doc, 'older', 'elder', 'link is ')
    typeOver(doc, 'refuse it', 'say no', 'link is elder than 15 minutes THEN the system SHALL ')
    expect(now(doc, anchor)).toStartWith('15 minutes | WHEN the link is elder than ')
  })

  test('the line is cut and pasted elsewhere, and a sentence of a paragraph', () => {
    const doc = open()
    const [line, sentence] = [anchorOf(doc, '15 minutes', 'link is older than '), anchorOf(doc, '15 minutes', 'They work for ')]
    A.applyMarkdown(doc, TEXT.replace(`1. ${LINK}\n2. ${CODE}\n`, `1. ${CODE}\n`).replace(' They work for 15 minutes.', '') + `\n${LINK}\n\nIn short. They work for 15 minutes.\n`, KIND, 'test')
    expect(now(doc, line)).toBe(`>15 minutes | ${LINK}`)
    expect(now(doc, sentence)).toBe('>15 minutes | In short. They work for 15 minutes.')
  })

  test('a line that is divided in the middle of them: the first part', () => {
    const doc = open()
    const anchor = anchorOf(doc, 'end every session')
    const { from } = rangeOf(doc, 'every session')
    edit(doc, (tr) => tr.split(from, 2))
    expect(now(doc, anchor)).toBe('~end | WHEN a person signs out THEN the system SHALL end ')
  })
})

describe('criteria that are alike', () => {
  test('whatever is typed, deleted, added or suggested around them, each comment stays at its own', () => {
    const words = ['30 minutes', 'an hour', '15', 'the time that the owner chose', 'minutes', 'x']
    for (let seed = 1; seed <= 60; seed++) {
      let state = seed * 7919
      const random = (n: number) => (state = (state * 48_271) % 2_147_483_647) % n
      const names = Array.from({ length: 12 }, (_, i) => `Link${i}x`)
      const lines = names.map((name, i) => `${i + 1}. WHEN ${name} is older than 15 minutes THEN the system SHALL refuse it`)
      const doc = open(`# Requirements Document\n\n### Requirement 1: Links\n\n#### Acceptance Criteria\n\n${lines.join('\n')}\n`)
      const anchors = names.map((name) => anchorOf(doc, '15 minutes', `WHEN ${name} is older than `))
      for (let step = 0; step < 25; step++) {
        const all: Array<{ from: number; to: number; text: string }> = []
        A.read(doc, KIND).descendants((node, pos) => {
          if (node.isTextblock && node.textContent.includes(' is older than')) all.push({ from: pos + 1, to: pos + 1 + node.content.size, text: node.textContent })
        })
        const line = all[random(all.length)]!
        const first = line.from + line.text.indexOf(' is older than') + 14
        const from = first + random(line.to - first)
        const to = Math.min(line.to, from + random(20))
        edit(doc, (tr) => {
          const what = random(5)
          if (what === 0) tr.insertText(` ${words[random(words.length)]!}`, from)
          else if (what === 1 && from < to) tr.delete(from, to)
          else if (what === 2 && from < to) proposeSuggestion(tr, { id: `s${step}`, kind: 'replace', from, to, text: words[random(words.length)]! })
          else tr.insertText(words[random(words.length)]!, from, to)
        })
        if (random(3) === 0) edit(doc, (tr) => decideSuggestion(tr, `s${random(step + 1)}`, random(2) === 0 ? 'accept' : 'reject'))
      }
      anchors.forEach((anchor, i) => {
        const at = now(doc, anchor)
        if (at !== null) expect(at.split(' | ')[1]).toStartWith(`WHEN ${names[i]} is`)
      })
    }
  })
})

describe('nothing is left to be about', () => {
  test('the words alone, or the line with them: not the same words of another criterion', () => {
    const doc = open()
    const anchor = anchorOf(doc, '15 minutes', 'link is older than ')
    drop(doc, '15 minutes', 'link is older than ')
    expect(now(doc, anchor)).toBeNull()

    const other = open()
    const its = anchorOf(other, '15 minutes', 'link is older than ')
    A.applyMarkdown(other, TEXT.replace(`1. ${LINK}\n2. ${CODE}`, `1. ${CODE}`), KIND, 'test')
    expect(now(other, its)).toBeNull()
  })

  test('the words and some beside them, wherever in the line', () => {
    const cases: Array<[string, string, string]> = [
      ['15 minutes', 'link is older than ', ' is older than 15 minutes'],
      ['15 minutes', 'link is older than ', '15 minutes THEN the system'],
      ['15 minutes', 'link is older than ', 'WHEN the link is older than 15 minutes '],
      ['15 minutes', 'link is older than ', 'older than 15 minutes THEN the system SHALL refuse it'],
      ['session', 'end every ', ' SHALL end every session'],
      ['Sign-in links', '', 'Sign-in links let people in. '],
      ['They work for 15 minutes.', '', 'in. They work for 15 minutes. Nobody'],
    ]
    for (const [exact, prefix, cut] of cases) {
      const doc = open(TEXT.replace(`2. ${CODE}\n`, ''))
      const anchor = anchorOf(doc, exact, prefix)
      drop(doc, cut)
      expect([cut, now(doc, anchor)]).toEqual([cut, null])
    }
  })

  test('words that a suggestion adds, when it is rejected', () => {
    const doc = open()
    edit(doc, (tr) => proposeSuggestion(tr, { id: 's', kind: 'insert', from: rangeOf(doc, 'every session').to, to: rangeOf(doc, 'every session').to, text: ' at once' }))
    const anchor = anchorOf(doc, 'at once')
    expect(now(doc, anchor)).toStartWith('at once | ')
    edit(doc, (tr) => decideSuggestion(tr, 's', 'reject'))
    expect(now(doc, anchor)).toBeNull()
  })

  test('an anchor of another document, and none at all', () => {
    const doc = open()
    const anchor = anchorOf(open('# Something else\n\nTwelve parrots.\n'), 'Twelve parrots.')
    expect(A.commentPlaces(doc, KIND, [anchor, { ...anchor, start: 7, end: null } as SpecAnchor])).toEqual([null, null])
    expect(A.commentPlaces(doc, KIND, [])).toEqual([])
  })
})
