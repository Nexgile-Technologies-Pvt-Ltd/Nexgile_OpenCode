/** The report of what was spent as a file for a spreadsheet (CTL-2, docs/cloud/budgets.md, "The report"). */
import { useCallback, useRef, useState } from 'react'
import type { BudgetReportBy } from '@nexgile/platform-client'
import { saveBlobAs } from '../settings/audit-export'
import { settingsProblem, type SettingsProblem } from '../settings/settings-errors'
import { platform } from '../shell/platform'
import { spreadsheetQuery } from '../specs/spreadsheet'

/** One file at a time, however often the button is pressed. */
export function useReportFile(orgId: string) {
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const running = useRef(false)
  const save = useCallback(async (by: BudgetReportBy, month?: string) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await platform.download('budgets.report.csv', { params: { orgId }, query: { by, ...(month ? { month } : {}), ...spreadsheetQuery() } })
      const named = /filename="([^"]+)"/.exec(answer.headers.get('content-disposition') ?? '')?.[1]
      saveBlobAs(await answer.blob(), named ?? `spending-by-${by}.csv`)
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [orgId])
  return { isBusy, problem, save }
}
