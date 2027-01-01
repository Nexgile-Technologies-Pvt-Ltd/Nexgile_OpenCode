/**
 * Adds ranges to the list, one or a whole file of them at once, or changes one that is there (CTL-4). What was typed stays in the dialog
 * whatever the platform answers.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ADDRESS_LIST_LIMITS, type AddressEntry, type AddressList, CALLER_GROUPS, type CallerGroup } from '@nexgile/platform-client'
import { formatNumber, startSentence } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import type { SettingsProblem } from '../../settings-errors'
import { type Change, faultWords, groupName, isInside, readLines, shownRange, withChanged, withMore } from './model'
import { isTooLong, listProblem } from './problems'

/** So many lines that cannot be read are named; the rest is counted. */
const FAULTS_SHOWN = 5

export interface EntryDialogProps {
  list: AddressList
  /** The one that is changed; without it, new ones are added. */
  entry?: AddressEntry
  /** What stands in the fields at first. */
  start?: { range: string; for: readonly CallerGroup[] }
  onSave(change: Change): Promise<void>
  onSaved(added: { now: number; before: number }): void
  onClose(): void
}

export function EntryDialog({ list, entry, start, onSave, onSaved, onClose }: EntryDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(entry ? shownRange(entry.range) : start?.range ?? '')
  const [name, setName] = useState(entry?.name ?? '')
  const [groups, setGroups] = useState<readonly CallerGroup[]>(entry?.for ?? start?.for ?? ['people', 'tokens'])
  const [isBusy, setBusy] = useState(false)
  const [isTold, setTold] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)

  const typed = useMemo(() => readLines(text, name), [text, name])
  const isKnown = (range: string) => list.entries.some((one) => one.range === range)
  const only = typed.entries[0]
  const inside = typed.entries.filter((one) => isInside(one.range.text))
  const isTwice = entry !== undefined && only !== undefined && only.range.text !== entry.range && isKnown(only.range.text)
  const added = typed.entries.filter((one) => !isKnown(one.range.text)).length
  const faults = typed.faults.slice(0, FAULTS_SHOWN)
  const rangeFault = typed.entries.length === 0 && typed.faults.length === 0
    ? t('web.settings.addresses.fault.none')
    : entry && typed.entries.length > 1 ? t('web.settings.addresses.fault.onlyOne') : isTwice ? t('web.settings.addresses.fault.twice') : null
  // a line of its own name that is too long is told at the line; here only what stands in the field
  const nameFault = typed.needsName ? t('web.settings.addresses.fault.noName') : null
  const isFull = !entry && isTooLong(list.entries.length + added)
  const isFit = !rangeFault && faults.length === 0 && !nameFault && groups.length > 0 && !isFull

  async function submit() {
    if (isBusy) return
    setTold(true)
    if (!isFit) return
    setBusy(true)
    setProblem(null)
    const next = typed.entries.map((one): AddressEntry => ({ range: one.range.text, name: one.name, for: [...groups] }))
    try {
      await onSave(entry ? withChanged(entry.range, { ...next[0]!, name: name.trim() || next[0]!.name }) : withMore(next))
      onSaved({ now: added, before: next.length - added })
    } catch (error) {
      setProblem(listProblem(error, t))
      setBusy(false)
    }
  }
  const change = (what: () => void) => {
    setProblem(null)
    what()
  }

  return (
    <SettingsDialog
      name="address-entry"
      wide
      scrollBody
      busy={isBusy}
      title={t(entry ? 'web.settings.addresses.changeTitle' : 'web.settings.addresses.addTitle')}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton disabled={isBusy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy} data-address-save="">
            {isBusy ? t('web.settings.network.saving') : entry ? t('web.settings.network.save') : typed.entries.length > 1 ? t('web.settings.addresses.addMany', { count: typed.entries.length, number: formatNumber(typed.entries.length) }) : t('web.settings.addresses.add')}
          </PrimaryButton>
        </>
      }
    >
      {entry ? (
        <TextField id={`${id}-range`} label={t('web.settings.addresses.range')} hint={t('web.settings.addresses.rangeHint')} value={text} disabled={isBusy} dir="ltr" className="font-mono"
          autoComplete="off" spellCheck={false} autoCapitalize="none" data-address-range=""
          error={isTold ? rangeFault ?? (faults[0] ? faultWords(faults[0], t) : null) : null}
          onChange={(event) => change(() => setText(event.target.value))} />
      ) : (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-range`} className="text-label-sm font-medium">{t('web.settings.addresses.ranges')}</label>
          <textarea
            id={`${id}-range`} rows={4} dir="ltr" value={text} disabled={isBusy} autoComplete="off" spellCheck={false} autoCapitalize="none"
            aria-describedby={`${id}-range-hint${isTold && (rangeFault || faults.length > 0) ? ` ${id}-range-faults` : ''}`}
            aria-invalid={isTold && (rangeFault !== null || faults.length > 0) ? true : undefined}
            onChange={(event) => change(() => setText(event.target.value))}
            className={`max-h-72 rounded-md border bg-background px-3 py-2 font-mono text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${isTold && (rangeFault || faults.length > 0) ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
            data-address-range=""
          />
          <p id={`${id}-range-hint`} className="text-label-sm text-secondary wrap-anywhere">{t('web.settings.addresses.rangesHint')}</p>
          {isTold && (rangeFault || faults.length > 0) && (
            <div id={`${id}-range-faults`} className="flex flex-col gap-1 text-label-sm text-destructive" data-address-faults={typed.faults.length}>
              {rangeFault && <p>{rangeFault}</p>}
              {faults.map((fault) => <p key={fault.line} className="wrap-anywhere">{t('web.settings.addresses.fault.line', { line: formatNumber(fault.line), text: fault.text.slice(0, 80), problem: faultWords(fault, t) })}</p>)}
              {typed.faults.length > FAULTS_SHOWN && <p>{t('web.settings.addresses.fault.more', { count: typed.faults.length - FAULTS_SHOWN, number: formatNumber(typed.faults.length - FAULTS_SHOWN) })}</p>}
            </div>
          )}
        </div>
      )}
      {inside.length > 0 && <Notice tone="info">{t('web.settings.addresses.insideHint', { range: shownRange(inside[0]!.range.text) })}</Notice>}
      <TextField id={`${id}-name`} label={t('web.settings.addresses.name')} hint={entry ? undefined : t('web.settings.addresses.nameHint')} value={name} disabled={isBusy} className="w-full"
        maxLength={ADDRESS_LIST_LIMITS.nameChars} autoComplete="off" data-address-name="" error={isTold ? nameFault : null} onChange={(event) => change(() => setName(event.target.value))} />
      <GroupBoxes legend={t('web.settings.addresses.for')} chosen={groups} disabled={isBusy} name="for" error={isTold && groups.length === 0 ? t('web.settings.addresses.fault.noGroup') : null}
        onToggle={(group, isOn) => change(() => setGroups(CALLER_GROUPS.filter((one) => (one === group ? isOn : groups.includes(one)))))} />
      {isFull && isTold && <Notice>{t('web.settings.addresses.fault.tooMany', { max: formatNumber(ADDRESS_LIST_LIMITS.ranges) })}</Notice>}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

const HINT_KEYS: Record<CallerGroup, string> = {
  people: 'web.settings.addresses.groupHint.people',
  tokens: 'web.settings.addresses.groupHint.tokens',
  service_tokens: 'web.settings.addresses.groupHint.serviceTokens',
}

/** People, tokens, service tokens: each with a box and what it means. */
export function GroupBoxes({ legend, hint, chosen, disabled, name, error = null, onToggle }: {
  legend: string
  hint?: string
  chosen: readonly CallerGroup[]
  disabled: boolean
  /** `data-group` of each box is `<name>:<group>`, for the tests. */
  name: string
  error?: string | null
  onToggle(group: CallerGroup, isOn: boolean): void
}) {
  const { t, i18n } = useTranslation()
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined}>
      <legend className="mb-1 text-label-sm font-medium">{legend}</legend>
      {hint && <p id={`${id}-hint`} className="mb-1 text-label-sm text-secondary">{hint}</p>}
      {CALLER_GROUPS.map((group) => (
        <label key={group} className="flex min-h-9 cursor-pointer items-start gap-2.5 py-1.5 text-label-sm has-[:disabled]:cursor-default max-sm:min-h-11 pointer-coarse:min-h-11">
          <input type="checkbox" checked={chosen.includes(group)} disabled={disabled} aria-labelledby={`${id}-${group}`} aria-describedby={`${id}-${group}-hint`}
            onChange={(event) => onToggle(group, event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-group={`${name}:${group}`} />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span id={`${id}-${group}`} className="font-medium">{startSentence(groupName(group, t), i18n.language || 'en')}</span>
            <span id={`${id}-${group}-hint`} className="text-secondary">{t(HINT_KEYS[group])}</span>
          </span>
        </label>
      ))}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive">{error}</p>}
    </fieldset>
  )
}
