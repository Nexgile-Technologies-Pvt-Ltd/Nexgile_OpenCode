/**
 * "For people without an account" of an agent (TLK-2, docs/agents/public-agents.md): a switch, what a visitor may have of each tool, the words and the
 * look of the window, and a picture of it. The switch opens nothing to anybody: an administrator of the area does that in the Console, with a reason.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { MessageCircle, X } from 'lucide-react'
import type { Command } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { PublicLanguage } from '@nexgile/agent-spec/public-agents'
import type { Finding } from '@nexgile/agent-spec/check'
import { lettersOn } from '@nexgile/agent-spec/public-window'
import { toolOf, type AgentPackage, type Json } from '@nexgile/agent-spec/schema'
import { isError } from '@nexgile/agent-picture'
import { formatLanguageName, formatList } from '../../format'
import { FOCUS } from '../changes/parts'
import { ChoiceInput, TextInput } from '../form/inputs'
import { SwitchRow } from './SwitchRow'
import { titleOfThing } from './things'
import { closeForVisitors, entryFor, languagesIn, nameTool, openForVisitors, publicIn, visitorTools, type VisitorTool, type VisitorWay } from './visitors'

export interface VisitorsRowProps {
  /** The name of the agent in the files, what the person knows it by, and its file as it is now. */
  id: string
  title: string
  agent: unknown
  files: PackageFiles
  model: Partial<Pick<AgentPackage, 'reads' | 'rules' | 'objects'>>
  disabled: boolean
  /** What the check says about the file of the agent. */
  findings: readonly Finding[]
  /** `field`: what was changed, for the list of what somebody did. */
  onRun(commands: Command[], field: string): void
  /** The other fields: the words in each language, the look, the page about data and the way to a person. */
  children: ReactNode
}

/** What the check says about the tools of a visitor stands beside the tool. */
const isAboutTool = ({ path }: Finding): boolean => path[0] === 'tools' || (path[0] === 'chat' && path[1] === 'public' && path[2] === 'tools' && path.length > 3)
const isAboutVisitors = ({ code, path }: Finding): boolean => code.startsWith('PUBLIC_') || (path[0] === 'chat' && (path[1] === 'public' || path[1] === 'open_to'))
const foundOf = (about: readonly Finding[], { inAgent, at }: VisitorTool): Finding | null => {
  const own = about.filter(({ path }) => (path[0] === 'tools' ? inAgent !== null && path[1] === inAgent : at !== null && path[2] === 'tools' && path[3] === at))
  return own.find(isError) ?? own[0] ?? null
}

const partOf = { read: 'reads', action: 'actions', rule: 'rules' } as const
/** An example of a question that the window asks. It stands in the package, in the language of the window. */
const ASK: Record<PublicLanguage, string> = { en: 'Your customer number', de: 'Ihre Kundennummer' }

export function VisitorsRow({ id, title, agent, files, model, disabled, findings, onRun, children }: VisitorsRowProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const now = publicIn(agent)
  const isOn = now !== undefined
  const tools = isOn ? visitorTools(model, agent) : []
  const languages = languagesIn(now)
  const count = tools.filter(({ way }) => way !== 'not_named').length
  const name = t('studio.edit.visitors')
  const about = findings.filter(isAboutVisitors)
  const problem = (about.find((one) => isError(one) && (!isOpen || !isAboutTool(one))) ?? null)?.message ?? null
  const turn = (): void => {
    setIsOpen(!isOn)
    onRun(isOn ? closeForVisitors(id, agent) : openForVisitors(model, id, agent, { name: title, greeting: t('studio.edit.visitors.first.greeting'), data: t('studio.edit.visitors.first.data') }, Intl.DateTimeFormat().resolvedOptions().timeZone), name)
  }
  return (
    <SwitchRow
      name={name} mark="visitors" isOn={isOn} disabled={disabled} problem={problem} onTurn={turn}
      about={isOn ? t('studio.edit.visitors.on', { tools: t('studio.edit.visitors.tools.count', { count }), languages: formatList(languages.map((one) => formatLanguageName(one))) || t('studio.edit.visitors.noLanguage') }) : t('studio.edit.visitors.about')}
      more={isOn ? { words: t('studio.edit.visitors.choose'), label: t('studio.edit.visitors.choose.label') } : null} isOpen={isOn && isOpen} onOpen={() => setIsOpen(!isOpen)}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <p className="text-label-sm text-secondary">{t('studio.edit.visitors.opens')}</p>
        <fieldset className="flex min-w-0 flex-col gap-2.5">
          <legend className="mb-1 text-label-sm font-medium text-secondary">{t('studio.edit.visitors.tools')}</legend>
          {tools.length === 0 && <p className="text-label-sm text-secondary">{t('studio.edit.visitors.tools.none')}</p>}
          {tools.map((tool) => (
            <ToolForVisitors
              key={tool.use} tool={tool} name={titleOfThing(files, { part: partOf[toolOf(tool.use).kind], id: toolOf(tool.use).id })} languages={languages} disabled={disabled} finding={foundOf(about, tool)}
              onSet={(entry) => onRun(nameTool(id, agent, tool, entry), t('studio.edit.visitors.tools'))}
            />
          ))}
        </fieldset>
        {children}
        <WindowPicture value={now} title={title} />
      </div>
    </SwitchRow>
  )
}

