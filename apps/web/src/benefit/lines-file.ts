/** The table of the benefit as a file for a spreadsheet (CTL-11): the lines that are shown, with every number. */
import { useCallback, useRef, useState } from 'react'
import type { BenefitBy, BenefitFilters } from '@nexgile/platform-client'
import { saveBlobAs } from '../settings/audit-export'
import { platform } from '../shell/platform'
import { spreadsheetQuery } from '../specs/spreadsheet'
import { benefitProblem, type BenefitProblem } from './model'

/** One file at a time, however often the button is pressed. */
export function useLinesFile(orgId: string) {
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<BenefitProblem | null>(null)
  const running = useRef(false)
  const save = useCallback(async (by: BenefitBy, filters: BenefitFilters) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await platform.download('benefit.lines.csv', { params: { orgId }, query: { by, ...filters, ...spreadsheetQuery() } })
      const named = /filename="([^"]+)"/.exec(answer.headers.get('content-disposition') ?? '')?.[1]
      saveBlobAs(await answer.blob(), named ?? `benefit-by-${by}.csv`)
    } catch (error) {
      setProblem(benefitProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [orgId])
  return { isBusy, problem, save }
}
