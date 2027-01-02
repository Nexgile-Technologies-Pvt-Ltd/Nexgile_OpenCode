/** Whether designs are checked, what a day of checks may cost, and the kinds of project (DSI-2): Owners and Admins of the organisation. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListChecks, Plus, X } from 'lucide-react'
import { STANDARDS_API_LIMITS, type PlatformClient, type Standards } from '@nexgile/platform-client'
import { amountText } from '../typed-numbers'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { costWords } from '../agent/model'
import { WithoutPrice } from '../agent/without-price'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { SPECS_PANEL, SpecsSectionHeading } from '../components/SpecsScreen'
import { useLiveForm } from '../edit-version'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { costOf, standardsProblem, withKind, type StandardsProblem } from './model'

interface StandardsSettingsFormProps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  standards: Standards
  /** `null`: nobody knows. `undefined`: the answer is on the way. */
  spentTodayUsd: number | null | undefined
  /** Nobody entered a price for the organisation's model. */
  isUnpriced: boolean
  onSaved(value: Standards): void
  /** Somebody else saved these settings meanwhile, or the person may not change them any more: the page reads again. */
  onChanged(): void
}

/** The kinds as this person has them: those that count now, without what they took out and with what they put in. */
export function kindsWith(kinds: readonly string[], { out, put }: { out: readonly string[]; put: readonly string[] }): readonly string[] {
  return put.reduce<readonly string[]>((now, kind) => withKind(now, kind) ?? now, kinds.filter((kind) => !out.includes(kind)))
}

const NO_KINDS = { out: [], put: [] } as const
const fieldsOf = (standards: Standards) => ({ enabled: standards.enabled, cost: amountText(standards.dailyCostUsd) })

