/**
 * QAL (#1865): **Bring skills up to date** (docs/specs/skills.md, "Built-in skills"). A project has the built-in skills of the day it was
 * made. The page says how many have a newer text and how many are new, and one press takes them all, after a look at the list.
 *
 * Only copies that nobody changed are in it (`changedHere` is false): they lose nothing. One that was changed here has its own **Update** in
 * its row, which asks first; one that was kept (**Keep mine**) is offered nowhere. One that was deleted is in the list without a tick.
 *
 * Who may not add and edit skills sees neither. **Not now** puts the notice away in this browser until there is something newer.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BuiltinSkillSummary, SkillSummary, UpdatedBuiltinSkills } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { focusPlace } from '../../settings/components/focus-place'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { useClosedAlert } from '../editor/closed-alerts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { isLibraryCopy, skillProblem } from './skills-model'

export interface SkillsBehind {
  /** Copies with a newer text that nobody changed here. */
  updates: SkillSummary[]
  /** Built-in skills that this project never had, as far as is known. */
  fresh: BuiltinSkillSummary[]
  /** Built-in skills whose copy was deleted here. */
  deleted: BuiltinSkillSummary[]
  /** How many copies with a newer text are not in `updates`, because they were changed here. */
  changed: number
}

export function skillsBehind(items: readonly SkillSummary[], missing: readonly BuiltinSkillSummary[]): SkillsBehind {
  const newer = items.filter((skill) => skill.newerVersion !== null && !isLibraryCopy(skill))
  const updates = newer.filter((skill) => skill.changedHere === false)
  return { updates, fresh: missing.filter((skill) => !skill.deleted), deleted: missing.filter((skill) => skill.deleted), changed: newer.length - updates.length }
}

/** What the notice says, in short: another word as soon as Nexgile ships something newer. */
const wordOf = ({ updates, fresh }: SkillsBehind) => `${updates.length}.${updates.reduce((sum, skill) => sum + skill.newerVersion!, 0)}.${fresh.map((skill) => skill.name).sort().join(',').slice(0, 200)}`

