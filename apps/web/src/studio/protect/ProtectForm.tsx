/**
 * What a step `protect` does, in three choices, and what agents may read of something that it opens (STP-1, docs/agents/protect.md). Below them it can be
 * tried, there and back, with keys that are made up. The rest of the fields stand in the form of the step.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Plus } from 'lucide-react'
import type { StepAt } from '@nexgile/agent-spec/edit'
import { changeProtect, protectAt, readAgain } from '@nexgile/agent-spec/forms'
import { PROTECT_DOES, PROTECT_WAYS, type ProtectDoes, type ProtectWay, waysFor } from '@nexgile/agent-spec/protect'
import type { Json } from '@nexgile/agent-spec/schema'
import { isError, type PictureStep } from '@nexgile/agent-picture'
import { FOCUS } from '../changes/parts'
import { PANEL_BUTTON, PANEL_LABEL } from '../edit/panel'
import type { Editing } from '../edit/use-editing'
import { CONTROL, TextInput } from '../form/inputs'
import { choiceWord } from '../form/labels'
import { Missing } from '../reshape/parts'
import { type Fields, keysKnown } from './protect'
import { TryProtect } from './TryProtect'

export interface ProtectFormProps {
  editing: Editing
  step: PictureStep
  at: StepAt
  /** The file of the workflow. */
  path: string
  title: string
}

const OTHER = '\u0000other'

export function ProtectForm({ editing, step, at, path, title }: ProtectFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { files, findings, model, run, isLocked } = editing
  const place = step.path.join('.')
  // The path is a new list each time the page is drawn
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const here = useMemo(() => protectAt(files, path, step.path), [files, path, place])
  const [asksKey, setAsksKey] = useState(false)
  const now = step.value as Fields
  const key = typeof now.key === 'string' ? now.key : ''
  const keys = useMemo(() => (here ? keysKnown(model, here, key || null) : []), [model, here, key])
  if (!here) return null
  /** Nothing is chosen yet: the word beside the name says it, as in the rest of the form, and nobody is told off for a step that is a second old. */
  const isOpen = (name: string) => now[name] === undefined
  const problemOf = (name: string) => isOpen(name) ? undefined : findings.find((one) => one.file === path && isError(one) && one.path.length > step.path.length && step.path.every((part, index) => one.path[index] === part) && one.path[step.path.length] === name)?.message
  const set = (change: Readonly<Record<string, Json | undefined>>, field: string) =>
    run(Object.entries(change).map(([name, value]) => ({ do: 'setField' as const, file: path, step: at, path: [name], ...(value !== undefined && { value }) })), t('studio.edit.did.changed', { field, title }))
  const words = (name: string, value: unknown) => choiceWord(t, 'workflows', ['steps', 0, name], value)
  const says = (name: string) => problemOf(name) && <p id={`${id}-${name}-wrong`} className="text-label-sm text-destructive wrap-anywhere">{problemOf(name)}</p>
  const describes = (name: string) => ({ 'aria-invalid': problemOf(name) !== undefined || undefined, 'aria-describedby': isOpen(name) ? `${id}-${name}-open` : problemOf(name) === undefined ? undefined : `${id}-${name}-wrong` })
  const nameOf = (name: 'do' | 'way' | 'key') => (
    <div className="flex min-w-0 items-center gap-1">
      <label htmlFor={`${id}-${name}`} className={PANEL_LABEL}>{t(`studio.form.label.protect_${name}`)}</label>
      {isOpen(name) && <Missing id={`${id}-${name}-open`} isAsked={false} />}
    </div>
  )
  const isTyped = asksKey || (keys.length === 0)
  const takeKey = (value: string) => {
    if (value !== key) set({ key: value || undefined }, t('studio.form.label.protect_key'))
    setAsksKey(false)
  }
  return (
    <section aria-label={t('studio.protect.label')} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-3" data-protect-form={here.do ?? ''}>
      <div className="flex min-w-0 flex-wrap gap-3">
        <div className="flex min-w-0 grow basis-32 flex-col gap-1">
          {nameOf('do')}
          <select
            id={`${id}-do`} value={here.do ?? ''} disabled={isLocked} className={`${CONTROL} min-h-9`} data-protect-do="" {...describes('do')}
            onChange={({ target: { value } }) => void set(changeProtect(now, { do: value as ProtectDoes }), t('studio.form.label.protect_do'))}
          >
            {here.do === null && <option value="" disabled>{t('studio.form.choose')}</option>}
            {PROTECT_DOES.map((one) => <option key={one} value={one}>{words('do', one)}</option>)}
          </select>
          {says('do')}
        </div>
        <div className="flex min-w-0 grow-[2] basis-80 flex-col gap-1">
          {nameOf('way')}
          <select
            id={`${id}-way`} value={here.way ?? ''} disabled={isLocked} className={`${CONTROL} select-long-label min-h-9`} data-protect-way="" {...describes('way')}
            onChange={({ target: { value } }) => void set(changeProtect(now, { way: value as ProtectWay }), t('studio.form.label.protect_way'))}
          >
            {here.way === null && <option value="" disabled>{typeof now.way === 'string' && now.way !== '' ? now.way : t('studio.form.choose')}</option>}
            {PROTECT_WAYS.filter((one) => one === here.way || here.do === null || waysFor(here.do).includes(one)).map((one) => <option key={one} value={one}>{words('way', one)}</option>)}
          </select>
          {says('way')}
        </div>
        <div className="flex min-w-0 grow basis-32 flex-col gap-1">
          {nameOf('key')}
          {!isTyped && (
            <select
              id={`${id}-key`} value={key} disabled={isLocked} className={`${CONTROL} min-h-9`} data-protect-key="" {...describes('key')}
              onChange={({ target: { value } }) => (value === OTHER ? setAsksKey(true) : takeKey(value))}
            >
              {key === '' && <option value="" disabled>{t('studio.form.choose')}</option>}
              {keys.map((one) => <option key={one} value={one}>{one}</option>)}
              <option value={OTHER}>{t('studio.protect.key.other')}</option>
            </select>
          )}
          {isTyped && (
            <div className="flex min-w-0 flex-col gap-1" data-protect-new-key="">
              <TextInput
                id={`${id}-key`} value={asksKey ? '' : key} form="id" example="north-pgp" disabled={isLocked} isWrong={problemOf('key') !== undefined} describedBy={[`${id}-key-about`, describes('key')['aria-describedby']].filter(Boolean).join(' ')}
                onCommit={(value) => takeKey(value)}
              />
              {asksKey && <button type="button" onClick={() => setAsksKey(false)} className={`${PANEL_BUTTON} self-start`}>{t('studio.protect.key.list')}</button>}
            </div>
          )}
          {says('key')}
        </div>
      </div>
      <p id={`${id}-key-about`} className="text-label-sm text-secondary">{t('studio.protect.key.about')}</p>
      {here.do === 'decrypt' && <MayRead here={here} disabled={isLocked} problem={problemOf('agents_may_read')} onSet={(value) => void set({ agents_may_read: value }, t('studio.form.label.protect_agents_may_read'))} />}
      <TryProtect key={String(step.id)} editing={editing} step={now} here={here} />
    </section>
  )
}

