/**
 * Browser fixture of ../phases-dialog.browser.test.ts: the phases of a project and their dialog, with a made-up API.
 * A change takes 50 ms and a read 300 ms; `window.slowReads` says how many milliseconds the next reads take.
 */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { installFocusAfterLock } from '@nexgile/ui/focus-soon'
import type { WorkItemPhase } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { PhasesDialog } from '../../views/PhasesDialog'
import { usePhases } from '../../views/use-phases'

setupI18n([initReactI18next])
installFocusAfterLock()

type Phase = Pick<WorkItemPhase, 'id' | 'name' | 'position' | 'itemCount' | 'startDate' | 'targetDate'>
export interface PhasesPage {
  changes: Record<string, unknown>[]
  slowReads: number[]
  /** A colleague renames a phase: the page reads the phases again. */
  colleague(id: string, name: string): void
}
const page = window as unknown as PhasesPage
page.changes = []
page.slowReads = []

let stored: Phase[] = [
  { id: 'one', name: 'Sprint 1', position: 0, itemCount: 4, startDate: '2027-01-01', targetDate: '2027-01-09' },
  { id: 'two', name: 'Sprint 2', position: 1, itemCount: 0, startDate: '2027-01-10', targetDate: '2027-01-23' },
  { id: 'three', name: 'Later', position: 2, itemCount: 0, startDate: null, targetDate: null },
]
const later = <T,>(answer: T, ms = 50) => new Promise<T>((done) => setTimeout(() => done(answer), ms))
const client = {
  async call(name: string, request: { params: { phaseId?: string }; body?: Partial<Phase> }) {
    // an answer holds what was stored when it was asked for
    if (name === 'specs.phases.list') return later({ items: stored }, page.slowReads.shift() ?? 300)
    page.changes.push(request.body!)
    const changed = { ...stored.find((phase) => phase.id === request.params.phaseId)!, ...request.body }
    stored = stored.filter((phase) => phase.id !== changed.id).toSpliced(changed.position, 0, changed).map((phase, position) => ({ ...phase, position }))
    return later({})
  },
} as unknown as SpecsClient

function Roadmap() {
  const [phases, reload] = usePhases(client, 'org', 'project')
  page.colleague = (id, name) => {
    stored = stored.map((phase) => (phase.id === id ? { ...phase, name } : phase))
    void reload()
  }
  return <PhasesDialog client={client as never} orgId="org" projectId="project" phases={phases} onChanged={reload} onClose={() => {}} />
}

createRoot(document.getElementById('root')!).render(<Roadmap />)
