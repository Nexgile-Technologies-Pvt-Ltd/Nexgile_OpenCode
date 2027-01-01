/**
 * All tools (SHL-1), `/o/:orgSlug/specs/:projectKey/tools`: the places of a project that do not stand in its side menu, in four groups,
 * each with a line that says what it is for. A person pins up to three, which then stand in the menu (`menu/menu-choices.ts`).
 *
 * The field finds a tool by its name, by the name it had as a tab, and by what it is for. It finds the places of the menu too, so that
 * nobody who looks for "Work items" here goes away empty. What is typed stands in the address (`?find=`): a reload keeps it.
 */
import { useCallback, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { Pin } from 'lucide-react'
import { holdsWords } from '../../shell/find-words'
import { useFlagOffByDefault } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ListSearch } from '../components/ListSearch'
import { ShellLink } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { groupsOf, TOOL_GROUPS, type Place, type PlaceId } from '../components/project-places'
import { useProjectPlaces } from '../components/use-project-places'
import { NothingFound } from '../help/NothingFound'
import { usePins } from '../menu/menu-choices'
import { useIsPhone } from '../menu/ProjectMenu'
import { searchPath, toolsPath } from '../paths'
import { WithProject } from './WithProject'
import './all-tools.css'

/** The places that hold every word of `query` in one of their names, in what they are for, or in the other words people have for them. */
export function placesFound(places: readonly Place[], query: string, t: (key: string) => string): Place[] {
  return places.filter(({ name, says, also, tab }) => holdsWords(query, ...[name, tab?.words, says, also].filter(key => key !== undefined).map(key => t(key))))
}

const FIND = 'find'
const FIND_MAX = 100

function AllTools({ org, project }: { org: CurrentOrg; project: SpecProjectDetail }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const { places } = useProjectPlaces(project)
  // half of the tools come with this switch
  const isComing = useFlagOffByDefault('specs.full_depth', org.orgId) === 'wait'
  const has = useCallback((id: PlaceId) => places.some(place => place.id === id), [places])
  const pins = usePins({ userId: session?.user.id ?? null, orgId: org.orgId, projectId: project.id }, has)
  const text = (new URLSearchParams(useShellSearch()).get(FIND) ?? '').slice(0, FIND_MAX)
  const find = (next: string) => {
    navigateShell(`${toolsPath(org.slug, project.key)}${next.trim() ? `?${new URLSearchParams({ [FIND]: next })}` : ''}`, { replace: true })
  }
  const isLooking = text.trim() !== ''
  const found = useMemo(() => placesFound(places, text, t), [places, text, t])
  const groups = groupsOf(TOOL_GROUPS, found)
  const tools = groupsOf(TOOL_GROUPS, places).flatMap(group => group.places)
  // home, All tools itself and the like have no word that somebody looks for here
  const inMenu = isLooking ? found.filter(place => !tools.includes(place) && place.id !== 'tools') : []
  const count = groups.reduce((sum, group) => sum + group.places.length, 0) + inMenu.length
  const first = groups[0]?.places[0] ?? inMenu[0]
  const open = (event: FormEvent) => {
    event.preventDefault()
    if (isLooking && first) navigateShell(first.path(org.slug, project))
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="tools">
      <div className="all-tools" data-all-tools="">
        <div className="all-tools-top" data-answer-waits={isComing ? '' : undefined}>
          <p>{t('specs.menu.tools.intro')}</p>
          <form role="search" aria-label={t('specs.menu.tools.find')} onSubmit={open}>
            <ListSearch value={text} maxLength={FIND_MAX} onChange={event => find(event.target.value)} placeholder={t(useIsPhone() ? 'specs.menu.tools.findShort' : 'specs.menu.tools.find')} aria-label={t('specs.menu.tools.find')} autoComplete="off" data-tools-find="" />
          </form>
        </div>
        <p role="status" className="sr-only" data-tools-found={isLooking ? count : undefined}>
          {isLooking && count > 0 && t('specs.menu.tools.found', { count })}
        </p>
        {isLooking && count === 0 && (
          <NothingFound words={text} onClear={() => find('')}>
            <p className="all-tools-else"><ShellLink href={searchPath(org.slug, `project:${project.key} ${text.trim()}`)} data-tools-search="">{t('specs.menu.tools.searchInstead')}</ShellLink></p>
          </NothingFound>
        )}
        <div className="all-tools-groups">
          {groups.map(group => (
            <ToolGroup key={group.id} id={group.id} name={t(group.name)}>
              {group.places.map(place => <Tool key={place.id} place={place} href={place.path(org.slug, project)} isPinned={pins.shown.includes(place.id)} isFull={pins.isFull} onPin={() => pins.toggle(place.id)} />)}
            </ToolGroup>
          ))}
          {inMenu.length > 0 && (
            <ToolGroup id="menu" name={t('specs.menu.tools.inMenu')}>
              {inMenu.map(place => <Tool key={place.id} place={place} href={place.path(org.slug, project)} />)}
            </ToolGroup>
          )}
        </div>
      </div>
    </ProjectFrame>
  )
}

function ToolGroup({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="all-tools-group" data-tool-group={id}>
      <h2 id={headingId}>{name}</h2>
      <ul>{children}</ul>
    </section>
  )
}

function Tool({ place, href, isPinned = false, isFull = false, onPin }: { place: Place; href: string; isPinned?: boolean; isFull?: boolean; onPin?(): boolean }) {
  const { t } = useTranslation()
  const [isRefused, setRefused] = useState(false)
  const { icon: Icon } = place
  const name = t(place.name)
  const words = t(isPinned ? 'specs.menu.tools.unpin' : 'specs.menu.tools.pin', { name })
  return (
    <li data-tool={place.id}>
      <Icon aria-hidden="true" />
      <div>
        <ShellLink href={href}>{name}</ShellLink>
        {place.says && <p>{t(place.says)}</p>}
        {!place.says && place.tab && t(place.tab.words) !== name && <p>{t('specs.menu.tools.was', { name: t(place.tab.words) })}</p>}
        {/* there from the start, so that a screen reader says what comes into it */}
        <p role="status" className="all-tools-refused">{isRefused && isFull && !isPinned && t('specs.menu.tools.full')}</p>
      </div>
      {onPin && (
        <button type="button" aria-pressed={isPinned} aria-label={words} title={words} onClick={() => setRefused(!onPin())} onBlur={() => setRefused(false)} data-tool-pin={place.id}>
          <Pin aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

export default function AllToolsPage({ projectKey }: { projectKey: string }) {
  return <WithProject projectKey={projectKey} render={(org, project) => <AllTools org={org} project={project} />} />
}
