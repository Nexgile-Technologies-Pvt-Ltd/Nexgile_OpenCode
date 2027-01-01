/**
 * `/o/:orgSlug/studio/projects/:projectId/program/:kind/:name` (TLK-3, docs/agents/ready-code.md#in-studio): ready code for one workflow or one agent of a project, for each
 * area of a connected Runtime in which the package works, with the files of the release that is active there. For a version that works nowhere yet the
 * person says where it will be. A key and a try need somebody who is signed in to that Runtime, so the page leads to the same page of its Console.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { bytesOfWords, readPackage } from '@nexgile/agent-spec/files'
import { type PackageFacts, packageFacts } from '@nexgile/agent-spec/program-facts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioPlaceForPrograms } from '@nexgile/platform-client'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { Problem } from '../changes/parts'
import { useKeptAnswer, useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { STUDIO_PAGE } from '../layout'
import { studioProjectPath, studioUseItPath } from '../paths'
import { FIELD, LABEL } from '../tests/parts'
import { Example } from './UseExample'
import { addressTyped, EXAMPLE_ADDRESS, EXAMPLE_AREA, isArea, keyOfPlace, NEWEST, placeIn, type UsedKind, type UsedOne } from './use-it'
import { useEntryTitle } from '../project/title'

/** What a version of the package says about this one. `why`: it cannot be read, or has no such workflow or agent. */
type Known = { of: UsedOne; facts: PackageFacts; known(of: UsedOne): PackageFacts | null } | { why: 'broken' | 'gone' }

function knownOf(files: ReadonlyArray<{ path: string; content: string }>, kind: UsedKind, name: string): Known {
  const read = readPackage(new Map(files.map(({ path, content }) => [path, bytesOfWords(content)])))
  const pkg = read.package?.model as AgentPackage | undefined
  if (!pkg?.manifest) return { why: 'broken' }
  const known = (of: Pick<UsedOne, 'kind' | 'name'>): PackageFacts | null => {
    try {
      return packageFacts(pkg, of)
    } catch {
      // a draft with a mistake in it can lack anything
      return null
    }
  }
  const facts = known({ kind, name })
  if (facts) return { of: { kind, package: pkg.manifest.name, name }, facts, known }
  return { why: read.package!.broken.has(`${kind}s/${name}.yaml`) ? 'broken' : 'gone' }
}

const wordsOf = (t: ReturnType<typeof useTranslation>['t'], { runtime, area, version, isTest }: StudioPlaceForPrograms): string => t(isTest ? 'studio.useIt.where.tests' : 'studio.useIt.where.place', { runtime: written(runtime.name), area, version })

