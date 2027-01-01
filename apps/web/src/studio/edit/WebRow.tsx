/**
 * "Search the web", "Ask Perplexity", "Find news, pictures and videos" and "Open a page in a browser" among the tools of an agent (CNX-10, APP-4,
 * docs/agents/web.md): a switch, the sites that this project names, and the reads that stand behind it. An administrator of the area says which
 * sites are allowed there: a project can only name fewer.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, partOfPath } from '@nexgile/agent-spec/schema'
import { isError } from '@nexgile/agent-picture'
import { formatList } from '../../format'
import { FOCUS } from '../changes/parts'
import { ABOUT_RIGHTS } from './AllowIt'
import { startsOn } from './new-things'
import { SwitchRow } from './SwitchRow'
import { titleOfThing } from './things'
import type { Editing } from './use-editing'
import { giveWeb, takeWeb, WEB_TOOLS, type WebTool, type WebToolNow, type WebWords } from './web-tools'

/** The rest is behind the button that opens them. */
const SHOWN = 3

export interface WebRowProps {
  tool: WebTool
  now: WebToolNow
  files: PackageFiles
  disabled: boolean
  /** The first sentence of the check about it. */
  problem: string | null
  onTurn(): void
  onOpen(read: string): void
  /** The field with the sites of a connection. */
  children(connection: string): ReactNode
}

export function WebRow({ tool, now: { isOn, has, goesTo }, files, disabled, problem, onTurn, onOpen, children }: WebRowProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const named = goesTo.flatMap(({ sites }) => sites ?? [])
  const isNarrow = goesTo.length > 0 && goesTo.every(({ sites }) => sites !== null) && named.length > 0
  const more = named.length - SHOWN
  const only = formatList(more > 0 ? [...named.slice(0, SHOWN), t('studio.edit.web.more', { count: more })] : named)
  const about = tool !== 'browse' && isNarrow ? t('studio.edit.web.only', { sites: only }) : t(`studio.edit.web.${tool}.about`)
  const name = t(`studio.edit.web.${tool}`)
  return (
    <SwitchRow
      name={name} about={about} mark={`web-${tool}`} isOn={isOn} disabled={disabled} problem={problem} badge={t('studio.edit.web.reads')} onTurn={onTurn}
      more={isOn ? { words: t('studio.edit.web.sites'), label: t('studio.edit.web.sitesOf', { name }) } : null} isOpen={isOn && isOpen} onOpen={() => setIsOpen(!isOpen)}
    >
      <div className="flex min-w-0 flex-col gap-3">
        {goesTo.map(({ connection }) => <div key={connection} className="min-w-0">{children(connection)}</div>)}
        <p className="text-label-sm text-secondary">{t('studio.edit.web.sites.about')}</p>
        {(tool === 'ask' || tool === 'media') && <p className="text-label-sm text-secondary">{t(`studio.edit.web.needs.${tool}`)}</p>}
        <ul role="list" aria-label={t('studio.edit.web.behind')} className="flex min-w-0 flex-col gap-1">
          {has.map(({ id, index }) => (
            <li key={index}>
              <button type="button" onClick={() => onOpen(id)} className={`flex min-h-7 w-full min-w-0 items-center gap-1 rounded-md text-start text-label-sm hover:bg-fill-hover ${FOCUS}`} data-web-read={id}>
                <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{titleOfThing(files, { part: 'reads', id })}</span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-secondary rtl:rotate-180" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </SwitchRow>
  )
}

export interface WebRowsProps {
  editing: Pick<Editing, 'files' | 'findings' | 'run' | 'isLocked' | 'groupsOn'>
  /** The file of the agent, and what the person knows it by. */
  file: string
  title: string
  now: Record<WebTool, WebToolNow>
  onOpen(read: string): void
  children(connection: string): ReactNode
}

/** All of them. What the agent has shows in any case, whatever is offered here. */
export function WebRows({ editing: { files, findings, run, isLocked, groupsOn }, file, title, now: web, onOpen, children }: WebRowsProps) {
  const { t } = useTranslation()
  const agent = partOfPath(file)!.id!
  const names: Record<WebTool, string> = { search: t('studio.edit.web.search'), ask: t('studio.edit.web.ask'), media: t('studio.edit.web.media'), browse: t('studio.edit.web.browse') }
  const words: WebWords = {
    connection: t('studio.edit.web.connection'), answers: t('studio.edit.web.ask.connection'), press: t('studio.edit.web.media.connection'),
    search: names.search, page: t('studio.form.way.call.page'), ask_web: names.ask, browse: names.browse,
    news: t('studio.edit.web.media.news'), pictures: t('studio.edit.web.media.pictures'), videos: t('studio.edit.web.media.videos'),
  }
  /** Of its place in the list, of a read behind it or of its connection: here is where somebody looks for it. */
  const problemOf = ({ has, goesTo }: WebToolNow): string | null =>
    findings.find((finding) => {
      if (!isError(finding) || ABOUT_RIGHTS.has(finding.code)) return false
      const [first, second] = finding.path
      if (finding.file === file) return first === 'tools' && has.some(({ index }) => index === second)
      if (finding.file === filePath('connections')) return goesTo.some(({ connection }) => connection === second)
      return has.some(({ id }) => finding.file === filePath('reads', id))
    })?.message ?? null
  return WEB_TOOLS.filter((tool) => groupsOn.has('cnx') || web[tool].isOn).map((tool) => {
    const now = web[tool]
    const turn = (): void => {
      if (now.isOn) run(takeWeb(agent, now), t('studio.edit.did.taken', { field: names[tool], title }))
      else run(giveWeb(files, agent, tool, words, startsOn(files)), t('studio.edit.did.changed', { field: names[tool], title }))
    }
    return <WebRow key={tool} tool={tool} now={now} files={files} disabled={isLocked} problem={problemOf(now)} onTurn={turn} onOpen={onOpen}>{children}</WebRow>
  })
}
