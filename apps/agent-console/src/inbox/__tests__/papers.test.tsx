/** What a person reads when the values of a request are out of several papers of one scan (docs/agents/files.md), and when all of them stand in one. */
import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { MixedPapers } from '../pages/MixedPapers.tsx'
import { PageOfPaper } from '../pages/PageOfPaper.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

const papers: NonNullable<Approval['papers']> = { file: 'file-1', documents: 5, isMixed: true, parts: [{ from: 1, to: 2, fields: [['number'], ['amount']] }, { from: 3, to: 3, fields: [['account']] }] }
const view = { papers, files: [{ id: 'file-1', name: 'pile.pdf' }], inputFields: { titles: { amount: 'Amount' }, forms: {} }, agent: 'clerk' } as unknown as Pick<Approval, 'papers' | 'files' | 'inputFields' | 'agent'>

function read(language: Language, page: ReactNode): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(<ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>{page}</ConsoleProvider>).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

test('which value stands on which pages, and what the person can do', () => {
  expect(read('en', <MixedPapers view={view} />)).toBe(
    'Its values stand in several documents of one scan “pile.pdf” holds 5 documents, one behind the other. This request takes its values from 2 of them: Pages 1 to 2: number, Amount Page 3: account ' +
      'Say yes only when these documents belong together. Otherwise say no and write which of them is meant. Then the agent can take everything from that one.',
  )
  expect(read('de', <MixedPapers view={view} />)).toStartWith('Die Werte stehen in mehreren Dokumenten eines Scans In „pile.pdf“ liegen 5 Dokumente hintereinander. Diese Anfrage nimmt ihre Werte aus 2 davon: Seiten 1 bis 2: number, Amount Seite 3: account')
  // no agent is there to take it from the other one, and the file is not for this person
  expect(read('en', <MixedPapers view={{ ...view, agent: null, files: [] }} />)).toMatch(/A scan holds 5 documents.*Say yes only when these documents belong together\.$/)
})

test('when all of it stands in one of them, its page stands above the files, and nothing stands out', () => {
  const one = { ...view, papers: { ...papers, isMixed: false, parts: [papers.parts[0]!] } }
  expect(read('en', <PageOfPaper view={one} />)).toBe('What this request says stands on pages 1 to 2 of “pile.pdf”. 5 documents lie in this file, one behind the other.')
  expect(read('de', <PageOfPaper view={{ ...one, papers: { ...one.papers, parts: [papers.parts[1]!] } }} />)).toBe('Was diese Anfrage sagt, steht auf Seite 3 von „pile.pdf“. In dieser Datei liegen 5 Dokumente hintereinander.')
  expect([read('en', <MixedPapers view={one} />), read('en', <PageOfPaper view={view} />), read('en', <PageOfPaper view={{ ...one, papers: null }} />), read('en', <PageOfPaper view={{ ...one, files: [] }} />)]).toEqual(['', '', '', ''])
  // a list of payments takes each of its rows out of another paper
  expect(read('en', <PageOfPaper view={{ ...view, papers: { ...papers, isMixed: false } }} />)).toBe('')
})

test('a mixed one stands out, and has to be read before the yes', () => {
  const quiet = { checks: [], danger: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, mailSender: null, mailInCopy: false, notNow: null, readsAlike: null, putsBack: null, keepsOtherwise: [], twoWays: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, appointment: null, nobodyReads: [], unfinished: [], unread: [], answered: [], isAnswer: false, state: 'open', speaksFor: null, onlyClaimed: null, standsOtherwise: null, cameAgain: null, wanted: null } as unknown as Parameters<typeof standsOut>[0]
  expect([standsOut({ ...quiet, papers }), standsOut({ ...quiet, papers: { ...papers, isMixed: false } }), standsOut({ ...quiet, papers: null })]).toEqual([true, false, false])
})

test('a word that turns the text around does nothing here', () => {
  expect(read('en', <MixedPapers view={{ ...view, files: [{ ...view.files[0]!, name: 'pile\u202efdp.exe' }] }} />)).not.toContain('\u202e')
})
