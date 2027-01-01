/** The side page of anything else than a step: an agent, an action, a rule, a business system, the workflow itself. */
import { forwardRef, Suspense, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Info, ListPlus, Trash2 } from 'lucide-react'
import { isScriptLanguage, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { isError } from '@nexgile/agent-picture'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { ShellLink } from '../../shell/ShellLink'
import { UseItLink } from '../programs/UseItLink'
import { ShowInCode } from '../canvas/in-code'
import { FindingLine } from '../canvas/Findings'
import { Repairs } from '../canvas/StepDetails'
import { TextInput } from '../form/inputs'
import { ScriptOfFile } from '../script/ScriptForm'
import { AllowIt, toolsOfAgent } from './AllowIt'
import { Panel, PANEL_BUTTON, PANEL_LABEL } from './panel'
import { PART_ICON } from './part-icons'
import { type OnNew, ThingForm } from './ThingForm'
import { partWord, placeOfThing, titleOfThing, valueOfThing, type Thing } from './things'
import type { Editing } from './use-editing'

const ProposeModel = lazyPart(() => import('../pick-model/ProposeModel'))
const TemplateOfFile = lazyPart(() => import('./TemplateOfFile').then(({ TemplateOfFile: template }) => ({ default: template })))

export interface ThingPanelProps {
  editing: Editing
  thing: Thing
  back: { title: string; go(): void } | null
  /** Where an entry of the business map is approved. Null for everything else. */
  mapHref: string | null
  onClose(): void
  onOpen(part: PartName, id: string): void
  onNew: OnNew
  onRemove(thing: Thing): void
  /** Opens the fields of the company, for what has a place for them. */
  onOwnFields: (() => void) | null
  /** Another name in the files. */
  onRenamed(id: string): void
}

/** An entry of `connections.yaml` or `models.yaml` has its name outside of its fields, and so have a script and a template. */
function EntryName({ editing: { run, isLocked }, thing: { part, id }, title, onRenamed }: Pick<ThingPanelProps, 'editing' | 'thing' | 'onRenamed'> & { title: string }) {
  const { t } = useTranslation()
  const field = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1" data-field="id">
      <label htmlFor={field} className={PANEL_LABEL}>{t('studio.canvas.row.id')}</label>
      <TextInput id={field} form="id" value={id} disabled={isLocked} onCommit={(to) => {
        const done = run({ do: 'renameThing', part, id, to }, t('studio.edit.did.changed', { field: t('studio.canvas.row.id'), title }))
        if (done) onRenamed(to)
        return done !== null
      }} />
    </div>
  )
}

/** A person decides these in the map, which does not read them from a file. */
const isDecidedInMap = (path: StepPath) => path.length === 1 && (path[0] === 'state' || path[0] === 'approved')

export const ThingPanel = forwardRef<HTMLHeadingElement, ThingPanelProps>(function ThingPanel({ editing, thing, back, mapHref, onClose, onOpen, onNew, onRemove, onOwnFields, onRenamed }, heading) {
  const { t } = useTranslation()
  const { files, findings, isLocked } = editing
  const { file, path } = placeOfThing(thing)
  const title = titleOfThing(files, thing) || partWord(t, thing.part)
  const isThere = valueOfThing(files, thing) !== undefined || (path.length === 0 && files.has(file))
  const Icon = PART_ICON[thing.part]
  const kind = <><Icon aria-hidden="true" className="size-4 shrink-0" />{partWord(t, thing.part)}</>
  if (!isThere) return <Panel ref={heading} stickyHeader kind={kind} title={title} back={back} onClose={onClose} data-thing-missing={file}><p>{t('studio.edit.thing.gone', { title })}</p></Panel>
  const isEntry = path.length > 0
  const isScript = isScriptLanguage(thing.part)
  const own = findings.filter((finding) => finding.file === file && isError(finding) && path.every((name, index) => finding.path[index] === name) && !(thing.part === 'workflows' && /^(steps|on_failure\.steps)\.\d/.test(finding.path.join('.'))))
  return (
    <Panel ref={heading} stickyHeader kind={kind} title={title} back={back} onClose={onClose} data-thing={`${thing.part}/${thing.id}`}>
      {thing.part !== 'manifest' && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {!isEntry && <ShowInCode file={file} line={1} buttonClass={PANEL_BUTTON} />}
          {thing.part === 'agents' && <UseItLink projectId={editing.project.id} kind="agent" id={thing.id} className={PANEL_BUTTON} />}
          {onOwnFields && <button type="button" disabled={isLocked} onClick={onOwnFields} className={PANEL_BUTTON} data-own-open=""><ListPlus aria-hidden="true" className="size-4 shrink-0" />{t('studio.ready.own.title')}</button>}
          <button type="button" disabled={isLocked} onClick={() => onRemove(thing)} className={`${PANEL_BUTTON} ms-auto text-destructive enabled:hover:bg-destructive/10`} data-remove-thing=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('studio.edit.step.remove')}</button>
        </div>
      )}
      {own.length > 0 && <Repairs count={own.length} data-thing-findings={own.length}>{own.map((finding, index) => <li key={index} className="min-w-0"><FindingLine finding={finding} leadsToCode /></li>)}</Repairs>}
      {thing.part === 'agents' && <AllowIt editing={editing} who={{ part: 'agents', id: thing.id }} tools={toolsOfAgent(files, thing.id)} />}
      {thing.part === 'agents' && editing.groupsOn.has('mdl') && (
        <Suspense fallback={null}><ProposeModel client={editing.client} projectId={editing.project.id} agent={thing.id} version={editing.project.version} /></Suspense>
      )}
      {mapHref && (
        <div className="flex min-w-0 items-start gap-2 rounded-lg border border-border bg-sunken p-3 text-label-sm" data-approval="">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
          <div className="flex min-w-0 flex-col items-start gap-1.5 wrap-anywhere">
            <p className="text-secondary">{t('studio.edit.thing.approval')}</p>
            <ShellLink href={mapHref} className="inline-flex items-center gap-1.5 rounded-sm font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent" data-to-map="">
              {t('studio.edit.thing.toMap')}<ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
            </ShellLink>
          </div>
        </div>
      )}
      {isScript ? <ScriptOfFile key={file} editing={editing} file={file} title={title} /> : thing.part === 'templates' ? <Suspense fallback={null}><TemplateOfFile key={file} editing={editing} name={thing.id} /></Suspense> : <ThingForm key={`${thing.part}/${file}`} editing={editing} file={file} path={path} title={title} isHidden={mapHref ? isDecidedInMap : undefined} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} />}
      {(isEntry || isScript || thing.part === 'templates') && <EntryName editing={editing} thing={thing} title={title} onRenamed={onRenamed} />}
    </Panel>
  )
})
