/** The findings that wait, one at a time and the worst first, each with who looks after it (EVA-8): whoever leads several agents gives them away here, without opening each one. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAgentFinding } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PRIMARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { LoadingRows } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { Problem } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { SeverityMark } from '../../judges/Severity'
import { CARD, SECTION_TITLE } from '../../layout'
import { studioFindingPath } from '../../paths'
import { useKeptFresh } from '../../tests/use-kept'
import { queryOf, type Asked } from '../address'
import { GiveForm } from '../GiveForm'
import { FindingStateMark } from '../parts'
import { agentName } from '../words'

/** So many of the worst can be gone through here. The list has all. */
const SHOWN = 20
const ARROW = 'inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-background outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 max-sm:size-11'

interface WorstCardProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  /** The same question as the page around it, for the list. */
  asked: Asked
  mayEdit: boolean
  /** The numbers of the page are other ones now. */
  onChanged(): void
}

export function WorstCard({ client, orgId, orgSlug, asked, mayEdit, onChanged }: WorstCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const key = JSON.stringify(queryOf(asked))
  const { value, error, reading, again } = useKeptFresh(useCallback(async (signal: AbortSignal) => ({
    key, list: await client.call('studio.findings.list', { params: { orgId }, query: { ...(JSON.parse(key) as ReturnType<typeof queryOf>), limit: SHOWN } }, { signal }),
  }), [client, orgId, key]))
  const [chosen, setChosen] = useState<string | null>(null)
  // the list is about this question: another one begins with its worst
  const findings = value?.key === key ? value.list.findings : []
  const at = Math.max(0, findings.findIndex((one) => one.id === chosen))
  const finding: StudioAgentFinding | undefined = findings[at]
  const buttons = useRef<HTMLDivElement>(null)
  const go = (to: number) => setChosen(findings[to]!.id)
  // a button that has nothing more to go to gives the focus to the other one
  useEffect(() => {
    const active = document.activeElement
    if (active instanceof HTMLButtonElement && buttons.current?.contains(active) && active.disabled) buttons.current.querySelector<HTMLButtonElement>('button:enabled')?.focus()
  }, [at])
  const total = value?.key === key ? value.list.total : 0
  const changed = () => {
    again()
    onChanged()
  }
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-findings-card="worst" data-worst={finding?.id}>
      {!value && (error !== null ? <Problem error={error} reading={reading} onRetry={again} /> : <LoadingRows label={t('studio.findings.reading')} />)}
      {(finding === undefined || value === null) && <h2 id={`${id}-title`} className={value ? SECTION_TITLE : 'sr-only'}>{t('studio.findings.all.worst')}</h2>}
      {value && !finding && <p className="text-label-sm text-secondary">{t(value.key === key ? 'studio.findings.all.nothingWaits' : 'studio.findings.reading')}</p>}
      {finding && (
        <>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex min-w-0 items-start gap-2">
              <span className="flex shrink-0 pt-0.5"><SeverityMark severity={finding.severity} /></span>
              <h2 id={`${id}-title`} dir="auto" className={`${SECTION_TITLE} min-w-0 flex-1`}>{written(finding.name)}</h2>
            </div>
            <p dir="auto" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary wrap-anywhere">
              {[agentName(finding) ?? t('studio.findings.noAgent'), written(finding.project.title)].join(' · ')}{finding.state === 'back' && <FindingStateMark state="back" />}
            </p>
          </div>
          <GiveForm key={finding.id} client={client} orgId={orgId} finding={finding} mayEdit={mayEdit} onChanged={changed} />
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <ShellLink href={studioFindingPath(orgSlug, finding.project.id, finding.id)} className={PRIMARY_BUTTON_CLASS} aria-label={t('studio.findings.openOf', { name: written(finding.name) })} data-open-worst="">{t('studio.findings.open')}</ShellLink>
            {findings.length > 1 && (
              <div ref={buttons} role="group" aria-label={t('studio.findings.all.goThrough')} className="flex items-center gap-1 text-label-sm">
                <button type="button" onClick={() => go(at - 1)} disabled={at === 0} aria-label={t('studio.findings.all.before')} className={ARROW} data-worst-go="before"><ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" /></button>
                <span role="status" className="px-1 tabular-nums" data-worst-at={at + 1}>{t('studio.findings.all.placeOf', { place: formatNumber(at + 1), all: formatNumber(total) })}</span>
                <button type="button" onClick={() => go(at + 1)} disabled={at >= findings.length - 1} aria-label={t('studio.findings.all.next')} className={ARROW} data-worst-go="next"><ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" /></button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
