/** Browser fixture of ../suggestions-list.browser.test.ts: 40 suggestions wait. It notes which entries are drawn: each asks its suggestion then which question of a review it answers. */
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { Suggestion } from '@nexgile/platform-client'
import { withMarks } from '../../marks-in-document'
import { SuggestionsPanelView } from '../../SuggestionsPanel'

setupI18n([initReactI18next])

const NOW = Date.parse('2026-12-02T10:10:20.000Z')
const drawn: string[] = []
const pressed: string[] = []

const RECORDS = Array.from({ length: 40 }, (_, at) => {
  const id = `s${at}`
  return {
    id, projectId: 'p', documentId: 'd', authorUserId: 'ann', authorName: 'Ann Owner', source: 'agent', sourceRef: { get answerTo() { return void drawn.push(id) } }, kind: 'replace', quote: { exact: 'old', prefix: '', suffix: '' },
    // as it is before the server has copied the text: what is said comes from the marks
    beforeText: '', afterText: '', truncated: false, note: null, status: 'pending', decidedBy: null, decidedByName: null, decidedAt: null, decisionNote: null, answersThreadId: null,
    createdAt: '2026-12-02T10:01:00.000Z', updatedAt: '2026-12-02T10:01:00.000Z',
  } as unknown as Suggestion
})

function Page() {
  const [{ typed, now, words, busy, step }, set] = useState({ typed: 0, now: NOW, words: 'new', busy: false, step: 0 })
  useEffect(() => void Object.assign(window, { step, change: (next: object) => set((before) => ({ ...before, ...next, step: step + 1 })) }))
  const pending = RECORDS.map((r, at) => withMarks(r, { from: typed + at * 10, to: typed + at * 10 + 6, kind: 'replace', deleted: 'old', inserted: at === 3 ? words : 'new' }))
  drawn.length = 0
  // as the page does: a set and functions of their own each time
  return (
    <SuggestionsPanelView
      status="ready" now={now} pending={pending} decided={[]} inDocument={new Set(pending.map((r) => r.id))} filter={{ author: null, source: null }} options={{ authors: [], sources: [] }}
      canDecide busy={busy} changed={new Set()} confirming={null} error={null} outcome={[]} me="ann"
      onFilter={() => undefined} onShow={(id) => pressed.push(`show ${id} after ${typed}`)} onDecide={(id, decision) => pressed.push(`${decision} ${id} after ${typed}`)}
      onBulk={() => undefined} onConfirm={() => undefined} onRetry={() => undefined}
    />
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
Object.assign(window, { drawn, pressed })
