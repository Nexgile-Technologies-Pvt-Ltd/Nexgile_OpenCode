/**
 * Browser fixture of ../run-report.browser.test.ts, and the page with the made-up report to look at: the page below its frame with a service in
 * memory, read by `ME` (`?me=<id>`: by somebody else). `?lines=1000`: a report of that size; `?as=viewer`, `?as=part`; `?early=budget`; `?empty`; `?order=guessed`;
 * `?new`: of a product without code; `?past=read`, `?past=refused`, `?past=nocode`, `?reasons=compared`, `running`, `refused`; `?gone`: its run was deleted. `window.service` is the service.
 */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { flagsStore } from '../../../../shell/flags'
import { sessionStore } from '../../../../shell/session'
import type { CurrentOrg } from '../../../../shell/OrgRoute'
import { SideSheetHost } from '../../../components/SideSheet'
import { RunReportHere } from '../../RunReportPage'
import { bigReport, ME, newReport, partReport, report, ReportService } from '../report-fixtures'
import { refusedWith, treeId } from '../tree-fixtures'

setupI18n([initReactI18next])
flagsStore.isOn = () => true
const session = { ...sessionStore.snapshot(), state: 'signed-in' as const, session: { user: { id: new URLSearchParams(window.location.search).get('me') ?? ME.id } } as never }
Object.assign(sessionStore, { snapshot: () => session, ensureLoaded: async () => {} })

const query = new URLSearchParams(window.location.search)
const size = Number(query.get('lines') ?? 0)
const early = query.get('early')
const isPart = query.get('as') === 'part'
const first = {
  ...(size > 0 ? bigReport(size) : query.has('empty') ? report({ lines: [], before: null }) : isPart ? partReport() : query.has('new') ? newReport() : report()),
  ...(query.get('as') === 'viewer' ? { allowed: [] } : {}),
  ...(early ? { early: early as never, state: 'stopped' as const, missing: [{ what: 'areas_waiting' as const, count: 14, names: ['src/basket', 'src/search'] }] } : {}),
  ...(query.has('order') ? { order: { state: query.get('order') as never, error: null } } : {}),
}
const service = new ReportService(first)
const PASTS: Record<string, ReportService['past']> = {
  items: { reading: { state: 'done', pause: null }, repositories: [], items: { all: 1_249, takenOver: 9 }, allowed: ['start', 'correct', 'takeOver'] },
  one: { reading: { state: 'stopped', pause: null }, repositories: [], items: { all: 1, takenOver: 0 }, allowed: ['start', 'correct', 'takeOver'] },
  reading: { reading: { state: 'reading', pause: null }, repositories: [], items: { all: 12, takenOver: 0 }, allowed: ['stop'] },
  paused: { reading: { state: 'paused', pause: 'budget' }, repositories: [], items: { all: 12, takenOver: 0 }, allowed: ['start', 'correct', 'takeOver'] },
  read: { reading: { state: 'done', pause: null }, repositories: [], items: { all: 9, takenOver: 9 }, allowed: ['start'] },
  refused: { reading: null, repositories: [{ fullName: 'acme/shop' }], items: { all: 0, takenOver: 0 }, allowed: [] },
  nocode: { reading: null, repositories: [], items: { all: 0, takenOver: 0 }, allowed: ['start'] },
}
const past = PASTS[query.get('past') ?? '']
if (past) service.past = past
if (query.has('reasons')) service.reasons = { compared: { waiting: 0, allowed: ['compare', 'decide'], state: 'done' }, running: { waiting: 40, allowed: ['stop', 'decide'], state: 'running' }, refused: { waiting: 161, allowed: [] } }[query.get('reasons')!]!
if (query.has('gone')) service.before = (name) => { if (name === 'specs.recovery.report.get') throw refusedWith('not_found', undefined, 404) }
const org = { orgId: treeId(0xa1), slug: 'acme-dev' } as CurrentOrg
const project = { id: treeId(0xa2), key: 'SHOP', name: 'Outdoor shop', allowed: ['document.read', 'document.edit'], myRole: 'editor', ...(isPart ? { areas: [{}] } : {}) } as unknown as SpecProjectDetail
Object.assign(window, { service })

createRoot(document.getElementById('root')!).render(
  <main style={{ height: '100vh', overflow: 'auto' }}>
    <div style={{ position: 'relative' }}>
      <SideSheetHost />
      <div style={{ padding: 24 }}>
        <h1 className="sr-only">Report of the run</h1>
        <RunReportHere org={org} project={project} client={service.client} />
      </div>
    </div>
  </main>,
)