const CHIP = `inline-flex min-h-7 max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5 text-label-sm disabled:opacity-60 ${FOCUS}`
const CHOSEN = 'border-transparent bg-accent/10 font-medium text-accent hover:bg-accent/20'
const OPEN = 'border-border bg-background hover:bg-fill-hover'

function MayRead({ here, disabled, problem, onSet }: { here: NonNullable<ReturnType<typeof protectAt>>; disabled: boolean; problem: string | undefined; onSet(value: true | string[] | undefined): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [column, setColumn] = useState('')
  const { fields, mayReadAll, isFile } = here
  const chip = (path: string | null, label: string, isOn: boolean) => (
    <button
      key={path ?? OTHER} type="button" aria-pressed={isOn} disabled={disabled} title={path !== null && path !== label ? path : undefined} onClick={() => onSet(readAgain(here, path))}
      className={`${CHIP} ${isOn ? CHOSEN : OPEN}`} data-may-read={path ?? '*'}
    >
      <span dir="auto" className="min-w-0 wrap-anywhere">{label}</span>{isOn && <Check aria-hidden="true" className="size-3.5 shrink-0" />}
    </button>
  )
  const add = () => {
    const name = column.trim()
    setColumn('')
    if (name !== '' && !fields.some(({ path }) => path === name)) onSet([...fields.filter(({ mayRead }) => mayRead).map(({ path }) => path), name])
  }
  return (
    <div role="group" aria-labelledby={`${id}-about`} aria-describedby={problem === undefined ? undefined : `${id}-wrong`} className="flex min-w-0 flex-col gap-2" data-protect-reads="">
      <p id={`${id}-about`} className="text-label-sm">{t('studio.protect.read.about')}</p>
      <div className="flex min-w-0 flex-wrap gap-1.5">
        {fields.map(({ path, title, mayRead }) => chip(path, title ?? path, mayRead))}
        {chip(null, t(fields.length > 0 ? 'studio.protect.read.all' : isFile ? 'studio.protect.read.wholeFile' : 'studio.protect.read.wholeText'), mayReadAll)}
      </div>
      {isFile && !mayReadAll && (
        <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); add() }}>
          <div className="flex min-w-40 flex-1 flex-col gap-1">
            <label htmlFor={`${id}-column`} className={PANEL_LABEL}>{t('studio.protect.read.column')}</label>
            <input id={`${id}-column`} type="text" value={column} maxLength={300} disabled={disabled} autoComplete="off" dir="auto" onChange={({ target: { value } }) => setColumn(value)} className={`${CONTROL} h-8`} data-protect-column="" />
          </div>
          <button type="submit" disabled={disabled} className={PANEL_BUTTON}><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.protect.read.add')}</button>
        </form>
      )}
      {problem !== undefined && <p id={`${id}-wrong`} className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
    </div>
  )
}