export function BehindNotice({ projectId, behind, onLook }: { projectId: string; behind: SkillsBehind; onLook(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [isClosed, close] = useClosedAlert(`skills-behind:${projectId}:${wordOf(behind)}`)
  const [updates, fresh] = [behind.updates.length, behind.fresh.length]
  if (updates + fresh === 0 || isClosed) return null
  const notNow = () => {
    // the button goes with its press: the keyboard goes on at the heading of the page
    focusPlace(document.activeElement).restore()
    close()
  }
  return (
    <section
      aria-label={t('specs.skills.behind.title')}
      className="mb-3 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-accent/30 bg-accent-tint px-3 py-2 text-label-sm"
      data-skills-behind={`${updates}/${fresh}`}
    >
      <p className="min-w-0 flex-1 basis-64">
        {updates > 0 && <>{t('specs.skills.behind.updates', { count: updates, shown: formatNumber(updates, { locale }) })} </>}
        {fresh > 0 && <>{t('specs.skills.behind.fresh', { count: fresh, shown: formatNumber(fresh, { locale }) })} </>}
        {t('specs.skills.behind.why')}
      </p>
      <span className="flex flex-wrap gap-x-4 gap-y-2">
        <button type="button" className={`font-medium text-accent ${SPECS_LINK} pointer-coarse:min-h-11`} onClick={onLook} data-skills-behind-look="">{t('specs.skills.behind.title')}</button>
        <button type="button" className={`${SPECS_LINK} pointer-coarse:min-h-11`} onClick={notNow} data-skills-behind-close="">{t('specs.skills.home.suggest.notNow')}</button>
      </span>
    </section>
  )
}

interface Entry {
  key: string
  title: string
  told: string
}

/** One group of ticks, with one button for all of them. */
function Ticks({ legend, entries, ticked, onTick, busy }: { legend: string; entries: readonly Entry[]; ticked: ReadonlySet<string>; onTick(keys: readonly string[], on: boolean): void; busy: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  if (entries.length === 0) return null
  const isAll = entries.every((entry) => ticked.has(entry.key))
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy}>
      <legend className="contents">
        <span className="text-label font-medium">{legend}</span>
      </legend>
      {entries.length > 1 && (
        <button type="button" className={`${SPECS_LINK} w-fit text-label-sm pointer-coarse:min-h-11`} onClick={() => onTick(entries.map((entry) => entry.key), !isAll)} data-skills-tick-all={isAll ? 'off' : 'on'}>
          {t(isAll ? 'specs.skills.behind.untickAll' : 'specs.skills.behind.tickAll')}
        </button>
      )}
      {entries.map((entry, i) => (
        <label key={entry.key} htmlFor={`${id}-${i}`} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-0.5 pointer-coarse:min-h-11 pointer-coarse:py-2">
          <input
            id={`${id}-${i}`}
            type="checkbox"
            checked={ticked.has(entry.key)}
            onChange={(event) => onTick([entry.key], event.target.checked)}
            aria-describedby={`${id}-${i}-told`}
            className="mt-0.5 shrink-0 accent-accent-solid"
            data-skills-tick={entry.key}
          />
          <span className="flex min-w-0 flex-col">
            <span className="break-words text-label" {...nameProps(entry.title, 120)} />
            <span id={`${id}-${i}-told`} className="line-clamp-2 break-words text-label-sm text-foreground/70">{entry.told}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

export function BringUpToDateDialog({ orgId, projectId, client, behind, onClose, onDone, onRefused }: {
  orgId: string
  projectId: string
  client: SpecsClient
  /** As it was when the dialog opened: what comes meanwhile is in the next notice. */
  behind: SkillsBehind
  onClose(): void
  onDone(done: UpdatedBuiltinSkills): void
  /** The list may be another one by now. */
  onRefused(): void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [{ updates, fresh, deleted, changed }] = useState(behind)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set([...updates.map((skill) => skill.id), ...fresh.map((skill) => skill.source)]))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  const tick = (keys: readonly string[], on: boolean) =>
    setTicked((before) => {
      const next = new Set(before)
      for (const key of keys) if (on) next.add(key); else next.delete(key)
      return next
    })

  async function bring() {
    if (busy || ticked.size === 0) return
    setBusy(true)
    setProblem(null)
    try {
      const done = await client.call('specs.skills.updateBuiltins', {
        params: { orgId, projectId },
        body: {
          update: updates.filter((skill) => ticked.has(skill.id)).map(({ id, revision }) => ({ id, revision })),
          add: [...fresh, ...deleted].filter((skill) => ticked.has(skill.source)).map((skill) => skill.source),
        },
      })
      if (open.current) onDone(done)
    } catch (error) {
      if (!open.current) return
      setProblem(skillProblem(error))
      onRefused()
    } finally {
      if (open.current) setBusy(false)
    }
  }

  const group = { ticked, onTick: tick, busy }
  const numbered = (key: string, count: number) => t(key, { count, shown: formatNumber(count, { locale }) })
  return (
    <SettingsDialog
      name="bring-skills-up-to-date"
      title={t('specs.skills.behind.title')}
      description={<p>{t('specs.skills.behind.intro')}</p>}
      busy={busy}
      onClose={onClose}
      scrollBody
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton onClick={() => void bring()} disabled={busy || ticked.size === 0} autoFocus data-skills-bring="">
            {busy ? t('specs.skills.behind.busy') : numbered('specs.skills.behind.confirm', ticked.size)}
          </PrimaryButton>
        </>
      }
    >
      <Ticks {...group} legend={t('specs.skills.behind.updatesLegend', { shown: formatNumber(updates.length, { locale }) })} entries={updates.map((skill) => ({ key: skill.id, title: skill.title, told: t('specs.skills.behind.fromTo', { from: skill.sourceVersion ?? 1, to: skill.newerVersion! }) }))} />
      <Ticks {...group} legend={t('specs.skills.behind.freshLegend', { shown: formatNumber(fresh.length, { locale }) })} entries={fresh.map((skill) => ({ key: skill.source, title: skill.title, told: skill.description }))} />
      <Ticks {...group} legend={t('specs.skills.behind.deletedLegend', { shown: formatNumber(deleted.length, { locale }) })} entries={deleted.map((skill) => ({ key: skill.source, title: skill.title, told: skill.description }))} />
      {changed > 0 && <p className="text-label-sm text-foreground/70" data-skills-behind-changed={changed}>{numbered('specs.skills.behind.changed', changed)}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
