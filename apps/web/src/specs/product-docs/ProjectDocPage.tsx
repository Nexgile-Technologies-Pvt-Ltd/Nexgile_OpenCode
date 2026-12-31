/**
 * A product or steering document of a project, `/o/:orgSlug/specs/:projectKey/product/:name` (SPC-08 step 9; the same
 * page shows a system design document under Design, a skill under Skills and a feature under Features, DOC-1.3): its
 * title, kind and file name, and the document in SPC-03's collaborative editor with the Front matter tab first in the
 * side panel. The document is found by name in the project's list (SPC-08's `specs.projectDocs.list`), read again
 * when SPC-02's project event stream says something changed; its text comes from the live connection.
 *
 * A name that cannot exist is WEB-01's not-found page at once (`paths.ts`); a name the project does not have (or no
 * longer has, after a delete) is the same page after the request. A document that somebody else renames while it is
 * open here is still the project's: the page follows it to its new name (`projectDocOfName`). The page
 * itself is `ProjectDocScreen.tsx` (PGE-5).
 *
 * DGN-5: under Designs an address can also be the place of a design that nobody wrote yet; it is the same address once somebody did.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesignPlace, ProjectDocumentSummary, SpecProjectDetail } from '@nexgile/platform-client'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useUnsentHold } from '../editor/unsent-hold'
import { type SpecsClient, usePageIsAbout, useProjectEvents } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { designDocPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { ProjectDocScreen } from './ProjectDocScreen'
import { docCalled, MOST_NAME, TAB_KIND, TAB_PATH, type NamedDoc, type ProjectDocTab } from './project-doc'
import './product-document.css'
// every tab, button and bar of a document
import '../editor/document-parts'

type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'place'; value: DesignPlace } | { status: 'notFound' } | { status: 'error'; error: unknown }

/**
 * The document a page shows: the one called `name`. When somebody gave the one that the page showed so far (`shownId`)
 * another name, `renamedTo` is its name now, also when another document took the old one meanwhile. So it is for an
 * address of before, in a mail or a bookmark, when no document is called so any more. Null when the project has none of
 * them (it was deleted, or never was).
 */
export function projectDocOfName<T extends NamedDoc>(items: readonly T[], name: string, shownId: string | null): { doc: T } | { renamedTo: string } | null {
  const shown = items.find(item => item.id === shownId)
  if (shown && shown.name !== name && shown.formerNames?.includes(name)) return { renamedTo: shown.name }
  const doc = docCalled(items, name)
  if (doc?.name === name) return { doc }
  const renamed = shown ?? doc
  return renamed ? { renamedTo: renamed.name } : null
}

/** The place of a design at this address; null when there is none (any more). */
async function placeCalled(client: SpecsClient, params: { orgId: string; projectId: string; name: string }): Promise<DesignPlace | null> {
  try {
    return await client.call('specs.featureDesigns.place', { params })
  } catch (error) {
    if (specsProblem(error).gone) return null
    throw error
  }
}

/** `tab`: the project tab the page is under (`design` for a system design document, SPC-09; `skills` for a skill, SSK-1; `features` for a feature, DOC-1). */
export default function ProjectDocPage({ projectKey, name, client = platform, tab = 'product' }: { projectKey: string; name: string; client?: SpecsClient; tab?: ProjectDocTab }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project, controls) => <ProjectDocView key={`${org.orgId}:${project.id}:${name}`} org={org} project={project} name={name} client={client} tab={tab} onRightsChanged={() => void controls.reload()} />}
    />
  )
}

function ProjectDocView({ org, project, name, client, tab, onRightsChanged }: { org: CurrentOrg; project: SpecProjectDetail; name: string; client: SpecsClient; tab: ProjectDocTab; onRightsChanged?: () => void }) {
  const [doc, setDoc] = useState<Loaded<ProjectDocumentSummary>>({ status: 'loading' })
  const round = useRef(0)
  // the document shown so far, to follow it when somebody else renames it
  const shownId = useRef<string | null>(null)
  const hold = useUnsentHold()
  const hasPlaces = useSetFlag('specs.full_depth', org.orgId)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setDoc({ status: 'loading' })
      try {
        // a system design document (the Design tab) and a skill (the Skills tab) are listed by their kind; the others are the default list
        const kind = TAB_KIND[tab]
        const listed = async (query: { called?: string }) =>
          (await client.call('specs.projectDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: kind === 'feature' || kind === 'system_design' ? { kind, retired: 'include', ...query } : { ...(kind ? { kind } : {}), ...query } })).items
        let found = projectDocOfName(name.length <= MOST_NAME ? await listed({ called: name }) : [], name, shownId.current)
        // the one shown so far got so many other names since that this one is forgotten: the whole list still has it
        if (!found && shownId.current && mine === round.current) found = projectDocOfName(await listed({}), name, shownId.current)
        if (mine !== round.current) return
        const place = !found && tab === 'design' && hasPlaces ? await placeCalled(client, { orgId: org.orgId, projectId: project.id, name }) : null
        if (mine !== round.current) return
        if (place && place.name !== name) return hold.leave('document', () => navigateShell(designDocPath(org.slug, project.key, place.name), { replace: true }))
        if (place) {
          hold.stay('document')
          return setDoc({ status: 'place', value: place })
        }
        if (!found) return hold.leave('document', () => setDoc({ status: 'notFound' }))
        if ('renamedTo' in found) return hold.leave('document', () => navigateShell(TAB_PATH[tab](org.slug, project.key, found.renamedTo), { replace: true }))
        hold.stay('document')
        shownId.current = found.doc.id
        setDoc({ status: 'ready', value: found.doc })
      } catch (error) {
        if (mine !== round.current) return
        // a quiet read that fails keeps what is shown
        if (quiet && specsProblem(error).retryable) return
        if (specsProblem(error).gone) hold.leave('document', () => setDoc({ status: 'notFound' }))
        else setDoc({ status: 'error', error })
      }
    },
    [client, hasPlaces, hold, name, org.orgId, org.slug, project.id, project.key, tab],
  )

  useEffect(() => {
    void load(false)
  }, [load])

  usePageIsAbout(project.id, [doc.status === 'ready' ? doc.value.id : null])
  useProjectEvents(org.orgId, project.id, () => void load(true))

  /** Somebody wrote the first word at the place of a design. */
  const onMade = useCallback((made: ProjectDocumentSummary) => {
    if (made.name !== name) return navigateShell(designDocPath(org.slug, project.key, made.name), { replace: true })
    // a reading that began before does not know it
    round.current++
    shownId.current = made.id
    setDoc({ status: 'ready', value: made })
  }, [name, org.slug, project.key])

  useShownAs(doc.status === 'ready' ? doc.value.title : doc.status === 'place' ? doc.value.featureTitle : null)
  if (doc.status === 'notFound') return <NotFoundPage />
  return <ProjectDocScreen org={org} project={project} client={client} tab={tab} doc={doc} onReload={load} onMade={onMade} onRightsChanged={onRightsChanged} onUnsent={hold.onUnsent} />
}
