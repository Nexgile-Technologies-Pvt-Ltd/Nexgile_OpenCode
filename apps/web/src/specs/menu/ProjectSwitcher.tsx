/**
 * SHL-1: the project at the top of the side menu. Pressed, it opens the organisation's projects with a field to find one by its name or its
 * key (accents and capitals do not matter), the list of all projects, and the keyboard shortcuts. The arrow keys go through the list,
 * Enter in the field opens the first one, Escape closes. The projects are read when it opens, and not before.
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronsUpDown, Keyboard, LayoutList } from 'lucide-react'
import type { SpecProjectDetail, SpecProjectListItem } from '@nexgile/platform-client'
import { initialsOf } from '../../initials'
import { nameProps } from '../../shell/display'
import { holdsWords } from '../../shell/find-words'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { ListSearch } from '../components/ListSearch'
import { ShellLink } from '../components/parts'
import { useSpecsProjects } from '../hooks/useSpecsProject'
import { projectPath, specsHomePath } from '../paths'
import { PROJECT_NAME_MAX } from '../project-form'

export interface ProjectSwitcherProps {
  org: CurrentOrg
  project: SpecProjectDetail
  isFolded: boolean
  onShowKeys(): void
  onFollow?: (() => void) | undefined
}

export function ProjectSwitcher({ org, project, isFolded, onShowKeys, onFollow }: ProjectSwitcherProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const place = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const close = useCallback((giveBack: boolean) => {
    setOpen(false)
    if (giveBack) button.current?.focus()
  }, [])
  useEffect(() => {
    if (!isOpen) return
    const onPointerDown = (event: PointerEvent) => event.target instanceof Node && !place.current?.contains(event.target) && close(false)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [isOpen, close])
  return (
    <div
      ref={place}
      className="project-switcher"
      onKeyDown={event => {
        if (event.key !== 'Escape' || !isOpen) return
        // not the drawer of a phone, nor what lies under it
        event.preventDefault()
        event.stopPropagation()
        close(true)
      }}
      onBlur={event => isOpen && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget) && close(false)}
    >
      <button ref={button} type="button" aria-expanded={isOpen} aria-controls={isOpen ? panelId : undefined} onClick={() => setOpen(!isOpen)} data-project-switcher="" data-tip={isFolded ? project.name : undefined}>
        <span aria-hidden="true" className="project-switcher-letters">{initialsOf(project.name)}</span>
        <span className="project-menu-name" dir="auto" {...nameProps(project.name, PROJECT_NAME_MAX)} title={project.name} />
        <span className="sr-only">, {t('specs.menu.switcher.open')}</span>
        <ChevronsUpDown aria-hidden="true" className="project-switcher-mark" />
      </button>
      {isOpen && (
        <div id={panelId} role="group" aria-label={t('specs.menu.switcher.title')} className="project-switcher-panel" data-project-switcher-panel="">
          <Projects org={org} current={project.id} onFollow={() => {
            close(false)
            onFollow?.()
          }} />
          <div className="project-switcher-foot">
            <ShellLink href={specsHomePath(org.slug)} className="project-menu-row" onClick={() => {
              close(false)
              onFollow?.()
            }} data-all-projects=""><LayoutList aria-hidden="true" />{t('specs.menu.switcher.all')}</ShellLink>
            <button type="button" className="project-menu-row" onClick={() => {
              close(true)
              onShowKeys()
            }} data-show-shortcuts=""><Keyboard aria-hidden="true" />{t('specs.menu.keys.title')}</button>
          </div>
        </div>
      )}
    </div>
  )
}

/** The projects that hold every word of `query` in their name or key, in the order of the list. */
export function projectsFound(projects: readonly SpecProjectListItem[], query: string): SpecProjectListItem[] {
  return projects.filter(project => holdsWords(query, project.name, project.key))
}

function Projects({ org, current, onFollow }: { org: CurrentOrg; current: string; onFollow(): void }) {
  const { t } = useTranslation()
  const { snapshot, store } = useSpecsProjects(org.orgId)
  const [query, setQuery] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const field = useRef<HTMLDivElement>(null)
  useEffect(() => field.current?.querySelector('input')?.focus({ preventScroll: true }), [])
  const found = projectsFound(snapshot.items, query)
  const go = (project: SpecProjectListItem) => {
    onFollow()
    navigateShell(projectPath(org.slug, project.key), { byLink: true })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const links = [...(list.current?.querySelectorAll<HTMLElement>('a') ?? [])]
    const at = links.indexOf(document.activeElement as HTMLElement)
    const isInField = at === -1
    if (event.key === 'ArrowDown') links[Math.min(at + 1, links.length - 1)]?.focus()
    else if (event.key === 'ArrowUp' && !isInField) (at === 0 ? field.current?.querySelector('input') : links[at - 1])?.focus()
    else if (event.key === 'Home' && !isInField) links[0]?.focus()
    else if (event.key === 'End' && !isInField) links.at(-1)?.focus()
    else if (event.key === 'Enter' && isInField && !event.nativeEvent.isComposing && query.trim() && found[0]) go(found[0])
    else return
    event.preventDefault()
  }
  return (
    <div onKeyDown={onKeyDown}>
      <div ref={field} className="project-switcher-find">
        <ListSearch value={query} onChange={event => setQuery(event.target.value)} placeholder={t('specs.menu.switcher.find')} aria-label={t('specs.menu.switcher.find')} autoComplete="off" data-project-find="" />
      </div>
      <p role="status" className="project-switcher-says" data-shown={found.length}>
        {snapshot.status === 'loading' && t('specs.menu.switcher.loading')}
        {snapshot.status === 'ready' && found.length === 0 && t('specs.menu.switcher.none', { query: query.trim() })}
        {snapshot.status === 'ready' && found.length > 0 && <span className="sr-only">{t('specs.menu.switcher.found', { count: found.length })}</span>}
      </p>
      {snapshot.status === 'error' && (
        <p role="alert" className="project-switcher-says">
          {t('specs.menu.switcher.failed')} <button type="button" onClick={() => void store.refresh()}>{t('specs.menu.switcher.again')}</button>
        </p>
      )}
      <ul ref={list} aria-label={t('specs.menu.switcher.title')} className="project-switcher-list">
        {found.map(project => (
          <li key={project.id}>
            <ShellLink href={projectPath(org.slug, project.key)} className="project-menu-row sidebar-entry" aria-current={project.id === current ? 'true' : undefined} onClick={onFollow} data-switch-to={project.key}>
              <span aria-hidden="true" className="project-switcher-letters">{initialsOf(project.name)}</span>
              <span className="project-menu-name" dir="auto" {...nameProps(project.name, PROJECT_NAME_MAX)} title={project.name} />
              <span className="project-switcher-key">{project.key}</span>
              {project.id === current && <Check aria-hidden="true" />}
            </ShellLink>
          </li>
        ))}
      </ul>
    </div>
  )
}
