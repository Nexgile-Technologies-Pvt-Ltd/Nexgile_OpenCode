/** The dialog around one part of a set of rules (ORG-3, docs/agents/units.md#rules-from-above): it sends the whole set with that part changed, names the set that the person saw, and asks why. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_UNIT_RULE_LIMITS as L, type StudioUnitRules, type StudioUnitRuleSet } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StudioClient } from '../home-store'
import { isRefused } from '../once'
import { useStep, WordsField } from '../release/parts'
import { useSeen } from '../seen'
import { isTyped, keepUnsent, unsentOf } from '../unsent'
import { Refused } from './parts'
import { isSaidIn, ruleProblem, setOf } from './rules-words'
import { placeOf } from './store'

export interface RuleDialogProps {
  client: StudioClient
  orgId: string
  orgName: string
  /** What the person saw when they began. The page reads itself again meanwhile, and whoever was faster must not lose what they wrote. */
  now: StudioUnitRules
  newest: StudioUnitRules
  /** Goes around the call: once the person was told that somebody was faster, they go on with the newest. */
  orTold: <T>(answer: Promise<T>) => Promise<T>
  onClose(): void
  onDone(next: StudioUnitRules): void
  onRefused(): void
}

/** For a card whose dialog is about a set of rules. */
export function useSeenRules(newest: StudioUnitRules, isOpen: boolean): Pick<RuleDialogProps, 'now' | 'newest' | 'orTold'> {
  const [now, orTold] = useSeen(newest, (rules) => setOf(rules).number, isOpen)
  return { now, newest, orTold }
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

export function Frame({ client, orgId, orgName, now, newest, orTold, name, title, action, needsWhy, part, children, typed, wide = 'lg', onClose, onDone, onRefused }: FrameProps) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(onRefused, ruleProblem)
  const { rules, number } = setOf(now)
  const [ownWhy, setOwnWhy] = useState('')
  const [why, setWhy] = typed ? [typed.now.why, (next: string) => typed.change({ why: next })] : [ownWhy, setOwnWhy]
  const close = () => { typed?.forget(); onClose() }
  const [isMissing, setIsMissing] = useState(false)
  const done = (next: StudioUnitRules) => { typed?.forget(); onDone(next) }
  /** What went out and has no answer. */
  const [sent, setSent] = useState<Partial<StudioUnitRuleSet> | null>(null)
  const isThere = sent !== null && setOf(newest).number !== number && isSaidIn(setOf(newest).rules, sent)
  useEffect(() => {
    if (isThere && busy === null) done(newest)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page has read that it is there
  }, [isThere, busy])
  return (
    <SettingsDialog
      name={`studio-unit-rule-${name}`} title={title} description={<p>{t(now.unit ? 'studio.unit.rule.below' : 'studio.unit.rule.everywhere', { name: placeName(now, orgName) })}</p>} wide={wide} busy={busy !== null} onClose={close}
      onSubmit={() => {
        const changed = part()
        const hasNone = needsWhy === true && why.trim() === ''
        setIsMissing(hasNone)
        if (!changed || hasNone) return
        setSent(null)
        void run('rule', async () => {
          try {
            done(await orTold(client.call('studio.units.setRules', { params: { orgId, place: placeOf(now.unit?.id ?? null) }, body: { rules: { ...rules, ...changed }, was: number, ...(why.trim() && { reason: why.trim() }) } })))
          } catch (error) {
            if (!isRefused(error)) setSent(changed)
            throw error
          }
        })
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
