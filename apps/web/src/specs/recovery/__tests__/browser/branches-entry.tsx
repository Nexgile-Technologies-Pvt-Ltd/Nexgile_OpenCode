/**
 * Browser fixture of ../branches.browser.test.ts, and the page of a run whose tree is being written to look at (WHL-3): `RunView` with a service in
 * memory. `?as=viewer`: who may only read. `window.service` is the service, `window.happened()` says that something changed.
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { EDDIE } from '../../../parity/__tests__/fixtures'
import { flagsStore } from '../../../../shell/flags'
import type { CurrentOrg } from '../../../../shell/OrgRoute'
import { SideSheetHost } from '../../../components/SideSheet'
import type { RecoveryQuery } from '../../model'
import { RunView } from '../../RunView'
import { BranchService } from '../branch-fixtures'
import { RUN } from '../fixtures'
import { treeId } from '../tree-fixtures'

setupI18n([initReactI18next])
flagsStore.isOn = () => true

const mayPlan = new URLSearchParams(window.location.search).get('as') !== 'viewer'
const service = new BranchService(mayPlan)
const org = { orgId: treeId(0xa1), slug: 'acme-dev' } as CurrentOrg
const project = { id: treeId(0xa2), key: 'SHOP', name: 'Outdoor shop', allowed: mayPlan ? ['document.read', 'document.edit'] : ['document.read'], myRole: mayPlan ? 'admin' : 'viewer' } as unknown as SpecProjectDetail
let happened = () => {}
Object.assign(window, { service, happened: () => happened() })

function Page() {
  const [seq, setSeq] = useState(0)
  const [query, setQuery] = useState<RecoveryQuery>({ show: 'all', repository: null, owner: null } as RecoveryQuery)
  happened = () => setSeq((n) => n + 1)
  return <RunView org={org} project={project} client={service.client} runId={RUN} userId={EDDIE.id} seq={seq} query={query} onQuery={(change) => setQuery((q) => ({ ...q, ...change }))} onChanged={() => {}} />
}

createRoot(document.getElementById('root')!).render(
  <main style={{ height: '100vh', overflow: 'auto' }}>
    <div style={{ position: 'relative' }}>
      <SideSheetHost />
      <div className="flex flex-col gap-6" style={{ padding: 24 }}>
        <h1 className="sr-only">A long run</h1>
        <Page />
      </div>
    </div>
  </main>,
)
