/**
 * Browser fixture of ../phases-dialog.browser.test.ts: the phases of a project and their dialog, with a made-up API.
 * A change takes 50 ms and a read 300 ms; `window.slowReads` says how many milliseconds the next reads take.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { installFocusAfterLock } from '@nexgile/ui/focus-soon'
import { PlatformApiError, type WorkItemPhase } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { PhasesDialog } from '../../views/PhasesDialog'
import { usePhases } from '../../views/use-phases'

setupI18n([initReactI18next])
installFocusAfterLock()

type Phase = Pick<WorkItemPhase, 'id' | 'name' | 'position' | 'itemCount' | 'startDate' | 'targetDate' | 'note'>
type Text = 'name' | 'startDate' | 'targetDate' | 'note'
export interface PhasesPage {
  changes: Record<string, unknown>[]
  slowReads: number[]
  /** How many of the next changes the service refuses. */
  refused: number
  /** A colleague changes a phase, or deletes it (null): the page reads the phases again, unless it does not hear of it. */
  colleague(id: string, change: Partial<Phase> | null, isHeard?: boolean): void
  stored(): Phase[]
}
const page = window as unknown as PhasesPage
page.changes = []
page.slowReads = []
page.refused = 0

let stored: Phase[] = [
  { id: 'one', name: 'Sprint 1', position: 0, itemCount: 4, startDate: '2027-01-01', targetDate: '2027-01-09' },
  { id: 'two', name: 'Sprint 2', position: 1, itemCount: 0, startDate: '2027-01-10', targetDate: '2027-01-23', note: 'The bank first' },
  { id: 'three', name: 'Later', position: 2, itemCount: 0, startDate: null, targetDate: null },
]
const later = <T,>(answer: T, ms = 50) => new Promise<T>((done) => setTimeout(() => done(answer), ms))
const client = {
  async call(name: string, request: { params: { phaseId?: string }; body?: Partial<Phase> & { was?: Partial<Phase> } }) {
    // an answer holds what was stored when it was asked for
    if (name === 'specs.phases.list') return later({ items: stored }, page.slowReads.shift() ?? 300)
    page.changes.push(request.body!)
    if (page.refused > 0) {
      page.refused--
      await later(null, 300)
      throw new PlatformApiError({ status: 503, code: 'unavailable', message: 'away' })
    }
    const { was = {}, ...change } = request.body!
    const phase = stored.find((one) => one.id === request.params.phaseId)!
    if ((Object.keys(was) as Text[]).some((field) => (was[field] ?? null) !== (phase[field] ?? null))) {
      const { name: title, startDate, targetDate, note } = phase
      await later(null)
      throw new PlatformApiError({ status: 409, code: 'version_conflict', message: 'changed', details: { name: title, startDate, targetDate, note } })
    }
    const changed = { ...phase, ...change }
    stored = stored.filter((phase) => phase.id !== changed.id).toSpliced(changed.position, 0, changed).map((phase, position) => ({ ...phase, position }))
    return later(changed)
  },
} as unknown as SpecsClient

function Roadmap() {
  const [phases, reload] = usePhases(client, 'org', 'project')
  const [isOpen, setOpen] = useState(true)
  page.colleague = (id, change, isHeard = true) => {
    stored = stored.flatMap((phase) => (phase.id !== id ? [phase] : change ? [{ ...phase, ...change }] : []))
    if (isHeard) void reload()
  }
  page.stored = () => stored
  return isOpen && <PhasesDialog client={client as never} orgId="org" projectId="project" phases={phases} onChanged={reload} onClose={() => setOpen(false)} />
}

createRoot(document.getElementById('root')!).render(<Roadmap />)
