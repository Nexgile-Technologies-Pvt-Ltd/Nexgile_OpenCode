/** OLD-6: a change of words, its texts and what it would do, for the tests of the screens. */
import type { WordChange, WordChangeCounts, WordChangeLook, WordChangeText } from '@nexgile/platform-client'

export const uid = (n: number) => `0198f1b0-0000-7000-8000-${String(n).padStart(12, '0')}`
export const AT = '2026-12-28T09:00:00.000Z'
export const EDDIE = { id: uid(1), name: 'Eddie Editor' }
export const CHANGE = uid(100)
export const counts = (over: Partial<WordChangeCounts> = {}): WordChangeCounts => ({ all: 0, waiting: 0, made: 0, person: 0, proposed: 0, changed: 0, left: 0, back: 0, kept: 0, ...over })
/** Where the word is in the text, as the server says it. */
export const spans = (text: string, word: string) => [...text.matchAll(new RegExp(word, 'g'))].map((m) => ({ from: m.index, to: m.index + word.length }))

export const change = (over: Partial<WordChange> = {}): WordChange => ({
  id: CHANGE,
  state: 'trial',
  pause: null,
  error: null,
  way: 'exchange',
  words: [{ from: 'policy', to: 'contract', meaning: '', language: 'en' }],
  writing: '',
  grammar: true,
  keep: true,
  createdAt: AT,
  createdBy: EDDIE,
  putting: null,
  putAt: null,
  putBy: null,
  backAt: null,
  backBy: null,
  trial: counts({ all: 10, made: 9, person: 1 }),
  rules: counts({ all: 1_204, waiting: 1_180, made: 9, person: 15 }),
  byAgent: 3,
  reasons: [{ reason: 'both_words', rules: 15 }],
  names: counts({ all: 12, made: 12 }),
  tests: counts({ all: 1, made: 1 }),
  handbook: 0,
  spentUsd: 0.004,
  budgetUsd: null,
  estimate: { lowUsd: 0.21, highUsd: 0.4, measured: true },
  terms: 'waiting',
  allowed: ['make', 'stop', 'decide'],
  ...over,
})

const [before, after] = ['A policy ends when nobody pays for the policy.', 'A contract ends when nobody pays for the contract.']
export const text = (over: Partial<WordChangeText> = {}): WordChangeText => ({
  id: uid(200),
  kind: 'rule',
  state: 'made',
  reason: null,
  isTrial: true,
  isConfirmed: false,
  by: 'words',
  title: 'Premiums',
  documentId: uid(400),
  documentName: 'premiums',
  caseId: null,
  caseNumber: null,
  ref: 'REQ-POL-117',
  heading: 'Reminders',
  before,
  after,
  beforeSpans: spans(before, 'policy'),
  afterSpans: spans(after, 'contract'),
  why: null,
  suggestionId: null,
  ...over,
})

export const look = (over: Partial<WordChangeLook> = {}): WordChangeLook => ({
  rules: 8_420,
  using: 1_204,
  change: 1_189,
  confirmed: 40,
  person: [{ reason: 'both_words', rules: 15 }],
  left: 31,
  names: 12,
  tests: 1,
  estimate: { lowUsd: 0.21, highUsd: 0.4, measured: true },
  trialUsd: 0.02,
  examples: [{ title: 'Premiums', ref: 'REQ-POL-117', before, after, beforeSpans: spans(before, 'policy'), afterSpans: spans(after, 'contract'), reason: null }],
  problem: null,
  ...over,
})
