/** The form of a place in a file, connected with the commands: each finished change is one step for undo, with words that say what it was. */
import { Suspense, useEffect, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formAt, type FormField } from '@nexgile/agent-spec/forms'
import type { Command, StepAt } from '@nexgile/agent-spec/edit'
import { lookAt } from '@nexgile/agent-spec/files'
import { fieldOfKind, isOfOtherKind } from '@nexgile/agent-spec/new-parts'
import { filePath, partOfPath, type Json, type PackageTest, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { isError, pictureOf } from '@nexgile/agent-picture'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { titlesOf } from '../canvas/facts'
import { FieldForm, type FieldFormProps } from '../form/FieldForm'
import { ChooseFrom } from '../ready/ChooseFrom'
import { followsOf } from '../ready/systems'
import { ABOUT_RIGHTS } from './AllowIt'
import { CalculateRow } from './CalculateRow'
import { LanguagesRow } from './LanguagesRow'
import { WorkbenchRow } from './WorkbenchRow'
import { WriteFilesRow } from './WriteFilesRow'
import { WebRows } from './WebRow'
import { GitRow } from './GitRow'
import { gitToolsOf } from './git-tools'
import { webToolsOf } from './web-tools'
import { isAboutMail, MailPreview } from './MailPreview'
import type { TemplateFor } from './NewTemplateDialog'
import { GroupsRow } from './GroupsRow'
import { hasNoShare, SourcesRow } from './SourcesRow'
import { publicIn } from './visitors'
import { VisitorsRow } from './VisitorsRow'
import { textsKnown } from './texts-known'
import { TextsRow } from './TextsRow'
import { titleOfThing, valueIn } from './things'
import type { Editing } from './use-editing'

/** Makes a new thing for a field: `use` puts its name in. `forWhat`: the step or the agent that takes a new template. `kind`: the only kind of a connection that fits there. */
export type OnNew = (part: PartName, use: (id: string) => void, forWhat?: TemplateFor, kind?: string) => void

export interface ThingFormProps extends Pick<FieldFormProps, 'first' | 'last' | 'opened' | 'isHidden' | 'asksWay'> {
  editing: Editing
  file: string
  path: StepPath
  /** The step that stands at this path. */
  step?: StepAt
  /** How long the path to that step is, for the form of something inside it. Without it, the form is the one of the step. */
  stepDepth?: number
  /** What the person knows it by. */
  title: string
  onOpen(part: PartName, id: string): void
  onNew: OnNew
  /** The name in the files is another one now. */
  onRenamed(id: string): void
}

// The part that reads a file of Word comes with the first template
const TemplatePlaces = lazyPart(() => import('./TemplatePlaces').then(({ TemplatePlaces: places }) => ({ default: places })))

const NEXT_TO_LAST = ['description'] as const
const CALCULATE: StepPath = ['calculate']
const WORKBENCH: StepPath = ['workbench']
const WRITE_FILES: StepPath = ['write_files']
const WRITTEN = ['kinds', 'templates', 'language']
const PUBLIC: StepPath = ['chat', 'public']
const OF_WINDOW = ['texts', 'look', 'privacy', 'hand_over'] as const
/** They stand above it, each with its title and what can be proven. */
const isToolsOfPublic = (at: StepPath): boolean => at.length === 3 && at[2] === 'tools'
const LIMITS = ['seconds', 'memory_mb'] as const
const OF_WORKBENCH = ['image', 'network', 'keep'] as const
const ENOUGH = ['least', 'below'] as const
const ALIKE = ['expect', 'alike']
const ALIKE_FIRST = ['person', 'cases'] as const
const ALIKE_OPENED = ['cases', 'most_difference'] as const
/** The row has a box for each of them. */
const isCompared = (at: StepPath): boolean => at.join('.') === 'expect.alike.compare'
/** The switches of the row say it. */
const isSwitch = (at: StepPath): boolean => at.at(-1) === 'every_sentence' || at.at(-1) === 'what_was_done' || at.at(-1) === 'every_question'
/** Where no sentence needs a source, no share counts: what was done has to be true in each sentence, and nothing that was asked may be missing. */
const isSwitchOrShare = (at: StepPath): boolean => isSwitch(at) || at.at(-1) === 'least'
const SITES = ['sites'] as const
const APPROVAL: StepPath = ['approval']
const WHO = ['by', 'stand_in', 'deadline'] as const
const isNotSites = (at: StepPath): boolean => at.length === 3 && at[2] !== 'sites'
const NO_TITLES: ReadonlyMap<string, string> = new Map()
const kindIn = (value: FormField['value']): unknown => (typeof value === 'object' && value !== null ? (value as { kind?: unknown }).kind : undefined)
/** The form of a step that writes a file. */
const isWriting = ({ value }: FormField): boolean => kindIn(value) === 'write-file'
/** The form of a step that starts an agent. */
const isStarting = ({ value }: FormField): boolean => kindIn(value) === 'agent'

export function ThingForm({ editing, file, path, step, stepDepth = path.length, title, onOpen, onNew, onRenamed, first = ['title'], last = NEXT_TO_LAST, opened, isHidden, asksWay }: ThingFormProps) {
  const { t } = useTranslation()
  const { files, findings, checkedFiles, run, isLocked, groupsOn, systems, company } = editing
  const { part } = partOfPath(file)!
  // Its helpers may come from other projects
  const { ask } = editing.others
  useEffect(() => { if (part === 'agents') ask() }, [ask, part])
  // The path is a new list each time the page is drawn
  const place = path.join('.')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const field = useMemo(() => formAt(files, file, path, systems), [files, file, place, systems])
  const problems = useMemo(() => {
    const found = new Map<string, string>()
    for (const finding of findings) if (finding.file === file && isError(finding) && !ABOUT_RIGHTS.has(finding.code) && !found.has(finding.path.join('.'))) found.set(finding.path.join('.'), finding.message)
    return found
  }, [findings, file])
  /** The value is written and not yet checked, so "is missing" is about the time before. It would come for a moment, and move what stands below. */
  const isJustGiven = (at: StepPath) => checkedFiles !== undefined && checkedFiles !== files && valueIn(checkedFiles, file, at) === undefined && valueIn(files, file, at) !== undefined
  const titles = useMemo(() => (part === 'workflows' ? titlesOf(pictureOf(file, lookAt(files, file)?.value)) : undefined), [part, files, file])
  const kind = part === 'connections' && field?.input.kind === 'group' ? field.input.fields.find((one) => one.path.at(-1) === 'kind')?.value : undefined
  if (!field) return <p className="text-label-sm text-secondary" data-not-readable="">{t('studio.canvas.notReadable', { file })}</p>
  // A step is found again when somebody else puts another one before it
  const commandFor = (at: StepPath, value: Json | undefined): Command => ({ do: 'setField', file, ...(step === undefined ? { path: at } : { step, path: at.slice(stepDepth) }), ...(value !== undefined && { value }) })
  const onSet = (at: StepPath, value: Json | undefined, label: string) => {
    const own = at.slice(path.length)
    const set = commandFor(at, value)
    // Nothing takes a final action back, so that is no second question
    const follows = part === 'actions' && own.join('.') === 'effect' && value === 'final' ? [{ do: 'setField' as const, file, path: ['undo'], value: null }] : followsOf(files, systems, { part, file }, at, value).map((one) => ({ do: 'setField' as const, file, ...one }))
    const done = run([set, ...follows], t(value === undefined ? 'studio.edit.did.taken' : 'studio.edit.did.changed', { field: label, title }))
    if (done && own.length === 1 && own[0] === (part === 'skills' ? 'name' : 'id') && typeof value === 'string') onRenamed(value)
    return done !== null
  }
  const agent = part === 'agents' && path.length === 0 ? (lookAt(files, file)?.value as { calculate?: Json; workbench?: Json; write_files?: Json; languages?: Json; sources?: Json; skills?: Json; always_read?: Json } | null | undefined) : undefined
  const [calculates, writes] = [agent?.calculate, agent?.write_files]
  /** The step that this form is about, when it starts an agent. */
  const starts = part === 'workflows' && path.length > 0 && isStarting(field) ? (field.value as { agent?: Json; sources?: Json }) : undefined
  const ofAgent = typeof starts?.agent === 'string' ? (lookAt(files, filePath('agents', starts.agent))?.value as { sources?: Json } | null | undefined)?.sources : undefined
  const sources = (agent ?? starts)?.sources
  // The two lists of its texts are one row, unless somebody has written something else there by hand
  const texts = agent && (groupsOn.has('lib') || agent.always_read !== undefined) ? textsKnown(agent) : null
  const web = agent ? webToolsOf(files, partOfPath(file)!.id!) : null
  const git = agent ? gitToolsOf(files, partOfPath(file)!.id!) : null
  /** Places in the list of the tools for which a switch stands. */
  const switched = new Set([...(web ? Object.values(web).flatMap(({ has }) => has) : []), ...(git?.has ?? [])].map(({ index }) => index))
  const hasOwnRow = (at: StepPath) => (part === 'agents' && ((at.length === 1 && (at[0] === 'calculate' || at[0] === 'workbench' || at[0] === 'write_files' || at[0] === 'languages' || at[0] === 'sources' || (texts !== null && (at[0] === 'skills' || at[0] === 'always_read')))) || (at.length === 2 && ((at[0] === 'tools' && switched.has(Number(at[1]))) || (at[0] === 'chat' && at[1] === 'public'))))) || (part === 'tests' && at.join('.') === 'expect.alike') || (starts !== undefined && at.length === path.length + 1 && at.at(-1) === 'sources')
  /** Among the tools of an agent, where nobody has to look for it. */
  const calculateRow = () => (
    <CalculateRow value={calculates} disabled={isLocked} problem={problems.get('calculate') ?? null} onSet={(value) => void onSet(['calculate'], value, t('studio.edit.calculate'))}>
      <ThingForm editing={editing} file={file} path={CALCULATE} title={t('studio.edit.calculate')} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} opened={LIMITS} />
    </CalculateRow>
  )
  const workbenchRow = () => (
    <WorkbenchRow value={agent?.workbench} disabled={isLocked} problem={problems.get('workbench') ?? null} onSet={(value) => void onSet(['workbench'], value, t('studio.edit.workbench'))}>
      <ThingForm editing={editing} file={file} path={WORKBENCH} title={t('studio.edit.workbench')} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} opened={OF_WORKBENCH} />
    </WorkbenchRow>
  )
  const writesRow = () => (
    <WriteFilesRow value={writes} disabled={isLocked} problem={problems.get('write_files') ?? null} onSet={(value) => void onSet(['write_files'], value, t('studio.edit.writes'))}>
      <ThingForm editing={editing} file={file} path={WRITE_FILES} title={t('studio.edit.writes')} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} opened={WRITTEN} />
    </WriteFilesRow>
  )
  const webRows = () => web && (
    <WebRows editing={editing} file={file} title={title} now={web} onOpen={(read) => onOpen('reads', read)}>
      {(connection) => (
        <ThingForm
          editing={editing} file={filePath('connections')} path={['connections', connection]} title={titleOfThing(files, { part: 'connections', id: connection })} opened={SITES} isHidden={isNotSites}
          onOpen={onOpen} onNew={onNew} onRenamed={onRenamed}
        />
      )}
    </WebRows>
  )
  const gitRow = () => git && ((groupsOn.has('sbx') && groupsOn.has('cnx')) || git.isOn) && (
    <GitRow editing={editing} file={file} title={title} now={git} onOpen={(action) => onOpen('actions', action)}>
      {(action) => <ThingForm editing={editing} file={filePath('actions', action)} path={APPROVAL} title={titleOfThing(files, { part: 'actions', id: action })} opened={WHO} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} />}
    </GitRow>
  )
  const sourcesAt = [...path, 'sources']
  // Nothing else beside the switch says that it has nothing to do here
  const sourcesHint = findings.find((one) => one.code === 'NO_SENTENCES_TO_HOLD' && one.file === file && one.path.join('.') === sourcesAt.join('.'))?.message ?? null
  const sourcesRow = () => (groupsOn.has('saf') || sources !== undefined || ofAgent !== undefined) && (
    <SourcesRow value={sources} ofAgent={ofAgent} disabled={isLocked} problem={problems.get(sourcesAt.join('.')) ?? null} hint={sourcesHint} onSet={(value) => void onSet(sourcesAt, value, t('studio.edit.sources'))}>
      <ThingForm editing={editing} file={file} path={sourcesAt} step={step} stepDepth={stepDepth} title={t('studio.edit.sources')} isHidden={hasNoShare(sources) ? isSwitchOrShare : isSwitch} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} opened={ENOUGH} />
    </SourcesRow>
  )
  const aboutLanguages = findings.filter((one) => one.file === file && one.path[0] === 'languages' && !ABOUT_RIGHTS.has(one.code))
  const languagesRow = () => agent && (groupsOn.has('saf') || agent.languages !== undefined) && (
    <LanguagesRow value={agent.languages} disabled={isLocked} problem={aboutLanguages.find(isError)?.message ?? null} hint={aboutLanguages[0]?.message ?? null} onSet={(value) => void onSet(['languages'], value, t('studio.edit.languages'))} />
  )
  const textsRow = () => texts && (
    <TextsRow
      model={editing.model} known={texts} disabled={isLocked} problemAt={(at) => problems.get(at) ?? null} onOpen={(name) => onOpen('skills', name)} onNew={(use) => onNew('skills', use)}
      onChange={(changed, words) => run((['always_read', 'skills'] as const).flatMap((list) => (changed[list] === null ? [] : [commandFor([list], changed[list] && [...changed[list]])])), words) !== null}
    />
  )
  const test = part === 'tests' && path.length === 0 ? (lookAt(files, file)?.value as Partial<PackageTest> | null | undefined) : undefined
  const alike = test?.expect?.alike as Json | undefined
  // Every mistake in it shows beside the switch: its own fields are open only when somebody opens them
  const aboutGroups = findings.filter((one) => one.file === file && one.path[0] === 'expect' && one.path[1] === 'alike' && !ABOUT_RIGHTS.has(one.code))
  const groupsRow = () => (groupsOn.has('saf') || alike !== undefined) && (
    <GroupsRow
      value={alike} tests={editing.model.tests} test={test!} disabled={isLocked} problem={aboutGroups.find(isError)?.message ?? null} hint={aboutGroups[0]?.message ?? null}
      onSet={(value, below = []) => void onSet([...ALIKE, ...below], value, t('studio.edit.groups'))}
      formOfGroups={(index, name) => <ThingForm editing={editing} file={file} path={[...ALIKE, 'compare', index]} title={name} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} />}
    >
      <ThingForm editing={editing} file={file} path={ALIKE} title={t('studio.edit.groups')} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} first={ALIKE_FIRST} opened={ALIKE_OPENED} isHidden={isCompared} />
    </GroupsRow>
  )
  const visitorsRow = () => agent && (groupsOn.has('cht') || publicIn(agent) !== undefined) && (
    <VisitorsRow
      id={partOfPath(file)!.id!} title={title} agent={agent} files={files} model={editing.model} disabled={isLocked} findings={findings.filter((one) => one.file === file && !ABOUT_RIGHTS.has(one.code))}
      onRun={(commands, changed) => void run(commands, t('studio.edit.did.changed', { field: changed, title }))}
    >
      <ThingForm editing={editing} file={file} path={PUBLIC} title={t('studio.edit.visitors')} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} first={OF_WINDOW} opened={OF_WINDOW} isHidden={isToolsOfPublic} />
    </VisitorsRow>
  )
  /** Below the texts that an agent knows, and among its tools while it knows none. */
  const knowsTexts = texts === null && Array.isArray(agent?.skills)
  const rowsBelow = (at: StepPath): ReactNode => {
    const place = at.length === path.length + 1 ? at.at(-1) : undefined
    if (starts) return place === 'agent' && sourcesRow()
    if (test) return place === 'expect' && groupsRow()
    if (!agent) return null
    if (place === 'skills') return knowsTexts && <>{sourcesRow()}{languagesRow()}</>
    return place === 'tools' && <>{webRows()}{(groupsOn.has('sbx') || calculates !== undefined) && calculateRow()}{(groupsOn.has('sbx') || agent.workbench !== undefined) && workbenchRow()}{gitRow()}{(groupsOn.has('fil') || writes !== undefined) && writesRow()}{textsRow()}{!knowsTexts && <>{sourcesRow()}{languagesRow()}</>}{visitorsRow()}</>
  }
  /** What writes a file has a template or a text with places, and below it stands what they need. */
  const writesFile = (at: StepPath, one: FormField) => one.value !== undefined && ((part === 'workflows' && field.input.kind === 'group' && at.length === path.length + 1 && isWriting(field) && ['template', 'content', 'blocks'].includes(String(at.at(-1)))) || (part === 'agents' && at.length === 4 && at[0] === 'write_files' && at.at(-1) === 'template'))
  const placesBelow = (at: StepPath) => {
    const holder = at.slice(0, -1)
    return (
      <Suspense fallback={null}>
        <TemplatePlaces
          files={files} file={file} path={holder} systems={systems} groupsOn={groupsOn} titles={titles ?? NO_TITLES} disabled={isLocked}
          onFill={(values) => void run(Object.entries(values).map(([name, value]) => commandFor([...holder, 'with', name], value)), t('studio.edit.did.changed', { field: Object.keys(values).join(', '), title }))}
          onReplace={(name, words) => void run({ do: 'setField', file: filePath('templates', name), path: [], value: words }, t('studio.edit.did.replaced', { title: name }))}
        />
      </Suspense>
    )
  }
  /** Of the whole file: that of "Write a file" says nothing about which agent it is. */
  const ownTitle = (): string => {
    const said = part === 'agents' ? (lookAt(files, file)?.value as { title?: Json } | null | undefined)?.title : title
    return typeof said === 'string' && said !== '' ? said : title
  }
  const onNewFor = (made: PartName, use: (id: string) => void, at: StepPath, kindOfNew?: string) =>
    onNew(made, use, made === 'templates' ? { file, path: at.slice(0, -1), title: ownTitle(), set: (name, value) => commandFor([...at.slice(0, -1), name], value) } : undefined, kindOfNew)
  return (
    <FieldForm
      field={field} title={title} files={files} file={file} part={part} titles={titles} groupsOn={groupsOn} systems={systems} disabled={isLocked} first={first} last={[...last, 'id']} opened={kind === undefined ? opened : [...(opened ?? []), ...fieldOfKind(kind)]} onSet={onSet} onOpen={onOpen} onNew={onNewFor} asksWay={asksWay}
      isHidden={(at, one) => (isHidden?.(at, one) ?? false) || hasOwnRow(at) || (one.value === undefined && kind !== undefined && isOfOtherKind(at.at(-1), kind))}
      below={(at, one) => (writesFile(at, one) ? placesBelow(at) : rowsBelow(at) || (one.value !== undefined && groupsOn.has('flw') && at.at(-1) === 'mail' && isAboutMail(part, at, path) && <MailPreview model={editing.model} file={file} path={at} />))}
      offers={systems && ((one, label, set) => <ChooseFrom company={company} files={files} file={file} path={one.path} systems={systems} value={one.value as Json | undefined} label={label} onSet={set} />)}
      problemAt={(at) => (at.length > path.length && !isJustGiven(at) ? (problems.get(at.join('.')) ?? null) : null)}
    />
  )
}
