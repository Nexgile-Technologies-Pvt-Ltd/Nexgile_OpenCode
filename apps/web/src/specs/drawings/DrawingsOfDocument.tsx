/**
 * The drawings of a document where the document is (KNW-5): as entries in the menu of its page, and as a short list for somebody who reads
 * the document alone (a guest, or a person that it is shared with), who opens them on the same address with `?drawing=<id>`.
 */
import { useTranslation } from 'react-i18next'
import { MousePointerClick, Presentation } from 'lucide-react'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { InDocumentMenu } from '../editor/document-menu'
import type { SpecDocumentContext } from '../editor/registries'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { drawingPath, drawingsPath, projectOfPath } from '../paths'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellPath, useShellSearch } from '../../shell/router'
import { DrawingPage } from './DrawingPage'
import { drawingViewOf, KIND_KEYS, searchOfView } from './model'
import { useDrawings } from './use-drawing'

/** So many stand in the menu; the page of all of them has the others. */
const IN_MENU = 5

/** Draws nothing: the entries are in the menu of the document. */
export function DrawingsInMenu({ ctx }: { ctx: SpecDocumentContext }) {
  return useNewScreens() ? <Entries ctx={ctx} /> : null
}

function Entries({ ctx }: { ctx: SpecDocumentContext }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const project = projectOfPath(useShellPath())
  const { state } = useDrawings(platform, ctx.orgId, { documentId: ctx.documentId, eventsOf: ctx.projectId })
  if (state.status !== 'ready' || !org || !project) return null
  const { items } = state.value
  const hrefOf = (id: string) => drawingPath(org.slug, project.key, id)
  return (
    <InDocumentMenu
      owner="drawings"
      entries={[
        ...items.slice(0, IN_MENU).map((one) => ({ id: `drawing-${one.id}`, group: 'see' as const, order: 60, label: t('specs.drawings.openOne', { title: one.title }), icon: one.kind === 'slides' ? Presentation : MousePointerClick, href: hrefOf(one.id) })),
        items.length > IN_MENU && { id: 'drawings', group: 'see' as const, order: 61, label: t('specs.drawings.all', { count: items.length }), href: drawingsPath(org.slug, project.key) },
      ]}
    />
  )
}

const drawingOf = (search: string): string | null => {
  const id = new URLSearchParams(search).get('drawing')?.toLowerCase()
  return id && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id : null
}
/** The drawing that the address of a document read alone asks for, or null. */
export const useDrawingOfAddress = (): string | null => drawingOf(useShellSearch())

/** `path`: the page of the document, for this person. Nothing is said when there are none. */
export function DrawingsOfSharedDocument({ client, orgId, documentId, path }: { client: SpecsClient; orgId: string; documentId: string; path: string }) {
  const { t } = useTranslation()
  const { state } = useDrawings(client, orgId, { documentId, eventsOf: null })
  if (state.status !== 'ready' || state.value.items.length === 0) return null
  return (
    <section aria-labelledby="shared-drawings" className="flex min-w-0 flex-col gap-1.5" data-shared-drawings={state.value.items.length}>
      <h2 id="shared-drawings" className="text-label font-semibold">{t('specs.drawings.title')}</h2>
      <ul className="flex min-w-0 flex-col gap-1">
        {state.value.items.map((one) => (
          <li key={one.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm">
            <ShellLink href={`${path}?drawing=${one.id}`} className={`${SPECS_LINK} wrap-anywhere pointer-coarse:py-2.5`}><bdi>{one.title}</bdi></ShellLink>
            <span className="text-foreground/70">{t(KIND_KEYS[one.kind])}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** One drawing for somebody who sees its document alone. */
export function SharedDrawing({ client, orgId, orgSlug, drawingId, path }: { client: SpecsClient; orgId: string; orgSlug: string; drawingId: string; path: string }) {
  const { t } = useTranslation()
  const search = useShellSearch()
  const back = { label: t('specs.drawings.toDocument'), href: path }
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 font-sans text-foreground" data-shared-drawing={drawingId}>
      <nav aria-label={t('specs.drawings.title')} className="text-label-sm"><ShellLink href={path} className={SPECS_LINK}>{back.label}</ShellLink></nav>
      <DrawingPage
        key={drawingId}
        client={client}
        orgId={orgId}
        orgSlug={orgSlug}
        project={null}
        drawingId={drawingId}
        view={drawingViewOf(search)}
        onView={(view) => navigateShell(`${path}${searchOfView(view, `?drawing=${drawingId}`)}`, { replace: true })}
        back={back}
      />
    </div>
  )
}
