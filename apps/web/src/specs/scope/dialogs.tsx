/**
 * The dialogs of the Scope board (SCP-11): **Move to…**, which does with the keyboard what dragging does with a pointer;
 * **Change**, with everything that stands beside a requirement; and the project's settings, how many days a size stands
 * for and how much "must" is too much.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SCOPE_EFFORT_SIZES, SCOPE_LIMITS, type ScopeBoard, type ScopeImportance, type ScopeRequirement, type ScopeSettings, type SetScopeBody } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { describedBy, FIELD, Labelled, SELECT } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'
import { ChoiceList } from '../sources/SourceTarget'
import { changeOf, COLUMN_KEYS, columnOf, daysText, faultText, formOf, importanceOf, namesOf, parseDays, placesOf, rebaseForm, SCOPE_COLUMNS, scopeProblem, theirWords, titleWords, type RequirementForm, type ScopeColumnId } from './model'

/** How many of the requirements that match the search are shown at once. */
const NEEDS_SHOWN = 30

/** One request at a time; a change that came too late has the page read the board again. */
function useSave(onStale: () => void) {
  const { busy, problem, run } = useOneAction((error) => {
    const what = scopeProblem(error)
    if (what.stale) onStale()
    return what
  })
  return { busy, problem, save: (action: () => Promise<void>) => void run(action) }
}

function Buttons({ busy, label, onClose, disabled = false, name }: { busy: boolean; label: string; onClose(): void; disabled?: boolean; name: string }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={busy || disabled} aria-disabled={busy || disabled} data-scope-save={name}>{busy ? t('specs.scope.saving') : label}</PrimaryButton>
    </>
  )
}

export function MoveDialog({ requirement, name, onMove, onClose }: { requirement: ScopeRequirement; name: string; onMove(importance: ScopeImportance | null): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const now = columnOf(requirement.importance)
  const [to, setTo] = useState<ScopeColumnId>(now)
  return (
    <SettingsDialog
      name="scope-move"
      title={t('specs.scope.move.title', { name })}
      description={requirement.title ? <p className="wrap-anywhere" dir="auto">{titleWords(requirement.title)}</p> : undefined}
      onClose={onClose}
      onSubmit={() => {
        if (to !== now) onMove(importanceOf(to))
      }}
      actions={<Buttons busy={false} label={t('specs.scope.move.save')} onClose={onClose} disabled={to === now} name="move" />}
    >
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.scope.form.importance')}</legend>
        {SCOPE_COLUMNS.map((column) => (
          <label key={column} className="flex min-w-0 items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-column`} autoFocus={column === now} checked={to === column} onChange={() => setTo(column)} className="size-4 shrink-0 accent-accent-solid" data-scope-to={column} />
            {t(COLUMN_KEYS[column])}
            {column === now && <span className="text-foreground/70">{t('specs.scope.move.now')}</span>}
          </label>
        ))}
      </fieldset>
    </SettingsDialog>
  )
}

/** The requirements it needs: a list with **Remove**, and a search over the others of the board. */
function Needs({ board, own, needs, busy, onChange }: { board: ScopeBoard; own: string; needs: readonly string[]; busy: boolean; onChange(needs: string[]): void }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const names = namesOf(board, t)
  const full = (key: string) => {
    const { name, title, spec } = names.get(key) ?? { name: key.slice(key.indexOf(' ') + 1), title: '', spec: null }
    return { text: title ? `${name}: ${title}` : name, note: spec, name }
  }
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = board.requirements
    .filter((r) => r.key !== own && !needs.includes(r.key))
    .map((r) => {
      const { text, note } = full(r.key)
      return { id: r.key, text, note: note ?? '' }
    })
    .filter((c) => words.every((w) => `${c.text} ${c.note}`.toLowerCase().includes(w)))
  const isFull = needs.length >= SCOPE_LIMITS.needs
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
      <legend className="mb-1.5 text-label-sm font-medium">{t('specs.scope.form.needs')}</legend>
      <p className="text-label-sm text-foreground/70">{t('specs.scope.form.needsHint')}</p>
      {needs.length > 0 && (
        <ul ref={list} tabIndex={-1} className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.scope.form.needs')} data-scope-form-needs={needs.length}>
          {needs.map((key) => {
            const { text, note, name } = full(key)
            return (
              <li key={key} className="flex min-w-0 items-center justify-between gap-2 px-2 py-1.5 text-label-sm" data-scope-form-need={key}>
                <span className="flex min-w-0 flex-col">
                  <span className="wrap-anywhere" dir="auto">{text}</span>
                  {note && <span className="text-foreground/70 wrap-anywhere" dir="auto">{note}</span>}
                </span>
                <SecondaryButton
                  onClick={() => {
                    list.current?.focus()
                    onChange(needs.filter((k) => k !== key))
                  }}
                  aria-label={t('specs.scope.form.removeNeedOf', { name })}
                  data-scope-remove-need=""
                >
                  {t('specs.scope.form.removeNeed')}
                </SecondaryButton>
              </li>
            )
          })}
        </ul>
      )}
      {isFull ? (
        <p className="text-label-sm">{t('specs.scope.errors.manyNeeds', { max: SCOPE_LIMITS.needs })}</p>
      ) : (
        <ChoiceList
          name="scope-needs"
          searchLabel={t('specs.scope.form.findNeed')}
          listLabel={t('specs.scope.form.foundNeeds')}
          query={query}
          state={{ status: 'ready', items: found.slice(0, NEEDS_SHOWN), more: found.length > NEEDS_SHOWN, problem: null }}
          empty={t(query.trim() ? 'specs.scope.form.nothingFound' : 'specs.scope.form.noOthers')}
          fault={null}
          onQuery={setQuery}
          onChoose={(key) => {
            onChange([...needs, key])
            setQuery('')
          }}
          onRetry={() => {}}
        />
      )}
    </fieldset>
  )
}