interface ToolForVisitorsProps {
  tool: VisitorTool
  name: string
  languages: readonly PublicLanguage[]
  disabled: boolean
  finding: Finding | null
  /** What the package says of it from now on. Null: nothing. */
  onSet(entry: { [field: string]: Json } | null): void
}

const wayName = (t: TFunction, way: VisitorWay): string =>
  ({ not_named: t('studio.edit.visitors.way.not_named'), everybody: t('studio.edit.visitors.way.everybody'), email: t('studio.edit.visitors.way.email'), number: t('studio.edit.visitors.way.number') })[way]

function ToolForVisitors({ tool, name, languages, disabled, finding, onSet }: ToolForVisitorsProps) {
  const { t } = useTranslation()
  const id = useId()
  const { way, field, asks, can, personal, isNever, inAgent } = tool
  const ways = (['not_named', 'everybody', 'email', 'number'] as const).filter((one) => one === way || one === 'not_named' || one === 'everybody' || can[one].length > 0)
  const choose = (next: VisitorWay) => onSet(next === 'not_named' ? null : entryFor(tool, next, languages, (language) => ASK[language]))
  const isWrong = finding !== null && isError(finding)
  const proves = way === 'email' || way === 'number' ? way : null
  const about = isNever ? t('studio.edit.visitors.tool.never') : inAgent === null ? t('studio.edit.visitors.tool.gone') : personal.length > 0 ? t('studio.edit.visitors.tool.personal', { count: personal.length, fields: formatList(personal.slice(0, 4)) }) : null
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-2.5" data-visitor-tool={tool.use} data-way={way}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label htmlFor={`${id}-way`} id={`${id}-name`} dir="auto" className="min-w-40 flex-1 wrap-anywhere">{name}</label>
        {isNever || inAgent === null ? (
          way !== 'not_named' && !disabled && (
            <button type="button" onClick={() => onSet(null)} className={`inline-flex min-h-7 items-center gap-1 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm hover:bg-fill-hover ${FOCUS}`}>
              <X aria-hidden="true" className="size-3.5" />{t('studio.edit.visitors.tool.take')}
            </button>
          )
        ) : (
          <div className="min-w-48 flex-1">
            <ChoiceInput id={`${id}-way`} value={way} options={ways.map((one) => ({ value: one, label: wayName(t, one) }))} isRequired describedBy={`${id}-about ${id}-problem`} isWrong={isWrong} disabled={disabled} onCommit={(next) => { if (next) choose(next as VisitorWay) }} />
          </div>
        )}
      </div>
      {about && <p id={`${id}-about`} className="text-label-sm text-secondary wrap-anywhere">{about}</p>}
      {proves && !isNever && inAgent !== null && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label className="flex min-w-0 flex-col gap-1 text-label-sm">
            <span>{proves === 'email' ? t('studio.edit.visitors.field.email') : t('studio.edit.visitors.field.number')}</span>
            <ChoiceInput id={`${id}-field`} value={can[proves].includes(field) ? field : null} options={can[proves].map((one) => ({ value: one, label: one }))} isRequired disabled={disabled} onCommit={(next) => { if (next) onSet(entryFor({ ...tool, field: next }, proves, languages, (language) => ASK[language])) }} />
          </label>
          {proves === 'number' && (languages.length > 0 ? languages : (['en'] as const)).map((language) => (
            <label key={language} className="flex min-w-0 flex-col gap-1 text-label-sm">
              <span>{t('studio.edit.visitors.asks', { language: formatLanguageName(language) })}</span>
              <TextInput id={`${id}-asks-${language}`} form="line" value={asks[language] ?? ''} disabled={disabled} onCommit={(text) => { if (text !== '') onSet(entryFor({ ...tool, asks: { ...asks, [language]: text } }, 'number', languages, (other) => ASK[other])); return text !== '' }} />
            </label>
          ))}
        </div>
      )}
      <p id={`${id}-problem`} dir="auto" className={`text-label-sm wrap-anywhere ${isWrong ? 'text-destructive' : 'text-[color:var(--info-text)]'}`}>{finding?.message}</p>
    </div>
  )
}

