/** The dialog around one part of a set of rules (ORG-3, docs/agents/units.md#rules-from-above): it sends the whole set with that part changed, names the set that the person saw, and asks why. */
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_UNIT_RULE_LIMITS as L, type StudioUnitRules, type StudioUnitRuleSet } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StudioClient } from '../home-store'
import { useStep, WordsField } from '../release/parts'
import { isTyped, keepUnsent, unsentOf } from '../unsent'
import { Refused } from './parts'
import { ruleProblem, setOf } from './rules-words'
import { placeOf } from './store'

export interface RuleDialogProps {
  client: StudioClient
  orgId: string
  orgName: string
  now: StudioUnitRules
  onClose(): void
  onDone(next: StudioUnitRules): void
  onRefused(): void
}

export interface Typed<T extends { why: string }> {
  now: T
  change(more: Partial<T>): void
  forget(): void
}
/** What somebody typed in a dialog, and why. It stays in the tab until it is sent or they press Cancel, also when their sign-in ends in the middle. */
export function useTyped<T extends { [field in keyof T]: string } & { why: string }>(place: string, first: () => T): Typed<T> {
  const [now, setNow] = useState<T>(() => ({ ...first(), ...unsentOf(place, isTyped) }))
  const change = (more: Partial<T>) => {
    const next = { ...now, ...more }
    keepUnsent(place, next)
    setNow(next)
  }
  return { now, change, forget: useCallback(() => keepUnsent(place, null), [place]) }
}

export interface FrameProps extends RuleDialogProps {
  /** For tests, and for whoever looks for it. */
  name: string
  title: string
  /** On the button. Left out: to save. */
  action?: string
  /** Nothing goes without a reason. */
  needsWhy?: true
  /** What the person wants, or null when something is wrong with it: then the dialog has said so. */
  part(): Partial<StudioUnitRuleSet> | null
  children?: ReactNode
  /** Where the reason stands with the other words of the dialog. Left out: it is gone with the dialog. */
  typed?: { now: { why: string }; change(more: { why: string }): void; forget(): void }
  wide?: true | 'lg'
}

/** The place of a set of rules, as a person calls it. */
export const placeName = ({ unit }: Pick<StudioUnitRules, 'unit'>, orgName: string): string => written(unit?.name ?? orgName)

export function Frame({ client, orgId, orgName, now, name, title, action, needsWhy, part, children, typed, wide = 'lg', onClose, onDone, onRefused }: FrameProps) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(onRefused, ruleProblem)
  const { rules, number } = setOf(now)
  const [ownWhy, setOwnWhy] = useState('')
  const [why, setWhy] = typed ? [typed.now.why, (next: string) => typed.change({ why: next })] : [ownWhy, setOwnWhy]
  const close = () => { typed?.forget(); onClose() }
  const [isMissing, setIsMissing] = useState(false)
  const done = (next: StudioUnitRules) => { typed?.forget(); onDone(next) }
  return (
    <SettingsDialog
      name={`studio-unit-rule-${name}`} title={title} description={<p>{t(now.unit ? 'studio.unit.rule.below' : 'studio.unit.rule.everywhere', { name: placeName(now, orgName) })}</p>} wide={wide} busy={busy !== null} onClose={close}
      onSubmit={() => {
        const changed = part()
        const hasNone = needsWhy === true && why.trim() === ''
        setIsMissing(hasNone)
        if (!changed || hasNone) return
        void run('rule', async () => done(await client.call('studio.units.setRules', { params: { orgId, place: placeOf(now.unit?.id ?? null) }, body: { rules: { ...rules, ...changed }, was: number, ...(why.trim() && { reason: why.trim() }) } })))
      }}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-rule-save="">{action ?? t('studio.unit.save')}</PrimaryButton></>}
    >
      {children}
      <WordsField
        name="unit-why" label={t(needsWhy ? 'studio.unit.rule.whyMust' : 'studio.unit.rule.why')} hint={t('studio.unit.rule.whyHint')} value={why} maxLength={L.reason} disabled={busy !== null} {...(needsWhy && { isMissing })}
        onChange={(next) => { setWhy(next); setIsMissing(false) }}
      />
      <Refused error={error} problemOf={ruleProblem} />
    </SettingsDialog>
  )
}
