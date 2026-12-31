/** The report of findings (EVA-8): what the page and the card read, and the file of it. */
import { useCallback } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { browserTimeZone } from '../../../format'
import { saveBlobAs } from '../../../settings/audit-export'
import { fileNameOf } from '../../../specs/demands/model'
import { spreadsheetQuery } from '../../../specs/spreadsheet'
import type { StudioClient } from '../../home-store'
import { useStep } from '../../release/parts'
import { useKeptFresh } from '../../tests/use-kept'

/** `download`: the files. */
export type FindingsClient = StudioClient & Pick<PlatformClient, 'download'>

export interface ReportAsked {
  months: number
  unit: string | null
  project: string | null
}
const queryOf = ({ months, unit, project }: ReportAsked) => ({ months, ...(unit && { unitId: unit }), ...(project && { projectId: project }), timeZone: browserTimeZone() ?? 'UTC' })

export function useReport(client: StudioClient, orgId: string, { months, unit, project }: ReportAsked) {
  return useKeptFresh(useCallback(async (signal: AbortSignal) => ({
    of: `${months} ${unit} ${project}`, report: await client.call('studio.findings.report', { params: { orgId }, query: queryOf({ months, unit, project }) }, { signal }),
  }), [client, orgId, months, unit, project]))
}

export function useReportFile(client: FindingsClient, orgId: string, asked: ReportAsked) {
  const { busy, error, run } = useStep()
  const save = () => void run('csv', async () => {
    const res = await client.download('studio.findings.reportFile', { params: { orgId }, query: { ...queryOf(asked), ...spreadsheetQuery() } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), 'findings.csv'))
  })
  return { save, isBusy: busy !== null, error }
}
