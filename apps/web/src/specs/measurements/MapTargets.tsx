/**
 * The requirements that set a target for a number of the company map (USE-5, docs/specs/measurements.md#targets-for-numbers-of-the-company-map), each with its value for whoever presses: before the release
 * and after it. Nothing is here while the map is switched off, and while no requirement names one.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type SpecMapTarget, type SpecMapTargets } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSetFlag } from '../../shell/flags'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK as LINK, SPECS_PANEL } from '../components/specs-styles'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ownDocPath, placeHref, specPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { NumberValue } from '../terms/NumberValue'

const READ_AGAIN_MS = 60_000
interface At { orgSlug: string; projectKey: string }

/** Where the requirement stands. */
export function targetHref({ document: { kind, name, specSlug }, requirement }: SpecMapTarget, { orgSlug, projectKey }: At): string | null {
  const page = specSlug && kind !== 'contract' ? specPath(orgSlug, projectKey, specSlug, kind as Parameters<typeof specPath>[3]) : name ? ownDocPath(orgSlug, projectKey, { kind, name }) : null
  return page && requirement ? placeHref(page, requirement) : page
}

export function MapTargets({ org, projectId, projectKey, client }: { org: CurrentOrg; projectId: string; projectKey: string; client: SpecsClient }) {
  const isOn = useSetFlag('cloud.company_map', org.orgId)
  return isOn ? <Inside org={org} projectId={projectId} projectKey={projectKey} client={client} /> : null
}

function Inside({ org, projectId, projectKey, client }: { org: CurrentOrg; projectId: string; projectKey: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = org
  const [state, setState] = useState<{ value: SpecMapTargets | null; error: unknown }>({ value: null, error: null })
  const [round, setRound] = useState(0)
  useEffect(() => {
    let stopped = false
    client.call('specs.mapWords.targets', { params: { orgId, projectId } }).then(
      (value) => { if (!stopped) setState({ value, error: null }) },
      (error: unknown) => { if (!stopped) setState((before) => (before.value ? before : { value: null, error })) },
    )
    return () => { stopped = true }
  }, [client, orgId, projectId, round])
  // a program reads the documents once a minute, and says nothing when it is through
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') setRound((n) => n + 1) }, READ_AGAIN_MS)
    return () => clearInterval(timer)
  }, [])
  useProjectEventsOf(orgId, projectId, (event) => event.type === 'document.changed', () => setRound((n) => n + 1))

  const { value, error } = state
  if (error) return <SpecsProblemNotice problem={specsProblem(error)} onRetry={() => setRound((n) => n + 1)} />
  if (!value) return <div data-answer-waits="" />
  if (value.items.length === 0) return null
  const asks = memberAllows(org, 'data.ask')
  const at = { orgSlug: org.slug, projectKey }
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-map-targets={value.items.length}>
      <div className="flex min-w-0 flex-col gap-1 border-b border-border px-4 py-3 sm:px-5">
        <h3 id={`${id}-title`} className="text-lg font-semibold tracking-tight">{t('specs.measurements.map.title')}</h3>
        <p className="max-w-3xl text-label-sm text-foreground/70">{t(asks ? 'specs.measurements.map.intro' : 'specs.measurements.map.introOnly')}</p>
      </div>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {value.items.map((one, index) => {
          const href = targetHref(one, at)
          const place = one.requirement ? t('specs.measurements.places.name', { spec: one.document.title, criterion: one.requirement }) : one.document.title
          return (
            // eslint-disable-next-line react/no-array-index-key -- a requirement can name a number twice
            <li key={`${one.document.id} ${one.requirement} ${one.number} ${index}`} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-label-sm sm:px-5" data-map-target={one.number}>
              <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
                <p className="min-w-0 wrap-anywhere"><span className="font-medium" dir="auto">{one.title}</span> <span dir="auto">{one.text}</span></p>
                {href ? <ShellLink href={href} className={`${LINK} w-fit min-w-0 wrap-anywhere`}><span dir="auto">{place}</span></ShellLink> : <span dir="auto">{place}</span>}
              </div>
              {asks && <NumberValue api={client} orgId={orgId} id={one.number} title={one.title} target={one} />}
            </li>
          )
        })}
      </ul>
      {value.omitted > 0 && <p className="px-4 py-3 text-label-sm text-foreground/70 sm:px-5">{t('specs.measurements.map.more', { count: value.omitted, formatted: formatNumber(value.omitted) })}</p>}
    </section>
  )
}
