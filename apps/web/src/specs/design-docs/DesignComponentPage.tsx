/**
 * A component or model of the project's registry, or the sheet of an outside system (DSI-3),
 * `/o/:orgSlug/specs/:projectKey/design/components/:name` (DOC-3): the blocks that define the name (in any case; two or
 * more is a warning, as on the cards), each with what it says, a link to its document, what it depends on (links where
 * the project defines the name) and the components that use it, and "Mentioned in": the documents whose `#Name` links
 * name it. A name no live document defines says so, and still lists its mentions (a link written before the block was
 * removed). **In the code** says what uses code of that name (DBR-4), not on the sheet of an outside system, which the
 * repositories do not hold. On the new screens (PGE-5) it has the frame of every document: what defines the name is in the middle, what
 * uses it and names it stands under Connections. Read again on the project's events, as the registry is rebuilt after each revision.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignComponentDefinition, DesignComponentDetail, DesignComponentEntry, SpecProjectDetail } from '@nexgile/platform-client'
import { designBlockNameKey } from '@nexgile/spec-model/design-blocks'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { UsesPanel } from '../code-uses/UsesPanel'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame, ProjectNotes } from '../components/ProjectFrame'
import { SPECS_SECTION } from '../components/specs-styles'
import { DocumentTree } from '../contents/DocumentTree'
import { CopyLinkEntry } from '../editor/CopyLinkEntry'
import { DocumentFrame, InFrame } from '../editor/DocumentFrame'
import { DocumentName } from '../editor/DocumentName'
import { DocumentPageBar } from '../editor/DocumentPageBar'
import { PlaceLine } from '../editor/PhaseLine'
import { MarksBeside } from '../do-not-touch/MarksBeside'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { designComponentPath, designTextPath } from '../paths'
import { onPartsOnly } from '../permissions'
import { specsProblem } from '../specs-errors'
import { INTEGRATION_QUESTION_KEYS, integrationRows, type IntegrationDetails } from './integration-model'
import { BLOCK_KIND_KEYS, componentPlaceRows } from './links-model'
import { LINKS_REBUILD_MS, useProjectEventsOf } from './links-store'
import { MentionedIn, mentionerPath } from './MentionedIn'
import { useDesignRegistry } from './registry-store'
import { UsedBy } from './UsedBy'
import '../editor/DocumentLoading'

type State = { status: 'loading' } | { status: 'ready'; detail: DesignComponentDetail } | { status: 'error'; error: unknown }

/** The page of the document that defines a block (as "Mentioned in" links a document). */
function definitionPath(d: DesignComponentDefinition, orgSlug: string, projectKey: string): string | null {
  return mentionerPath({ documentId: d.documentId, kind: d.documentKind, title: d.documentTitle, name: d.documentName, specId: null, specSlug: d.specSlug, specTitle: d.specTitle, links: [] }, orgSlug, projectKey)
}