export function ChangeDialog({ board, requirement, name, onSave, onStale, onClose }: { board: ScopeBoard; requirement: ScopeRequirement; name: string; onSave(body: SetScopeBody): Promise<void>; onStale(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  /** What the person saw: a newer board under the form does not change what is asked for. */
  const [seen, setSeen] = useState(requirement)
  const [form, setForm] = useState<RequirementForm>(() => formOf(requirement))
  const [tried, setTried] = useState(false)
  /** What somebody else wrote into a field that this person changed too. */
  const [theirs, setTheirs] = useState<ReturnType<typeof theirWords>>({})
  const { busy, problem, save } = useSave(onStale)
  // refused because somebody else was first: what they wrote is in the form now, beside this person's own changes
  const isRefused = problem?.stale === true
  useEffect(() => {
    if (!isRefused || requirement === seen) return
    // the board is read again after a refusal: what was said before it still counts
    const more = theirWords(form, seen, requirement, t, formatNumber)
    setTheirs((words) => ({ ...words, ...more }))
    setForm(rebaseForm(form, seen, requirement))
    setSeen(requirement)
  }, [isRefused, requirement, seen, form, t])
  const area = useRef<HTMLDivElement>(null)
  const set = (next: Partial<RequirementForm>) => setForm((f) => ({ ...f, ...next }))
  const { body, faults } = changeOf(seen, form, placesOf(board))
  const fault = (field: keyof typeof faults) => (faults[field] && (tried || field === 'saidBy') ? faultText(faults[field], t, formatNumber) : null)
  const { days } = board.settings
  const other = (field: keyof typeof theirs) => (theirs[field] === undefined ? null : t('specs.scope.form.theirs', { words: theirs[field] }))
  const saidHint = [t('specs.scope.form.saidByHint'), other('saidBy')].filter(Boolean).join(' ')
  return (
    <SettingsDialog
      name="scope-change"
      title={t('specs.scope.form.title', { name })}
      description={seen.title ? <p className="wrap-anywhere" dir="auto">{titleWords(seen.title)}</p> : undefined}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        const wrong = Object.keys(faults)[0]
        if (wrong) return area.current?.querySelector<HTMLElement>(`[data-scope-field="${wrong}"]`)?.focus()
        if (body) save(() => onSave(body))
        else onClose()
      }}
      actions={<Buttons busy={busy} label={t('specs.scope.form.save')} onClose={onClose} name="change" />}
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <Labelled id={`${id}-importance`} label={t('specs.scope.form.importance')} hint={other('importance')}>
            <select id={`${id}-importance`} {...describedBy(`${id}-importance`, { hint: other('importance') })} autoFocus className={SELECT} disabled={busy} value={columnOf(form.importance)} onChange={(event) => set({ importance: importanceOf(event.target.value as ScopeColumnId) })} data-scope-field="importance">
              {SCOPE_COLUMNS.map((c) => <option key={c} value={c}>{t(COLUMN_KEYS[c])}</option>)}
            </select>
          </Labelled>
          <Labelled id={`${id}-value`} label={t('specs.scope.form.value')} hint={other('value')}>
            <select id={`${id}-value`} {...describedBy(`${id}-value`, { hint: other('value') })} className={SELECT} disabled={busy} value={form.value ?? ''} onChange={(event) => set({ value: event.target.value === '' ? null : Number(event.target.value) })} data-scope-field="value">
              <option value="">{t('specs.scope.form.notSaid')}</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{t(n === 1 ? 'specs.scope.form.valueLow' : n === 5 ? 'specs.scope.form.valueHigh' : 'specs.scope.form.valueOf', { value: n })}</option>)}
            </select>
          </Labelled>
          <Labelled id={`${id}-effort`} label={t('specs.scope.form.effort')} hint={other('effort')}>
            <select id={`${id}-effort`} {...describedBy(`${id}-effort`, { hint: other('effort') })} className={SELECT} disabled={busy} value={form.effort} onChange={(event) => set({ effort: event.target.value as RequirementForm['effort'] })} data-scope-field="effort">
              <option value="none">{t('specs.scope.form.notSaid')}</option>
              {SCOPE_EFFORT_SIZES.map((s) => <option key={s} value={s}>{t('specs.scope.size', { size: s, days: t('specs.scope.days', { count: days[s], days: daysText(days[s], formatNumber) }) })}</option>)}
              <option value="days">{t('specs.scope.form.inDays')}</option>
            </select>
          </Labelled>
          {form.effort === 'days' && (
            <Labelled id={`${id}-days`} label={t('specs.scope.form.days')} fault={fault('days')}>
              <input id={`${id}-days`} inputMode="decimal" autoComplete="off" maxLength={20} className={FIELD} disabled={busy} value={form.days} onChange={(event) => set({ days: event.target.value })} {...describedBy(`${id}-days`, { fault: fault('days') })} data-scope-field="days" />
            </Labelled>
          )}
        </div>
        <Labelled id={`${id}-said`} label={t('specs.scope.form.saidBy')} hint={saidHint} fault={fault('saidBy')}>
          <input id={`${id}-said`} autoComplete="off" dir="auto" className={FIELD} disabled={busy} value={form.saidBy} onChange={(event) => set({ saidBy: event.target.value })} {...describedBy(`${id}-said`, { hint: saidHint, fault: fault('saidBy') })} data-scope-field="saidBy" />
        </Labelled>
        <Needs board={board} own={seen.key} needs={form.needs} busy={busy} onChange={(needs) => set({ needs })} />
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}

