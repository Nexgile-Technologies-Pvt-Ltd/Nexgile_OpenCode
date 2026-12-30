/**
 * Browser fixture of ../tree-approval.browser.test.ts, and the page with the made-up tree to look at: the run view with a service in memory.
 * `?features=400`: a tree of that size; `?as=viewer|editor`; `?rest`: a part is written; `?budget=2`. `window.service` is the service.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { flagsStore } from '../../../../shell/flags'
import type { CurrentOrg } from '../../../../shell/OrgRoute'
import { FirstWeekSaid, type FirstWeekAnswer } from '../../../automations/FirstWeek'
import { SideSheetHost } from '../../../components/SideSheet'
import { TreeApproval } from '../../TreeApproval'
import { bigTree, tree, treeId, treeRun, TreeService } from '../tree-fixtures'

setupI18n([initReactI18next])
flagsStore.isOn = () => true

const query = new URLSearchParams(window.location.search)
const size = Number(query.get('features') ?? 0)
const as = query.get('as')
const budget = query.get('budget')
const first = {
  ...(size > 0 ? bigTree(size) : tree()),
  ...(budget === null ? {} : { budgetUsd: budget === '' ? null : Number(budget) }),
  ...(as === 'viewer' ? { allowed: [], approvers: ['Eddie Editor', 'Olivia Owner'] } : as === 'editor' ? { allowed: ['change', 'ask', 'approve'] as never, approvers: ['Olivia Owner'] } : {}),
}
const service = new TreeService(first, treeRun(query.has('rest') ? { state: 'paused', pause: 'part' } : {}))
const org = { orgId: treeId(0xa1), slug: 'acme-dev' } as CurrentOrg
const project = { id: treeId(0xa2), key: 'SHOP', name: 'Outdoor shop' } as SpecProjectDetail

function Page() {
  const [seq, setSeq] = useState(0)
  const [run, setRun] = useState(service.run)
  const [asked, setAsked] = useState(0)
  const [answers, setAnswers] = useState<readonly FirstWeekAnswer[]>([])
  Object.assign(window, { service, happened: () => { setRun(service.run); setSeq((n) => n + 1) } })
  const read = async () => setRun(service.run)
  return (
    <main style={{ height: '100vh', overflow: 'auto' }}>
      <div style={{ position: 'relative' }}>
        <SideSheetHost />
        <div style={{ padding: 24 }}>
          <h1 className="sr-only">Outdoor shop</h1>
          {run.state === 'planned' || run.state === 'paused' ? (
            <TreeApproval org={org} project={project} client={service.client} params={{ orgId: org.orgId, projectId: project.id, runId: run.id }} run={run} userId={treeId(0xe1)} seq={seq} onApproved={(now, switched) => { setRun(now); setAnswers(switched) }} onReadRun={read} onDiscard={() => setAsked((n) => n + 1)} />
          ) : (
            <>
              <p data-run-state={run.state}>The run works.</p>
              <FirstWeekSaid answers={answers} orgSlug={org.slug} projectKey={project.key} />
            </>
          )}
          <span data-discards={asked} />
        </div>
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
