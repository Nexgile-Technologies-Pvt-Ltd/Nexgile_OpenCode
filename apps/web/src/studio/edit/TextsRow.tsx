/**
 * "Texts it knows" of an agent (LIB-3, docs/agents/shared-texts.md): each one with whether the model reads it always, and at which place, or opens it
 * when it needs it; and how much room those that it always reads take in each call.
 */
import { useEffect, useId, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { standingOf } from '@nexgile/agent-spec/always-read'
import { PACKAGE_LIMITS, type AgentPackage } from '@nexgile/agent-spec/schema'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { X } from 'lucide-react'
import { formatNumber } from '../../format'
import { FOCUS, LINK } from '../changes/parts'
import { CONTROL } from '../form/inputs'
import { placed, roomTaken, type Changed, type TextsKnown, titlesOfTexts } from './texts-known'

export interface TextsRowProps {
  model: Pick<AgentPackage, 'skills' | 'skillFiles'>
  known: TextsKnown
  disabled: boolean
  /** The first sentence of the check about a place, such as `always_read` or `skills.2`. */
  problemAt(place: string): string | null
  /** `words`: what was done. */
  onChange(changed: Changed, words: string): boolean
  onOpen(name: string): void
  /** Makes a new one: `use` puts it in. */
  onNew(use: (name: string) => void): void
}

const NEW = '\u0000new'

export function TextsRow({ model, known, disabled, problemAt, onChange, onOpen, onNew }: TextsRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const { always, opened } = known
  const names = useMemo(() => [...always, ...opened.filter((name) => !always.includes(name))], [always, opened])
  const all = useMemo(() => Object.keys(model.skills), [model])
  const others = useMemo(() => all.filter((name) => !names.includes(name)), [all, names])
  const titles = useMemo(() => titlesOfTexts(model, [...names, ...others]), [model, names, others])
  const room = useMemo(() => (always.length === 0 ? null : roomTaken(model, always)), [model, always])
  const titleOf = (name: string) => titles.get(name) ?? name
  /** The row that was moved keeps the focus, so that the next press is about the same one. */
  const moved = useRef<string | null>(null)
  useEffect(() => {
    if (moved.current === null) return
    root.current?.querySelector<HTMLElement>(`[data-text-known="${CSS.escape(moved.current)}"] select`)?.focus()
    moved.current = null
  })
  const wordOf = (place: number | 'opened'): string => (place === 'opened' ? t('studio.edit.texts.whenNeeded') : t('studio.edit.texts.always', { place: t(`studio.edit.texts.place.${place + 1}`) }))
  const put = (name: string, to: number | 'opened') => {
    if (onChange(placed(known, name, to), t('studio.edit.texts.did', { name: titleOf(name), how: wordOf(to) }))) moved.current = name
  }
  const take = (name: string) => {
    if (onChange(placed(known, name, 'none'), t('studio.edit.texts.did.taken', { name: titleOf(name) }))) focusSoon(() => (isFocusLost() ? [...(root.current?.querySelectorAll<HTMLElement>('select') ?? [])].at(-1) : null))
  }
  const standing = room && standingOf(room)
  const isFull = always.length >= PACKAGE_LIMITS.alwaysRead
  return (
    <div ref={root} role="group" aria-labelledby={`${id}-name`} className="flex min-w-0 flex-col gap-2 border-t border-border pt-2" data-texts-known={names.length}>
      <p id={`${id}-name`} className="text-label-sm font-medium">{t('studio.edit.texts')}</p>
      {names.length === 0 && <p className="text-label-sm text-secondary">{t(all.length === 0 ? 'studio.edit.texts.none' : 'studio.edit.texts.noneYet')}</p>}
      {names.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {names.map((name) => {
            const at = always.indexOf(name)
            const place = at < 0 ? `skills.${opened.indexOf(name)}` : `always_read.${at}`
            const problem = problemAt(place) ?? (at >= 0 && opened.includes(name) ? problemAt(`skills.${opened.indexOf(name)}`) : null)
            // one more place than there are, for a text that is not among them yet
            const places = at >= 0 ? always.length : isFull ? 0 : always.length + 1
            return (
              <li key={name} className="flex min-w-0 flex-col gap-1 py-1.5" data-text-known={name} data-text-read={at < 0 ? 'opened' : at + 1}>
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <div className="min-w-0 flex-1 basis-40">
                    {all.includes(name)
                      ? <button type="button" dir="auto" onClick={() => onOpen(name)} className={`${LINK} min-h-6 max-w-full text-start wrap-anywhere`}>{titleOf(name)}</button>
                      : <span dir="auto" className="wrap-anywhere">{t('studio.form.missing', { name })}</span>}
                  </div>
                  <div className="flex min-w-0 flex-1 basis-40 items-center gap-1">
                    <select
                      value={at < 0 ? 'opened' : String(at)} disabled={disabled} className={`${CONTROL} min-h-8 flex-1`}
                      aria-label={t('studio.edit.texts.when', { name: titleOf(name) })} aria-invalid={problem !== null || undefined} aria-describedby={problem === null ? undefined : `${id}-${name}-problem`}
                      onChange={({ target: { value } }) => put(name, value === 'opened' ? 'opened' : Number(value))}
                    >
                      {Array.from({ length: places }, (_, index) => <option key={index} value={index}>{wordOf(index)}</option>)}
                      <option value="opened">{wordOf('opened')}</option>
                    </select>
                    {!disabled && (
                      <button type="button" aria-label={t('studio.form.takeEntry', { name: titleOf(name) })} title={t('studio.form.takeEntry', { name: titleOf(name) })} onClick={() => take(name)} className={`grid size-7 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover ${FOCUS}`} data-text-take="">
                        <X aria-hidden="true" className="size-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {problem && <p id={`${id}-${name}-problem`} dir="auto" className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {room && standing && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-texts-room={standing} data-texts-tokens={room.tokens}>
          <p className="text-secondary">{t('studio.edit.texts.room', { tokens: formatNumber(room.tokens), characters: formatNumber(room.characters), most: formatNumber(PACKAGE_LIMITS.alwaysReadText) })}</p>
          {standing === 'much' && <p className="text-[color:var(--warning-text)]">{t('studio.edit.texts.much')}</p>}
        </div>
      )}
      {problemAt('always_read') && <p dir="auto" className="text-label-sm text-destructive wrap-anywhere">{problemAt('always_read')}</p>}
      {problemAt('skills') && <p dir="auto" className="text-label-sm text-destructive wrap-anywhere">{problemAt('skills')}</p>}
      {!disabled && (
        <select
          value="" aria-label={t('studio.edit.texts.add.label')} className={`${CONTROL} min-h-8`} data-text-add=""
          onChange={({ target: { value } }) => { if (value === NEW) onNew((name) => put(name, 'opened')); else if (value !== '') put(value, 'opened') }}
        >
          <option value="" disabled>{t('studio.edit.texts.add')}</option>
          {others.map((name) => <option key={name} value={name}>{titleOf(name)}</option>)}
          <option value={NEW}>{t('studio.edit.texts.new')}</option>
        </select>
      )}
    </div>
  )
}