/** The project's own numbers. A change of what a size stands for counts on every board of the project. */
export function ScopeSettingsDialog({ settings, onSave, onClose }: { settings: ScopeSettings; onSave(settings: ScopeSettings, before: ScopeSettings): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [before] = useState(settings)
  const [days, setDays] = useState<Record<'S' | 'M' | 'L', string>>({ S: String(settings.days.S), M: String(settings.days.M), L: String(settings.days.L) })
  const [share, setShare] = useState(String(settings.mustShare))
  const [tried, setTried] = useState(false)
  const { busy, problem, save } = useSave(() => {})
  const area = useRef<HTMLDivElement>(null)

  const parsed = { S: parseDays(days.S, SCOPE_LIMITS.effortDaysMax), M: parseDays(days.M, SCOPE_LIMITS.effortDaysMax), L: parseDays(days.L, SCOPE_LIMITS.effortDaysMax) }
  const daysOf = (size: 'S' | 'M' | 'L') => ('days' in parsed[size] ? parsed[size].days : null)
  const faultOf = (size: 'S' | 'M' | 'L'): { key: string; values?: Record<string, number> } | null => {
    const p = parsed[size]
    if ('fault' in p) return { key: p.fault, ...(p.values ? { values: p.values } : {}) }
    if (p.days === null) return { key: 'specs.scope.form.daysMissing' }
    const smaller = size === 'M' ? daysOf('S') : size === 'L' ? daysOf('M') : null
    return smaller !== null && p.days < smaller ? { key: size === 'M' ? 'specs.scope.settings.lessThanS' : 'specs.scope.settings.lessThanM' } : null
  }
  const shareFault = /^\d{1,3}$/.test(share.trim()) && Number(share) >= 1 && Number(share) <= 100 ? null : 'specs.scope.settings.shareWrong'
  const next = (): ScopeSettings => ({ days: { S: daysOf('S')!, M: daysOf('M')!, L: daysOf('L')! }, mustShare: Number(share) })
  const wrong = SCOPE_EFFORT_SIZES.find((s) => faultOf(s) !== null) ?? (shareFault ? 'share' : null)
  return (
    <SettingsDialog
      name="scope-settings"
      title={t('specs.scope.settings.title')}
      description={<p>{t('specs.scope.settings.intro')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (wrong) return area.current?.querySelector<HTMLElement>(`[data-scope-setting="${wrong}"]`)?.focus()
        save(() => onSave(next(), before))
      }}
      actions={<Buttons busy={busy} label={t('specs.scope.form.save')} onClose={onClose} name="settings" />}
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        {SCOPE_EFFORT_SIZES.map((size, at) => {
          const fault = faultOf(size)
          const said = tried && fault ? faultText(fault, t, formatNumber) : null
          return (
            <Labelled key={size} id={`${id}-${size}`} label={t('specs.scope.settings.size', { size })} fault={said}>
              <input id={`${id}-${size}`} autoFocus={at === 0} inputMode="decimal" autoComplete="off" maxLength={20} className={FIELD} disabled={busy} value={days[size]} onChange={(event) => setDays((d) => ({ ...d, [size]: event.target.value }))} {...describedBy(`${id}-${size}`, { fault: said })} data-scope-setting={size} />
            </Labelled>
          )
        })}
        <Labelled id={`${id}-share`} label={t('specs.scope.settings.share')} hint={t('specs.scope.settings.shareHint')} fault={tried && shareFault ? t(shareFault) : null}>
          <input id={`${id}-share`} inputMode="numeric" autoComplete="off" maxLength={5} className={FIELD} disabled={busy} value={share} onChange={(event) => setShare(event.target.value)} {...describedBy(`${id}-share`, { hint: t('specs.scope.settings.shareHint'), fault: tried ? shareFault : null })} data-scope-setting="share" />
        </Labelled>
        <SpecsProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}