const textIn = (value: unknown, field: string): string => (typeof value === 'object' && value !== null && typeof (value as Record<string, unknown>)[field] === 'string' ? (value as Record<string, string>)[field]! : '')
/** What the window has when the package names no colour (`apps/agent-console/src/window/button.ts`). */
const USUAL_COLOR = '#00665e'
const COLOR = /^#[0-9a-fA-F]{6}$/

/** The window as a visitor sees it first, in the order of the real one (`apps/agent-console/src/window/page.ts`), drawn from the words of the package. */
function WindowPicture({ value, title }: { value: Json | undefined; title: string }) {
  const { t } = useTranslation()
  const languages = languagesIn(value)
  const [wanted, setWanted] = useState<PublicLanguage>('en')
  const language = languages.includes(wanted) ? wanted : languages[0]
  if (language === undefined) return null
  const { texts, look } = value as { texts: Record<PublicLanguage, unknown>; look?: unknown }
  const words = texts[language]
  const color = COLOR.test(textIn(look, 'color')) ? textIn(look, 'color') : USUAL_COLOR
  const questions = (words as { questions?: unknown }).questions
  const colors = { backgroundColor: color, color: lettersOn(color) }
  return (
    <figure className="flex min-w-0 flex-col gap-2" data-visitors-window={language}>
      <figcaption className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm font-medium text-secondary">
        {t('studio.edit.visitors.picture')}
        {languages.length > 1 && (
          <span role="group" aria-label={t('studio.edit.visitors.picture.language')} className="inline-flex gap-1">
            {languages.map((one) => (
              <button key={one} type="button" aria-pressed={one === language} onClick={() => setWanted(one)} className={`min-h-7 rounded-full border border-border px-2.5 ${FOCUS} ${one === language ? 'bg-fill-selected text-foreground' : 'bg-background hover:bg-fill-hover'}`}>{formatLanguageName(one)}</button>
            ))}
          </span>
        )}
      </figcaption>
      <div lang={language} className="flex w-full max-w-80 min-w-0 flex-col self-start overflow-hidden rounded-lg border border-border bg-background text-label-sm">
        <p dir="auto" className="px-3 py-2.5 font-semibold wrap-anywhere" style={colors}>{textIn(words, 'name') || title}</p>
        <div className="flex min-w-0 flex-col gap-2 p-3">
          <p dir="auto" className="w-fit max-w-full rounded-lg bg-fill-selected px-2.5 py-1.5 whitespace-pre-line wrap-anywhere">{textIn(words, 'greeting')}</p>
          <p dir="auto" className="text-secondary whitespace-pre-line wrap-anywhere">{textIn(words, 'data')}</p>
          {Array.isArray(questions) && (
            <ul role="list" className="flex min-w-0 flex-wrap gap-1.5">
              {questions.map((one, index) => (typeof one === 'string' && one !== '' ? <li key={index} dir="auto" className="max-w-full rounded-full border border-border px-2.5 py-0.5 wrap-anywhere">{one}</li> : null))}
            </ul>
          )}
        </div>
      </div>
      <p className="text-label-sm text-secondary">{t('studio.edit.visitors.picture.itself')}</p>
      <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-secondary">
        {t('studio.edit.visitors.picture.button')}
        <span dir="auto" className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-full px-3 font-semibold" style={colors}>{textIn(look, 'sign') || <MessageCircle aria-hidden="true" className="size-5" />}</span>
      </p>
    </figure>
  )
}