/** DSI-3: what the sheet of an outside system says, and the questions it leaves open, each with the key that answers it. */
function IntegrationSheet({ details, missing }: { details: IntegrationDetails; missing: DesignComponentEntry['missing'] }) {
  const { t } = useTranslation()
  const rows = integrationRows(details, t)
  return (
    <>
      {rows.length > 0 && (
        <dl className="grid grid-cols-1 gap-x-3 gap-y-1 text-label-sm sm:grid-cols-[minmax(0,auto)_minmax(0,1fr)]">
          {rows.map(row => (
            <div key={row.key} className="contents" data-integration-row={row.key}>
              <dt className="font-medium">{t(row.labelKey)}</dt>
              <dd className="min-w-0 break-words">
                {Array.isArray(row.value) ? (
                  <ul className="list-disc pl-4">
                    {row.value.map((v, i) => (
                      <li key={i} className="break-words">{v}</li>
                    ))}
                  </ul>
                ) : row.href ? (
                  <a href={row.href} target="_blank" rel="noopener noreferrer" className="inline-block min-h-6 break-all underline underline-offset-2">{row.value}</a>
                ) : (
                  row.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {missing.length > 0 && (
        <div className="text-label-sm" data-integration-open={missing.length}>
          <h3 className="font-medium">{t('specs.designDocs.integration.open')}</h3>
          <ul className="list-disc pl-4">
            {missing.map(key => (
              <li key={key} className="break-words">
                <code>{key}</code> {t(INTEGRATION_QUESTION_KEYS[key])}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

export function DefinitionCard({ d, orgSlug, projectKey, defined }: { d: DesignComponentDefinition; orgSlug: string; projectKey: string; defined?: ReadonlySet<string> }) {
  const { t } = useTranslation()
  const path = definitionPath(d, orgSlug, projectKey)
  const where = d.specTitle ? t('specs.designDocs.backlinks.inSpec', { title: d.documentTitle, spec: d.specTitle }) : d.documentTitle
  const details = d.details
  /** What it needs the other one for. */
  const wordOf = (on: string) => {
    const word = details.kind === 'component' ? details.dependsFor?.find(u => u.on === on)?.word : undefined
    return word === undefined ? null : `: ${word}`
  }
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3" data-component-definition={d.documentId}>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="rounded bg-foreground/10 px-1.5 text-label-sm font-medium">{t(BLOCK_KIND_KEYS[d.kind])}</span>
        <span className="text-label font-semibold">{d.name}</span>
        <span className="text-label-sm text-foreground/70">
          {path ? (
            <ShellLink href={path} className="underline-offset-2 hover:underline" data-component-document="">
              {t('specs.designDocs.component.inDocument', { title: where, line: d.line })}
            </ShellLink>
          ) : (
            t('specs.designDocs.component.inDocument', { title: where, line: d.line })
          )}
        </span>
      </div>
      {details.kind === 'component' ? (
        <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-label-sm">
          {componentPlaceRows(details, t).map(row => (
            <div key={row.labelKey} className="contents">
              <dt className="font-medium">{t(row.labelKey)}</dt>
              <dd className="break-words">{row.value}</dd>
            </div>
          ))}
          {details.responsibility && (
            <>
              <dt className="font-medium">{t('specs.designDocs.blocks.responsibility')}</dt>
              <dd className="break-words">{details.responsibility}</dd>
            </>
          )}
          {(
            [
              ['specs.designDocs.blocks.interfaces', details.interfaces, false],
              ['specs.designDocs.blocks.dependsOn', details.dependsOn, true],
              ['specs.designDocs.blocks.code', details.code ?? [], false],
            ] as const
          ).map(([key, list, names]) =>
            list.length === 0 ? null : (
              <div key={key} className="contents">
                <dt className="font-medium">{t(key)}</dt>
                <dd>
                  <ul className="list-disc pl-4">
                    {list.map((v, i) => (
                      <li key={i} className="break-words">
                        {names && defined?.has(designBlockNameKey(v)) ? (
                          <ShellLink href={designComponentPath(orgSlug, projectKey, v)} className="underline underline-offset-2" data-component-dependency="">{v}</ShellLink>
                        ) : (
                          v
                        )}
                        {names && wordOf(v)}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            ),
          )}
          {details.owner && (
            <>
              <dt className="font-medium">{t('specs.designDocs.blocks.owner')}</dt>
              <dd className="break-words">{details.owner}</dd>
            </>
          )}
        </dl>
      ) : details.kind === 'integration' ? (
        <IntegrationSheet details={details} missing={d.missing} />
      ) : details.fields.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-label-sm">
            <thead>
              <tr>
                <th scope="col" className="pr-3 font-medium">{t('specs.designDocs.blocks.field')}</th>
                <th scope="col" className="pr-3 font-medium">{t('specs.designDocs.blocks.type')}</th>
                <th scope="col" className="font-medium">{t('specs.designDocs.blocks.note')}</th>
              </tr>
            </thead>
            <tbody>
              {details.fields.map((f, i) => (
                <tr key={i}>
                  <td className="break-words pr-3 font-mono">{f.name}</td>
                  <td className="break-words pr-3 font-mono">{f.type}</td>
                  <td className="break-words">{f.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <UsedBy orgSlug={orgSlug} projectKey={projectKey} names={d.usedBy} />
    </li>
  )
}

function ComponentView({ org, project, name, client }: { org: CurrentOrg; project: SpecProjectDetail; name: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const isNew = useNewScreens()
  const [state, setState] = useState<State>({ status: 'loading' })
  const round = useRef(0)
  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const detail = await client.call('specs.designDocs.component', { params: { orgId: org.orgId, projectId: project.id, name } })
        if (mine === round.current) setState({ status: 'ready', detail })
      } catch (error) {
        if (mine !== round.current) return
        if (quiet && specsProblem(error).retryable) return
        setState({ status: 'error', error })
      }
    },
    [client, name, org.orgId, project.id],
  )
  useEffect(() => {
    void load(false)
  }, [load])
  useProjectEventsOf(
    org.orgId,
    project.id,
    event => event.documentId !== undefined,
    () => {
      void load(true)
      setTimeout(() => void load(true), LINKS_REBUILD_MS)
    },
  )
  const definitions = state.status === 'ready' ? state.detail.definitions : []
  const registry = useDesignRegistry(org.orgId, project.id, client)
  const usesOn = useFlag('cloud.code_graph', org.orgId)
  const defined = useMemo(() => new Set((registry ?? []).map(e => designBlockNameKey(e.name))), [registry])
  const definedBy = (
    <>
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.designDocs.component.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load(false)} />}
      {state.status === 'ready' && definitions.length === 0 && (
        <p className="text-label-sm" data-component-none="">{t('specs.designDocs.component.none')}</p>
      )}
      {definitions.length > 1 && (
        <p className="text-label-sm" role="status" data-component-duplicate="">{t('specs.designDocs.component.duplicate', { count: definitions.length })}</p>
      )}
      {definitions.length > 0 && (
        <ul className="flex flex-col gap-2">
          {definitions.map(d => (
            <DefinitionCard key={`${d.documentId}:${d.position}`} d={d} orgSlug={org.slug} projectKey={project.key} defined={defined} />
          ))}
        </ul>
      )}
    </>
  )
  const hasUses = usesOn && definitions.some(d => d.kind !== 'integration')
  const uses = <UsesPanel place={{ orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key }} client={client} name={name} repository={null} heading="h3" />
  const mentioned = <MentionedIn orgId={org.orgId} projectId={project.id} orgSlug={org.slug} projectKey={project.key} kind="component" itemRef={name} client={client} />
  if (isNew) return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={name} whole>
      <DocumentFrame label={name} tree={<DocumentTree client={client} orgId={org.orgId} orgSlug={org.slug} project={project} />}>
        <InFrame part="phases"><PlaceLine list={{ name: t('specs.tree.designs'), href: designTextPath(org.slug, project.key) }} kind={definitions[0] && t(BLOCK_KIND_KEYS[definitions[0].kind])} /></InFrame>
        <InFrame part="bar"><DocumentPageBar bar={{ title: name, fact: null, actions: [] }} /></InFrame>
        <CopyLinkEntry />
        <InFrame part="comments"><p className="text-label-sm text-muted-foreground">{t('specs.frame.noText')}</p></InFrame>
        <InFrame part="connections">
          {hasUses && (
            <section className="side-section" aria-labelledby="component-uses" data-component-uses="">
              <h2 id="component-uses">{t('specs.codeUses.inTheCode')}</h2>
              {uses}
            </section>
          )}
          {mentioned}
        </InFrame>
        <InFrame part="about"><ProjectNotes orgSlug={org.slug} project={project} /></InFrame>
        <InFrame part="history"><p className="text-label-sm text-muted-foreground">{t('specs.designDocs.component.noHistory')}</p></InFrame>
        <DocumentName title={name} isInText={false} />
        {/* MAP-5: what must not be touched in its code */}
        {!onPartsOnly(project) && <MarksBeside client={client} orgId={org.orgId} orgSlug={org.slug} project={project} of={{ component: name }} />}
        <section aria-labelledby="component-definitions" className="flex min-w-0 flex-col gap-3" data-component-page={name}>
          <h2 id="component-definitions" className="text-label-lg font-semibold">{t('specs.designDocs.component.definedIn')}</h2>
          {definedBy}
        </section>
      </DocumentFrame>
    </ProjectFrame>
  )
  // the screen of before; it goes with the switch (#1883)
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={name}>
      <ShellLink href={designTextPath(org.slug, project.key)} className="self-start text-label-sm hover:text-accent">
        {t('specs.designDocs.component.back')}
      </ShellLink>
      <section aria-labelledby="component-definitions" className={SPECS_SECTION} data-component-page={name}>
        <h2 id="component-definitions" className="text-label-lg font-semibold">{t('specs.designDocs.component.definedIn')}</h2>
        {definedBy}
      </section>
      {hasUses && (
        <section aria-labelledby="component-uses" className={SPECS_SECTION} data-component-uses="">
          <h2 id="component-uses" className="text-label-lg font-semibold">{t('specs.codeUses.inTheCode')}</h2>
          {uses}
        </section>
      )}
      {mentioned}
    </ProjectFrame>
  )
}

export default function DesignComponentPage({ projectKey, name, client = platform }: { projectKey: string; name: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ComponentView key={`${org.orgId}:${project.id}:${name}`} org={org} project={project} name={name} client={client} />} />
}
