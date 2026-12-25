/** The side page of anything else than a step: an agent, an action, a rule, a business system, the workflow itself. */
import { forwardRef, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import type { PartName, StepPath } from '@nexgile/agent-spec/schema'
import { ShellLink } from '../../shell/ShellLink'
import { ShowInCode } from '../canvas/in-code'
import { FindingLine } from '../canvas/Findings'
import { isError } from '../canvas/picture'
import { TextInput } from '../form/inputs'
import { Panel, PANEL_BUTTON, PANEL_LABEL } from './panel'
import { ThingForm } from './ThingForm'
import { partWord, placeOfThing, titleOfThing, valueOfThing, type Thing } from './things'
import type { Editing } from './use-editing'

export interface ThingPanelProps {
  editing: Editing
  thing: Thing
  back: { title: string; go(): void } | null
  /** Where an entry of the business map is approved. Null for everything else. */
  mapHref: string | null
  onClose(): void
  onOpen(part: PartName, id: string): void
  onNew(part: PartName, use: (id: string) => void): void
  onRemove(thing: Thing): void
  /** Another name in the files. */
  onRenamed(id: string): void
}

/** An entry of `connections.yaml` or `models.yaml` has its name outside of its fields. */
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

export const ThingPanel = forwardRef<HTMLHeadingElement, ThingPanelProps>(function ThingPanel({ editing, thing, back, mapHref, onClose, onOpen, onNew, onRemove, onRenamed }, heading) {
  const { t } = useTranslation()
  const { files, findings, isLocked } = editing
  const { file, path } = placeOfThing(thing)
  const title = titleOfThing(files, thing) || partWord(t, thing.part)
  const isThere = valueOfThing(files, thing) !== undefined || (path.length === 0 && files.has(file))
  const kind = partWord(t, thing.part)
  if (!isThere) return <Panel ref={heading} kind={kind} title={title} back={back} onClose={onClose} data-thing-missing={file}><p>{t('studio.edit.thing.gone', { title })}</p></Panel>
  const isEntry = path.length > 0
  const own = findings.filter((finding) => finding.file === file && isError(finding) && path.every((name, index) => finding.path[index] === name) && !(thing.part === 'workflows' && /^(steps|on_failure\.steps)\.\d/.test(finding.path.join('.'))))
  return (
    <Panel ref={heading} kind={kind} title={title} back={back} onClose={onClose} data-thing={`${thing.part}/${thing.id}`}>
      {thing.part !== 'manifest' && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <button type="button" disabled={isLocked} onClick={() => onRemove(thing)} className={PANEL_BUTTON} data-remove-thing=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('studio.edit.step.remove')}</button>
          {!isEntry && <ShowInCode file={file} line={1} />}
        </div>
      )}
      {own.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-destructive p-3" data-thing-findings={own.length}>
          <h4 className="text-label-sm font-medium text-destructive">{t('studio.canvas.toRepair')}</h4>
          <ul role="list" className="flex min-w-0 flex-col gap-2">{own.map((finding, index) => <li key={index} className="min-w-0"><FindingLine finding={finding} leadsToCode /></li>)}</ul>
        </div>
      )}
      {mapHref && (
        <p className="text-label-sm text-secondary" data-approval="">
          {t('studio.edit.thing.approval')} <ShellLink href={mapHref} className="text-accent underline underline-offset-2" data-to-map="">{t('studio.edit.thing.toMap')}</ShellLink>
        </p>
      )}
      <ThingForm key={`${thing.part}/${file}`} editing={editing} file={file} path={path} title={title} isHidden={mapHref ? isDecidedInMap : undefined} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} />
      {isEntry && <EntryName editing={editing} thing={thing} title={title} onRenamed={onRenamed} />}
    </Panel>
  )
})
