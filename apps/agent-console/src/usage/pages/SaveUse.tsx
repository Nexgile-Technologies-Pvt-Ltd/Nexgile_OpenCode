/** The report as a file for a spreadsheet, with the columns and in the language of the page. One that takes a while is made first, so that the browser never saves a sentence in place of it. */
import { useRef, useState } from 'react'
import { addressOf, type CallInput } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Column } from '../asked.ts'
import { isBeingMade, type Report } from '../report.ts'

const FORMATS = ['xlsx', 'csv'] as const
const AGAIN_MS = 3_000

export interface SaveUseProps {
  area: string
  query: NonNullable<CallInput<'usage.report'>['query']>
  columns: readonly Column[]
  /** Null: there is nothing to save, or not yet. */
  report: Report | null
  isLong: boolean
}

export function SaveUse({ area, query, columns, report, isLong }: SaveUseProps) {
  const { t, language } = useTexts()
  const { address, client } = useConsole()
  const [state, setState] = useState<'wait' | 'failed' | null>(null)
  const isBusy = useRef(false)
  const fileOf = (format: (typeof FORMATS)[number], { isCut, days }: Report): string => {
    // the page leaves out the days that are gone, and a file has to be asked for without them
    const { time, month, from, to, ...rest } = query
    const about = isCut ? days : { time, month, from, to }
    return address.base + addressOf('usage.report', { area }, { ...about, ...rest, columns: columns.join(), format, language, ...(format === 'csv' && { separator: separatorFor(language) }) })
  }
  const prepare = async (file: string): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setState('wait')
    try {
      while (isBeingMade(await client('usage.report', { params: { area }, query }, { timeoutMs: 30_000 }))) await new Promise((done) => setTimeout(done, AGAIN_MS))
      const link = Object.assign(document.createElement('a'), { href: file, download: '' })
      document.body.append(link)
      link.click()
      link.remove()
      setState(null)
    } catch {
      setState('failed')
    } finally {
      isBusy.current = false
    }
  }
  return (
    <>
      {FORMATS.map((format) => {
        const label = t(`usage.save.${format}`)
        if (report === null) return <Button key={format} disabled>{label}</Button>
        const file = fileOf(format, report)
        return isLong ? (
          <Button key={format} aria-disabled={state === 'wait' || undefined} onClick={() => void prepare(file)}>
            {label}
          </Button>
        ) : (
          <ButtonLink key={format} href={file} download>
            {label}
          </ButtonLink>
        )
      })}
      <Said className="order-last basis-full text-label empty:hidden">{state !== null && <p className={state === 'failed' ? 'font-medium text-destructive' : 'text-secondary'}>{t(`usage.save.${state}`)}</p>}</Said>
    </>
  )
}
