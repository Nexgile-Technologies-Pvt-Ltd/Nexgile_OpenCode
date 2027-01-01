/**
 * The tab Sources of the company map, `/o/:orgSlug/map/sources` (CMP-3, #2435; docs/cloud/company-map-sources.md): the systems of the company that can be asked,
 * whoever reaches them. `/sources/<key>` is one of them. Whoever looks after the databases says here which two are one.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { CompanySourceKey } from '@nexgile/platform-client'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { isBusyElsewhere } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useAnswer } from '../../cloud/use-answer'
import { useSayFacts } from '../facts'
import { useSources } from '../sources'
import type { MapTabProps } from '../tabs'
import { NotThere, OneSource } from './OneSource'
import { SourceList } from './SourceList'

export default function SourcesPage({ rest }: MapTabProps) {
  const { orgId } = useCurrentOrg()
  const open = rest.replace(/\/$/, '') || null
  const [isOff, setOff] = useState(false)
  const onOff = useCallback(() => {
    setOff(true)
    void flagsStore.load(orgId)
  }, [orgId])
  const { value: map } = useAnswer(orgId, (signal) => platform.call('companyMap.list', { params: { orgId }, query: { limit: 1 } }, { signal }))
  const waiting = map ? map.states.draft + map.states.tested + map.states.outdated : 0
  useSayFacts(map && { entries: waiting + map.states.approved, waiting: map.may?.write || map.may?.approve ? waiting : null, mayWrite: map.may?.write === true })
  // the other tabs say the names of the sources: whoever comes from here has perhaps changed them
  const { again } = useSources()
  useEffect(() => again, [again])
  const page = useRef<HTMLDivElement>(null)
  // the list keeps what was looked for, how much of it is shown and its place while one source is open
  const [isListed, setListed] = useState(open === null)
  useEffect(() => { if (open === null) setListed(true) }, [open])
  const before = useRef(open)
  // whoever goes from the list to a source and back finds the focus there, and not at the top of the browser's page
  useEffect(() => {
    const from = before.current
    before.current = open
    if (from === open) return
    const root = page.current
    const row = open === null ? root?.querySelector<HTMLElement>(`[data-source="${CSS.escape(from!)}"] a`) : null
    const at = row ?? root?.querySelector<HTMLElement>('[data-sources-heading]:not([hidden] *)')
    if (!row) root?.scrollIntoView({ block: 'start' })
    if (at && !isBusyElsewhere(at)) at.focus({ preventScroll: !row })
  }, [open])
  if (isOff) return <FeatureDisabledPage flag="cloud.company_map" />
  const isKey = open === null || CompanySourceKey.safeParse(open).success
  return (
    <div ref={page} className="w-full p-4 font-sans sm:px-6" data-sources-page={open ?? ''}>
      {(isListed || open === null) && <div hidden={open !== null}><SourceList isShown={open === null} onOff={onOff} /></div>}
      {open !== null && (isKey ? <OneSource key={open} sourceKey={open} onOff={onOff} /> : <NotThere />)}
    </div>
  )
}
