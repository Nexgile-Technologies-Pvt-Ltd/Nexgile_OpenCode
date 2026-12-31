/** The own values of a program that judges (EVA-5): what each project can set for itself without touching the program. The program gets each one under its name. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { PACKAGE_LIMITS as P, type JudgeValue, type JudgeValues } from '@nexgile/agent-spec/schema'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { FOCUS } from '../changes/parts'
import { Lines } from './Lines'
import { FIELD, LABEL, Labelled } from './parts'
import { FIRST_VALUE, firstLine, kindOfValue, nameProblem, numberOf, usesName, VALUE_KINDS, type CodeDraft, type ValueKind } from './program-draft'

const SMALL = `grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:opacity-40 ${FOCUS}`

interface ProgramValuesProps {
  code: CodeDraft['code']
  /** The program as it stands on the page. */
  text: string
  disabled: boolean
  problemAt(path: string): string | undefined
  /** Undefined: it goes. */
  onChange(name: string, value: JudgeValue | undefined): void
}

export function ProgramValues({ code, text, disabled, problemAt, onChange }: ProgramValuesProps) {
  const { t } = useTranslation()
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const values: JudgeValues = code.values ?? {}
  const names = Object.keys(values)
  const [isAdding, setAdding] = useState(false)
  // What was added or taken away moves the focus, once the list is drawn
  const [wanted, setWanted] = useState<string | null>(null)
  useEffect(() => {
    if (wanted === null) return
    const place = wanted === '' ? root.current?.querySelector<HTMLElement>('[data-add-value]') : root.current?.querySelector<HTMLElement>(`[data-value="${wanted}"] :is(input, select)`)
    place?.focus()
    setWanted(null)
  }, [wanted])
  const unused = names.filter((name) => !usesName(text, name))
  if (disabled && names.length === 0) return null
  return (
    <div ref={root} role="group" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3" data-program-values={names.length}>
      <div className="min-w-0">
        <h4 id={`${id}-title`} className="font-medium">{t('studio.judges.code.values')}</h4>
        <p className="text-label-sm text-secondary">{t('studio.judges.program.value.about')}</p>
      </div>
      {names.map((name) => (
        <Value key={name} name={name} value={values[name]!} disabled={disabled} problem={problemAt(`code.values.${name}`)} onChange={(value) => onChange(name, value)} onAway={() => { onChange(name, undefined); setWanted('') }} />
      ))}
      {unused.length > 0 && (
        <p className="text-label-sm wrap-anywhere" data-unused-values={unused.length}>
          {t('studio.judges.program.value.unused', { count: unused.length, names: unused.join(', ') })} <code dir="ltr" className="font-mono text-[0.75rem]">{firstLine(code.language, names)}</code>
        </p>
      )}
      {!disabled && !isAdding && names.length < P.judgeValues && (
        <button type="button" onClick={() => setAdding(true)} className={`inline-flex min-h-8 w-fit items-center gap-1 rounded-md px-2 text-label-sm font-medium text-accent hover:bg-fill-hover ${FOCUS}`} data-add-value="">
          <Plus aria-hidden="true" className="size-4" />{t('studio.judges.program.value.add')}
        </button>
      )}
      {isAdding && <NewValue taken={names} onClose={() => { setAdding(false); setWanted('') }} onAdd={(name, kind) => { onChange(name, FIRST_VALUE[kind]); setAdding(false); setWanted(name) }} />}
    </div>
  )
}

function Value({ name, value, disabled, problem, onChange, onAway }: { name: string; value: JudgeValue; disabled: boolean; problem: string | undefined; onChange(value: JudgeValue): void; onAway(): void }) {
  const { t } = useTranslation()
  const id = useId()
  // It stays what it was when somebody has typed the half of a number
  const [kind] = useState(() => kindOfValue(value))
  const away = !disabled && <button type="button" onClick={onAway} aria-label={t('studio.judges.form.takeAway', { what: name })} className={SMALL} data-value-away=""><X aria-hidden="true" className="size-4" /></button>
  return (
    <div className={`flex min-w-0 gap-1.5 ${kind === 'list' || problem ? 'items-start' : 'items-end'}`} data-value={name} data-value-kind={kind}>
      <div className={`min-w-0 flex-1 ${kind === 'list' ? '' : 'sm:max-w-64'}`}>
        {kind === 'list' ? (
          <Lines
            name={name} label={name} hint={t('studio.judges.program.value.listHint')} addWords={t('studio.judges.program.value.addWord')} nameOf={(number) => t('studio.judges.program.value.word', { name, number })}
            value={Array.isArray(value) ? value : []} most={P.judgeWords} least={0} maxLength={P.judgeLine} problem={problem} disabled={disabled} onChange={onChange}
          />
        ) : kind === 'yes_no' ? (
          <Labelled id={id} label={name}>
            <select id={id} value={String(value)} disabled={disabled} onChange={(event) => onChange(event.target.value === 'true')} className={`${FIELD} h-9 w-full`}>
              <option value="true">{t('studio.changes.value.yes')}</option>
              <option value="false">{t('studio.changes.value.no')}</option>
            </select>
          </Labelled>
        ) : (
          <TextField
            id={id} label={name} value={String(value)} maxLength={P.judgeLine} dir="auto" autoComplete="off" spellCheck={false} disabled={disabled} error={problem ?? null} className="w-full"
            inputMode={kind === 'number' ? 'decimal' : undefined} onChange={(event) => onChange(kind === 'number' ? numberOf(event.target.value) : event.target.value)}
          />
        )}
      </div>
      {away}
    </div>
  )
}

function NewValue({ taken, onAdd, onClose }: { taken: readonly string[]; onAdd(name: string, kind: ValueKind): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ValueKind>('text')
  const [isSent, setSent] = useState(false)
  const problem = isSent ? nameProblem(name.trim(), taken) : null
  useEffect(() => field.current?.focus(), [])
  const add = () => {
    setSent(true)
    if (nameProblem(name.trim(), taken) === null) onAdd(name.trim(), kind)
    else field.current?.focus()
  }
  return (
    <div
      role="group" aria-label={t('studio.judges.program.value.add')} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3" data-new-value=""
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() }
        if (event.key === 'Enter' && event.target === field.current) { event.preventDefault(); add() }
      }}
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <TextField
          ref={field} id={`${id}-name`} label={t('studio.judges.program.value.name')} hint={t('studio.judges.program.value.nameHint')} value={name} maxLength={P.fieldName} dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false}
          error={problem && t(problem)} onChange={(event) => setName(event.target.value)}
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-kind`} className={LABEL}>{t('studio.judges.program.value.kind')}</label>
          <select id={`${id}-kind`} value={kind} onChange={(event) => setKind(event.target.value as ValueKind)} className={`${FIELD} h-9 w-full`}>
            {VALUE_KINDS.map((one) => <option key={one} value={one}>{t(`studio.judges.program.value.kinds.${one}`)}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <SecondaryButton type="button" onClick={add} data-value-add="">{t('studio.judges.program.value.addIt')}</SecondaryButton>
        <SecondaryButton type="button" onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
      </div>
    </div>
  )
}