export function UseIt({ client, projectId, kind, name }: { client: StudioClient; projectId: string; kind: UsedKind; name: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const id = useId()
  const query = new URLSearchParams(useShellSearch())
  const params = useMemo(() => ({ orgId: org.orgId, projectId }), [org.orgId, projectId])
  const first = useRead(useCallback(async (signal: AbortSignal) => {
    const [project, { places }] = await Promise.all([client.call('studio.projects.get', { params }, { signal }), client.call('studio.pipeline.places', { params }, { signal })])
    return { project, places }
  }, [client, params]))
  const { value, error } = useKeptAnswer(first)
  const place = value && placeIn(value.places, query.get('at'))
  const at = place ? `${place.files.projectId} ${place.files.version}` : value ? `${projectId} ${value.project.version}` : null
  const files = useRead(useMemo(() => {
    if (at === null) return null
    const [from, version] = at.split(' ')
    return async (signal: AbortSignal) => knownOf((await client.call('studio.versions.package', { params: { orgId: org.orgId, projectId: from!, version: Number(version) } }, { signal })).files, kind, name)
  }, [client, org.orgId, at, kind, name]))
  /** For a version that works nowhere, and for a Runtime that does not say where it is. */
  const [typed, setTyped] = useState({ address: '', area: '' })
  const known = files.value
  useEntryTitle(known && 'facts' in known ? known.facts.title : null, t('studio.useIt.title'))
  const go = (more: Record<string, string>) => {
    for (const [key, one] of Object.entries(more)) query.set(key, one)
    navigateShell(studioUseItPath(org.slug, projectId, { kind, name }, Object.fromEntries(query)), { replace: true })
  }
  const address = place?.address ?? addressTyped(typed.address) ?? EXAMPLE_ADDRESS
  const area = place?.area ?? (isArea(typed.area.trim()) ? typed.area.trim() : EXAMPLE_AREA)
  const title = known && 'facts' in known ? written(known.facts.title) : name
  const works = known && 'facts' in known && known.of.kind === 'agent' && !known.facts.talks ? known.facts.workflows : []
  const workflow = works.find((one) => one.name === query.get('workflow')) ?? works[0]
  const shown = known && 'facts' in known ? (workflow ? { of: { ...known.of, kind: 'workflow' as const, name: workflow.name }, facts: known.known({ ...known.of, kind: 'workflow', name: workflow.name }) } : known) : null
  return (
    <div className={STUDIO_PAGE} data-studio-use-it={`${kind} ${name}`} data-ready={shown ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioProjectPath(org.slug, projectId, 'picture', kind === 'workflow' ? { workflow: name } : {})} dir="auto" className={`${PROJECT_BACK} max-w-full`} data-use-it-back="">
          <ArrowLeft aria-hidden="true" className="size-4 shrink-0 text-accent rtl:rotate-180" /><span className="min-w-0 wrap-anywhere">{value ? written(value.project.title) : t('studio.project.back')}</span>
        </ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.useIt.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t(kind === 'agent' ? 'studio.useIt.what.agent' : 'studio.useIt.what.workflow', { title })}</p>
        </div>
      </header>
      {error !== null && <Problem error={error} reading={first.reading} onRetry={first.again} />}
      {value && (
        <div className="flex min-w-0 max-w-5xl flex-col gap-3" data-use-it-where={place ? keyOfPlace(place) : NEWEST}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor={`${id}-where`} className={LABEL}>{t('studio.useIt.where')}</label>
            <select id={`${id}-where`} value={place ? keyOfPlace(place) : NEWEST} onChange={(event) => go({ at: event.target.value })} className={`${FIELD} h-9 w-auto max-w-full min-w-0 truncate max-md:h-11`}>
              {value.places.map((one) => <option key={keyOfPlace(one)} value={keyOfPlace(one)}>{wordsOf(t, one)}</option>)}
              <option value={NEWEST}>{t('studio.useIt.where.newest', { number: value.project.version })}</option>
            </select>
          </div>
          {!place && <p className="text-label-sm text-secondary" data-use-it-newest="">{t('studio.useIt.where.newestText')}</p>}
          {place && !place.isThere && <p className="text-label-sm text-secondary">{t('studio.useIt.where.silent')}</p>}
          {place?.address && place.programs === null && <Notice tone="info">{t('studio.useIt.where.noPart')}</Notice>}
          {(!place || place.address === null) && (
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-wrap gap-3">
                <div className="flex min-w-0 basis-80 flex-col gap-1">
                  <label htmlFor={`${id}-address`} className={LABEL}>{t('studio.useIt.address')}</label>
                  <input id={`${id}-address`} type="url" dir="ltr" autoComplete="off" spellCheck={false} maxLength={300} enterKeyHint="done" placeholder={EXAMPLE_ADDRESS} value={typed.address} onChange={(event) => setTyped({ ...typed, address: event.target.value })} aria-describedby={`${id}-why`} className={`${FIELD} h-9 max-md:h-11`} />
                </div>
                {!place && (
                  <div className="flex min-w-0 basis-48 flex-col gap-1">
                    <label htmlFor={`${id}-area`} className={LABEL}>{t('studio.useIt.area')}</label>
                    <input id={`${id}-area`} dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={63} enterKeyHint="done" placeholder={EXAMPLE_AREA} value={typed.area} onChange={(event) => setTyped({ ...typed, area: event.target.value })} aria-describedby={`${id}-why`} className={`${FIELD} h-9 max-md:h-11`} />
                  </div>
                )}
              </div>
              <p id={`${id}-why`} className="text-label-sm text-secondary">
                {t(place ? 'studio.useIt.address.why' : 'studio.useIt.address.whyNewest')}
                {typed.address.trim() !== '' && addressTyped(typed.address) === null && <strong className="font-medium text-destructive"> {t('studio.useIt.address.wrong')}</strong>}
                {typed.area.trim() !== '' && !isArea(typed.area.trim()) && <strong className="font-medium text-destructive"> {t('studio.useIt.area.wrong')}</strong>}
              </p>
            </div>
          )}
        </div>
      )}
      {files.error !== null && <Problem error={files.error} reading={files.reading} onRetry={files.again} />}
      {((!value && error === null) || files.reading) && <LoadingRows label={t('studio.useIt.loading')} />}
      {shown?.facts === null && <Notice tone="info">{t('studio.useIt.broken')}</Notice>}
      {known && 'why' in known && <Notice tone="info">{t(known.why === 'broken' ? 'studio.useIt.broken' : place ? 'studio.useIt.goneThere' : 'studio.useIt.goneHere')}</Notice>}
      {workflow && (
        <div className="flex min-w-0 max-w-3xl flex-col gap-2">
          <p className="text-label">{t('studio.useIt.noChat')}</p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label htmlFor={`${id}-workflow`} className={LABEL}>{t('studio.useIt.workflow')}</label>
            <select id={`${id}-workflow`} value={workflow.name} onChange={(event) => go({ workflow: event.target.value })} className={`${FIELD} h-9 w-auto max-w-full min-w-0 truncate max-md:h-11`}>
              {works.map((one) => <option key={one.name} value={one.name}>{written(one.title)}</option>)}
            </select>
          </div>
        </div>
      )}
      {shown?.facts && (
        <Example
          key={`${shown.of.kind} ${shown.of.name} ${at}`} of={shown.of} known={shown.facts} query={query} go={go} isKnown={place?.address != null && place.programs !== null}
          called={{ address, area, programs: place?.address ? place.programs : null }}
        />
      )}
    </div>
  )
}

export default function UseItPage({ projectId, kind, name, client = platform }: { projectId: string; kind: UsedKind; name: string; client?: StudioClient }) {
  return <UseIt key={`${useCurrentOrg().orgId} ${projectId} ${kind} ${name}`} client={client} projectId={projectId} kind={kind} name={name} />
}
