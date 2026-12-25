/** The page of a table that is a plan of batch jobs (DBR-6): its jobs in their order, what becomes of them, and the code. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BatchJobChain, BatchJobs, ConfigTable, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { askForChain, inRequest, useJobsAgent } from './ask-agent'
import { JobList, type ReadJobs } from './JobList'
import { JobMap } from './JobMap'
import { JobsCode } from './JobsCode'

export function JobPlan({ org, project, client, table, onNewer }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; table: ConfigTable; onNewer(): void }) {
  const { t } = useTranslation()
  const graphOn = useFlag('cloud.code_graph', org.orgId)
  const agentOn = useJobsAgent(org.orgId)
  const [plan, setPlan] = useState<Pick<BatchJobs, 'document' | 'documentCode' | 'measurable' | 'mayWrite'> | null>(null)
  const readPage = useCallback<ReadJobs>((query) => client.call('specs.configTables.jobs', { params: { orgId: org.orgId, projectId: project.id, tableId: table.id }, query }), [client, org.orgId, project.id, table.id])
  const ask = (chain: BatchJobChain, from: Element) =>
    askForChain({ orgId: org.orgId, projectId: project.id }, t('specs.configTables.jobs.request', { plan: inRequest(table.name), number: formatNumber(chain.number), first: inRequest(chain.first), last: inRequest(chain.last), count: chain.jobs, jobs: formatNumber(chain.jobs) }), from)
  return (
    <>
      <JobList key={table.version} orgId={org.orgId} projectId={project.id} version={table.version} readPage={readPage} onRead={setPlan} onAskAgent={plan?.mayWrite && agentOn ? ask : null} onNewer={onNewer} />
      {plan && <JobMap org={org} project={project} client={client} table={table} plan={plan} codeOn={graphOn} onWritten={(document, documentCode) => setPlan({ ...plan, document, documentCode })} onNewer={onNewer} />}
      {graphOn && <JobsCode org={org} project={project} client={client} table={table} />}
    </>
  )
}
