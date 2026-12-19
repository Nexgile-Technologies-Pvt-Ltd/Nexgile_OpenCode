/**
 * The project's system design documents, `/o/:orgSlug/specs/:projectKey/design` (SPC-09 step 9): grouped by scope
 * (overview, service, module), each with its export path, its code link counts (found, missing, not checked) and when
 * its links were last checked; **Show links** lists a document's links as the Links tab does (an unsafe address is
 * text). People who can create specs get **New design document**; everyone gets EDT-6's **Download as one file** (every
 * system design document in this order, with a table of contents). Read again on the project's events.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DESIGN_SCOPES, type DesignDocumentSummary, type DocumentLinkList, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { designDocPath } from '../paths'
import { projectAllows } from '../permissions'
import { CombinedDownloadButton } from '../repo/CombinedDownload'
import { specsProblem } from '../specs-errors'
import { SCOPE_KEYS } from './links-model'
import { useProjectEventsOf } from './links-store'
import { LinkAddress } from './LinksPanel'
import { NewDesignDocDialog } from './NewDesignDocDialog'

type ListState = { status: 'loading' } | { status: 'ready'; items: DesignDocumentSummary[] } | { status: 'error'; error: unknown }

export function DesignLists({ orgSlug, projectKey, orgId, items, client }: { orgSlug: string; projectKey: string; orgId: string; items: DesignDocumentSummary[]; client: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-6">
      {DESIGN_SCOPES.map(scope => {
        const docs = items.filter(d => d.scope === scope)
        return (
          <section key={scope} aria-labelledby={`design-scope-${scope}`} className="flex flex-col gap-2" data-design-scope={scope}>
            <h2 id={`design-scope-${scope}`} className="text-label-lg font-semibold">{t(SCOPE_KEYS[scope])}</h2>
            {docs.length === 0 ? (
              <p className="text-label-sm text-foreground/70">{t('specs.designDocs.page.noneInScope')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                {docs.map(doc => (
                  <DesignRow key={doc.id} orgSlug={orgSlug} projectKey={projectKey} orgId={orgId} doc={doc} client={client} />
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}

function DesignRow({ orgSlug, projectKey, orgId, doc, client }: { orgSlug: string; projectKey: string; orgId: string; doc: DesignDocumentSummary; client: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const [links, setLinks] = useState<{ status: 'closed' } | { status: 'loading' } | { status: 'ready'; list: DocumentLinkList } | { status: 'error'; error: unknown }>({ status: 'closed' })
  const toggle = async () => {
    if (links.status !== 'closed') return setLinks({ status: 'closed' })
    setLinks({ status: 'loading' })
    try {
      setLinks({ status: 'ready', list: await client.call('specs.designDocs.links', { params: { orgId, documentId: doc.id } }) })
    } catch (error) {
      setLinks({ status: 'error', error })
    }
  }
  const c = doc.links
  return (
    <li className="flex flex-col gap-1 p-3" data-design-doc={doc.name}>
      <ShellLink href={designDocPath(orgSlug, projectKey, doc.name)} className="text-label font-medium underline-offset-2 hover:underline" data-design-doc-link="">
        <span {...nameProps(doc.title, 200)} />
      </ShellLink>
      <span className="break-all font-mono text-label-sm text-foreground/70">{doc.exportPath}</span>
      <span className="text-label-sm" data-design-doc-counts={`${c.ok}/${c.missing}/${c.unchecked}`}>
        {t('specs.designDocs.page.counts', { ok: c.ok, missing: c.missing, unchecked: c.unchecked, documents: c.document })}
      </span>
      <span className="text-label-sm text-foreground/70">{doc.checkedAt ? t('specs.designDocs.check.lastChecked', { when: formatDateTime(doc.checkedAt) }) : t('specs.designDocs.check.never')}</span>
      {c.code + c.document + c.external > 0 && (
        <SecondaryButton className="self-start" aria-expanded={links.status !== 'closed'} onClick={() => void toggle()} data-design-doc-show-links="">
          {links.status === 'closed' ? t('specs.designDocs.page.showLinks') : t('specs.designDocs.page.hideLinks')}
        </SecondaryButton>
      )}
      {links.status === 'loading' && <p className="text-label-sm text-foreground/70" aria-busy="true">{t('specs.designDocs.links.loading')}</p>}
      {links.status === 'error' && <p className="text-label-sm" role="alert">{t(specsProblem(links.error).key)}</p>}
      {links.status === 'ready' && (
        <ul className="flex flex-col gap-1 pl-2" data-design-doc-links="">
          {links.list.items.map(l => (
            <li key={l.id} className="flex flex-wrap items-baseline gap-2" data-link-row={l.status}>
              <LinkAddress link={l} />
              {l.kind === 'code' && <span className="text-label-sm text-foreground/70">{t(`specs.designDocs.status.${l.status === 'outside_repo' ? 'outsideRepo' : l.status === 'ok' ? 'found' : l.status}`, { sha: l.checkedCommitSha?.slice(0, 7) ?? '' })}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function DesignView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<ListState>({ status: 'loading' })
  const [creating, setCreating] = useState(false)
  const round = useRef(0)
  const mayCreate = projectAllows(project, 'spec.create')

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const list = await client.call('specs.designDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: {} })
        if (mine === round.current) setState({ status: 'ready', items: list.items })
      } catch (error) {
        if (mine !== round.current) return
        if (quiet && specsProblem(error).retryable) return
        setState({ status: 'error', error })
      }
    },
    [client, org.orgId, project.id],
  )
  useEffect(() => {
    void load(false)
  }, [load])
  useProjectEventsOf(org.orgId, project.id, () => true, () => void load(true))

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" title={t('specs.designDocs.page.title')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-label-sm text-foreground/70">{t('specs.designDocs.page.intro')}</p>
        <div className="flex flex-wrap items-start gap-2">
          {state.status === 'ready' && state.items.length > 0 && <CombinedDownloadButton orgId={org.orgId} projectId={project.id} projectKey={project.key} module="design" />}
          {mayCreate && (
            <PrimaryButton onClick={() => setCreating(true)} data-new-design-doc="">
              {t('specs.designDocs.page.new')}
            </PrimaryButton>
          )}
        </div>
      </div>
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.designDocs.page.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load(false)} />}
      {state.status === 'ready' &&
        (state.items.length === 0 ? (
          <p className="text-label-sm" data-design-docs="0">{t('specs.designDocs.page.none')}</p>
        ) : (
          <DesignLists orgSlug={org.slug} projectKey={project.key} orgId={org.orgId} items={state.items} client={client} />
        ))}
      {creating && (
        <NewDesignDocDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          onClose={() => setCreating(false)}
          onCreated={doc => {
            setCreating(false)
            navigateShell(designDocPath(org.slug, project.key, doc.name))
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function DesignPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <DesignView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
