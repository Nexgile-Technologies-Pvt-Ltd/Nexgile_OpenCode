/** Whether designs are checked, what a day of checks may cost, and the kinds of project (DSI-2): Owners and Admins of the organisation. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListChecks, Plus, X } from 'lucide-react'
import { STANDARDS_API_LIMITS, type PlatformClient, type Standards } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { costWords } from '../agent/model'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL, SpecsSectionHeading } from '../components/SpecsScreen'
import { costOf, standardsProblem, withKind, type StandardsProblem } from './model'

export function StandardsSettingsForm({ client, orgId, standards, spentTodayUsd, refused = null, onSaved, onChanged }: { client: Pick<PlatformClient, 'call'>; orgId: string; standards: Standards; spentTodayUsd: number | null; /** Why the last save did not count, when the form was drawn again with what somebody else saved. */ refused?: StandardsProblem | null; onSaved(value: Standards): void; onChanged(why: StandardsProblem): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [enabled, setEnabled] = useState(standards.enabled)
  const [cost, setCost] = useState(String(standards.dailyCostUsd))
  const [kinds, setKinds] = useState<readonly string[]>(standards.kinds)
  const [kind, setKind] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<StandardsProblem | null>(refused)
  const running = useRef(false)
  const costRef = useRef<HTMLInputElement>(null)
  const kindRef = useRef<HTMLInputElement>(null)
  const usd = costOf(cost)
  const added = withKind(kinds, kind)
  const costError = usd === null ? t('specs.standards.settings.costInvalid', { min: STANDARDS_API_LIMITS.dailyCostMin, max: STANDARDS_API_LIMITS.dailyCostMax }) : null
  const same = enabled === standards.enabled && usd === standards.dailyCostUsd && kinds.length === standards.kinds.length && kinds.every((k, i) => k === standards.kinds[i])

  function addKind() {
    if (!added) return
    setKinds(added)
    setKind('')
    kindRef.current?.focus()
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
      onSaved(await client.call('specs.standards.settings', { params: { orgId }, body: { version: standards.version, enabled, dailyCostUsd: usd, kinds: [...kinds] } }))
    } catch (error) {
      const found = standardsProblem(error)
      setProblem(found)
      if (found.changed || found.notAllowed) onChanged(found)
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
        <div className="grid min-w-0 gap-5 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label className="flex min-w-0 items-start gap-2 text-label-sm font-medium">
                <input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => setEnabled(event.target.checked)} aria-describedby={`${id}-enabled-hint`} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-standards-enabled="" />
                {t('specs.standards.settings.enabled')}
              </label>
              <p id={`${id}-enabled-hint`} className="ps-6 text-label-sm text-foreground/70">{t('specs.standards.settings.enabledHint')}</p>
            </div>
            <div className="[&_input]:min-w-0 [&_input]:w-full">
              <TextField
                ref={costRef}
                id={`${id}-cost`}
                inputMode="decimal"
                autoComplete="off"
                label={t('specs.standards.settings.dailyCost')}
                hint={spentTodayUsd === null ? undefined : t('specs.standards.settings.spent', { spent: costWords(spentTodayUsd, i18n.language) })}
                error={costError}
                value={cost}
                disabled={busy}
                onChange={(event) => setCost(event.target.value)}
                data-standards-cost=""
              />
            </div>
          </div>
          <div className="min-w-0 border-t border-border pt-4 lg:border-s lg:border-t-0 lg:ps-5 lg:pt-0">
            <fieldset className="flex min-w-0 flex-col gap-3" data-standards-kinds={kinds.length}>
              <legend className="mb-1.5 text-label-sm font-medium">{t('specs.standards.project.kinds')}</legend>
              <p className="text-label-sm text-foreground/70">{t('specs.standards.settings.kindsHint')}</p>
              {kinds.length > 0 && (
                <ul className="flex min-w-0 flex-wrap gap-2">
                  {kinds.map((k) => (
                    <li key={k} className="flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-foreground/[0.04] py-0.5 ps-3 pe-1 text-label-sm" data-standards-kind={k}>
                      <span className="min-w-0 wrap-anywhere">{k}</span>
                      <button type="button" disabled={busy} onClick={() => setKinds((now) => now.filter((v) => v !== k))} aria-label={t('specs.standards.settings.removeKind', { kind: k })} className="grid size-6 shrink-0 place-items-center rounded-full hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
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
        <SpecsProblemNotice problem={problem} />
        <div className="flex justify-end border-t border-border pt-4">
          <PrimaryButton type="submit" className="min-h-9 min-w-24 max-sm:w-full" disabled={busy || same} aria-disabled={busy || same} data-standards-settings-save="">{busy ? t('specs.standards.decide.saving') : t('specs.standards.save')}</PrimaryButton>
        </div>
      </form>
    </section>
  )
}