export function StandardsSettingsForm({ client, orgId, standards, spentTodayUsd, isUnpriced, onSaved, onChanged }: StandardsSettingsFormProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const usesAi = useFlag('cloud.ai', orgId)
  // what somebody else saves comes into the fields that this person left as they were
  const { values: { enabled, cost }, setValues, set, theirs } = useLiveForm(standards, fieldsOf)
  const [ownKinds, setOwnKinds] = useState<{ out: readonly string[]; put: readonly string[] }>(NO_KINDS)
  const kinds = kindsWith(standards.kinds, ownKinds)
  const [kind, setKind] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<StandardsProblem | null>(null)
  const running = useRef(false)
  const costRef = useRef<HTMLInputElement>(null)
  const kindRef = useRef<HTMLInputElement>(null)
  const usd = costOf(cost)
  const added = withKind(kinds, kind)
  const costError = usd === null ? t('specs.standards.settings.costInvalid', { min: STANDARDS_API_LIMITS.dailyCostMin, max: STANDARDS_API_LIMITS.dailyCostMax }) : null
  const same = enabled === standards.enabled && usd === standards.dailyCostUsd && kinds.length === standards.kinds.length && kinds.every((k) => standards.kinds.includes(k))
  useUnsavedSettings((!same || kind.trim() !== '') && !busy)

  function addKind() {
    if (!added) return
    // one that was taken out a moment ago is there again
    const again = standards.kinds.find((k) => k.toLowerCase() === kind.trim().toLowerCase())
    setOwnKinds(({ out, put }) => (again ? { out: out.filter((k) => k !== again), put } : { out, put: [...put, kind.trim()] }))
    setKind('')
    kindRef.current?.focus()
  }

  function removeKind(name: string) {
    // one that this person had only just put in counts as never named: a colleague may add it meanwhile
    setOwnKinds(({ out, put }) => ({ out: standards.kinds.includes(name) ? [...out, name] : out, put: put.filter((k) => k !== name) }))
  }

  async function save() {
    if (running.current || same) return
    if (usd === null) {
      costRef.current?.focus()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const value = await client.call('specs.standards.settings', { params: { orgId }, body: { version: standards.version, enabled, dailyCostUsd: usd, kinds: [...kinds] } })
      setValues(fieldsOf(value))
      setOwnKinds(NO_KINDS)
      onSaved(value)
    } catch (error) {
      const found = standardsProblem(error)
      setProblem(found.changed ? CHANGED_MEANWHILE : found)
      if (found.changed || found.notAllowed) onChanged()
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-h`} className={`${SPECS_PANEL} p-4 sm:p-5`} data-standards-settings="">
      <form
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <SpecsSectionHeading id={`${id}-h`} icon={ListChecks}>{t('specs.standards.settings.title')}</SpecsSectionHeading>
        <div className={usesAi ? 'grid min-w-0 gap-5 lg:grid-cols-2' : 'min-w-0'}>
          {/* the check is an agent's work; the kinds are for whoever reads the rules */}
          {usesAi && <div className="flex min-w-0 flex-col gap-4">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label className="flex min-w-0 items-start gap-2 text-label-sm font-medium">
                <input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => set({ enabled: event.target.checked })} aria-describedby={`${id}-enabled-hint`} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-standards-enabled="" />
                {t('specs.standards.settings.enabled')}
              </label>
              <p id={`${id}-enabled-hint`} className="ps-6 text-label-sm text-foreground/70">{t('specs.standards.settings.enabledHint')}</p>
            </div>
            <div className="[&_input]:min-w-0 [&_input]:w-full" data-answer-waits={spentTodayUsd === undefined ? '' : undefined}>
              <TextField
                ref={costRef}
                id={`${id}-cost`}
                inputMode="decimal"
                autoComplete="off"
                label={t('specs.standards.settings.dailyCost')}
                hint={isUnpriced || typeof spentTodayUsd !== 'number' ? undefined : t('specs.standards.settings.spent', { spent: costWords(spentTodayUsd, i18n.language) })}
                error={costError}
                value={cost}
                disabled={busy}
                onChange={(event) => set({ cost: event.target.value })}
                data-standards-cost=""
              />
              {isUnpriced && <p className="mt-1.5 text-label-sm text-foreground/70"><WithoutPrice of="amount" /></p>}
            </div>
          </div>}
          <div className={usesAi ? 'min-w-0 border-t border-border pt-4 lg:border-s lg:border-t-0 lg:ps-5 lg:pt-0' : 'min-w-0'}>
            <fieldset className="flex min-w-0 flex-col gap-3" data-standards-kinds={kinds.length}>
              <legend className="mb-1.5 text-label-sm font-medium">{t('specs.standards.project.kinds')}</legend>
              <p className="text-label-sm text-foreground/70">{t('specs.standards.settings.kindsHint')}</p>
              {kinds.length > 0 && (
                <ul className="flex min-w-0 flex-wrap gap-2">
                  {kinds.map((k) => (
                    <li key={k} className="flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-foreground/[0.04] py-0.5 ps-3 pe-1 text-label-sm" data-standards-kind={k}>
                      <span className="min-w-0 wrap-anywhere">{k}</span>
                      <button type="button" disabled={busy} onClick={() => removeKind(k)} aria-label={t('specs.standards.settings.removeKind', { kind: k })} className="grid size-6 shrink-0 place-items-center rounded-full hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                        <X aria-hidden="true" className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {kinds.length < STANDARDS_API_LIMITS.kinds && (
                <div className="flex min-w-0 flex-wrap items-end gap-2 [&>div]:min-w-0 [&>div]:flex-1 [&_input]:min-w-0 [&_input]:w-full">
                  <TextField
                    ref={kindRef}
                    id={`${id}-kind`}
                    label={t('specs.standards.settings.addKind')}
                    value={kind}
                    maxLength={STANDARDS_API_LIMITS.kindChars}
                    autoComplete="off"
                    disabled={busy}
                    onChange={(event) => setKind(event.target.value)}
                    enterKeyHint="done"
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' || kind.trim() === '') return
                      event.preventDefault()
                      addKind()
                    }}
                    data-standards-kind-input=""
                  />
                  <SecondaryButton onClick={addKind} disabled={!added || busy} aria-disabled={!added || busy} className="h-9 gap-1.5 px-3" data-standards-kind-add="">
                    <Plus aria-hidden="true" className="size-4" />
                    {t('specs.standards.settings.addKindButton')}
                  </SecondaryButton>
                </div>
              )}
            </fieldset>
          </div>
        </div>
        <BothChanged fields={[theirs.cost !== undefined && [t('specs.standards.settings.dailyCost'), theirs.cost]]} />
        <SpecsProblemNotice problem={problem} />
        <div className="flex justify-end border-t border-border pt-4">
          <PrimaryButton type="submit" className="min-h-9 min-w-24 max-sm:w-full" disabled={busy || same} aria-disabled={busy || same} data-standards-settings-save="">{busy ? t('specs.standards.decide.saving') : t('specs.standards.save')}</PrimaryButton>
        </div>
      </form>
    </section>
  )
}
