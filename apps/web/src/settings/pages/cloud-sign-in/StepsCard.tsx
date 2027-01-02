/**
 * **Cloud sign-in without a saved key** (MCH-13): for one cloud, or one sign-in of it, what to enter there in three steps, with the names filled in, and beside
 * them the check. Before the first sign-in the steps say what will stand there.
 */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud as CloudIcon } from 'lucide-react'
import { audienceOf, CLOUDS, usualAudience, type Cloud, type CloudSignIn, type CloudSignInList } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { SettingsCard } from '../../components/SettingsCard'
import { CheckPart } from './CheckPart'
import { CLOUD_KEYS } from './model'
import { CopyIt, Told } from './parts'
import { AZURE_SUBJECTS, emptySettings, everySubject, hasBlanks, nameInCloud, policyOf, trustOf, type Trust } from './steps'

/** So many subjects are listed; the whole policy has all of them. */
const LISTED = 5
const WHERE: Readonly<Record<Cloud, { trust: string; subject: string; name: string; nameLabel: string }>> = {
  aws: { trust: 'web.settings.cloudSignIn.steps.aws.trust', subject: 'web.settings.cloudSignIn.steps.aws.subject', name: 'web.settings.cloudSignIn.steps.aws.name', nameLabel: 'web.settings.cloudSignIn.steps.aws.nameLabel' },
  google: { trust: 'web.settings.cloudSignIn.steps.google.trust', subject: 'web.settings.cloudSignIn.steps.google.subject', name: 'web.settings.cloudSignIn.steps.google.name', nameLabel: 'web.settings.cloudSignIn.steps.google.nameLabel' },
  azure: { trust: 'web.settings.cloudSignIn.steps.azure.trust', subject: 'web.settings.cloudSignIn.steps.azure.subject', name: 'web.settings.cloudSignIn.steps.azure.name', nameLabel: 'web.settings.cloudSignIn.steps.azure.nameLabel' },
  vault: { trust: 'web.settings.cloudSignIn.steps.vault.trust', subject: 'web.settings.cloudSignIn.steps.vault.subject', name: 'web.settings.cloudSignIn.steps.vault.name', nameLabel: 'web.settings.cloudSignIn.steps.aws.nameLabel' },
  other: { trust: 'web.settings.cloudSignIn.steps.other.trust', subject: 'web.settings.cloudSignIn.steps.other.subject', name: 'web.settings.cloudSignIn.steps.other.name', nameLabel: 'web.settings.cloudSignIn.steps.other.nameLabel' },
}

export interface StepsCardProps {
  orgId: string
  list: CloudSignInList
  cloud: Cloud
  /** Of this cloud, or none yet. */
  one: CloudSignIn | null
  isFull: boolean
  mayChange: boolean
  onCloud(cloud: Cloud): void
  onPick(id: string): void
  onAdd(): void
  onChange(id: string): void
}

export function StepsCard({ orgId, list, cloud, one, isFull, mayChange, onCloud, onPick, onAdd, onChange }: StepsCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const ofCloud = list.items.filter((other) => other.settings.cloud === cloud)
  return (
    <SettingsCard
      id="settings-cloud-steps"
      icon={CloudIcon}
      title={t('web.settings.cloudSignIn.cardTitle')}
      subtitle={one ? <span data-steps-of={one.name}>{t('web.settings.cloudSignIn.stepsOf', { name: one.name })}</span> : t('web.settings.cloudSignIn.cardHint')}
      toolbar={
        <div role="group" aria-label={t('web.settings.cloudSignIn.cloudLabel')} className="flex w-fit max-w-full flex-wrap overflow-clip rounded-lg border border-border">
          {CLOUDS.map((value) => (
            <button
              key={value} type="button" aria-pressed={value === cloud} onClick={() => onCloud(value)} data-cloud={value}
              className="min-h-9 border-s border-border px-3 text-label-sm font-medium outline-none first:border-s-0 hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent aria-pressed:bg-accent-tint aria-pressed:font-semibold aria-pressed:text-accent max-sm:min-h-11 max-sm:px-2.5 pointer-coarse:min-h-11"
            >
              {t(CLOUD_KEYS[value])}
            </button>
          ))}
        </div>
      }
    >
      {ofCloud.length > 1 && one && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label htmlFor={`${id}-which`} className="text-label-sm font-medium">{t('web.settings.cloudSignIn.which')}</label>
          <select id={`${id}-which`} value={one.id} onChange={(event) => onPick(event.target.value)} className="h-9 min-w-0 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-3 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11 pointer-coarse:h-11" data-steps-which="">
            {ofCloud.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
          </select>
        </div>
      )}
      <div className="grid min-w-0 items-start gap-6 @3xl:grid-cols-2">
        <Steps key={one?.id ?? cloud} orgId={orgId} list={list} cloud={cloud} one={one} mayChange={mayChange} isFull={isFull} onAdd={onAdd} onChange={onChange} />
        <CheckPart key={`check-${one?.id ?? cloud}`} orgId={orgId} one={one} mayChange={mayChange} />
      </div>
    </SettingsCard>
  )
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return <li className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-step={n}>{children}</li>
}

type StepsProps = Pick<StepsCardProps, 'orgId' | 'list' | 'cloud' | 'one' | 'mayChange' | 'isFull' | 'onAdd' | 'onChange'>

function Steps({ orgId, list, cloud, one, mayChange, isFull, onAdd, onChange }: StepsProps) {
  const { t } = useTranslation()
  const [trust, setTrust] = useState<Trust | null>(null)
  useEffect(() => {
    let isGone = false
    const none = { repositories: [], ruleSets: [], outside: false }
    void trustOf(one ?? none, list, orgId).then((made) => !isGone && setTrust(made))
    return () => { isGone = true }
  }, [one, list, orgId])
  const words = WHERE[cloud]
  const audience = one ? audienceOf(one) : usualAudience(emptySettings(cloud))
  const forRules = one !== null && one.ruleSets.length > 0
  const subjects = !trust ? [] : !one ? [t('web.settings.cloudSignIn.steps.example', { start: `org:${trust.organization.name}` })] : forRules && cloud === 'aws' ? everySubject(trust) : trust.subjects
  const name = one ? nameInCloud(one.settings) : ''
  const policy = one && trust ? policyOf(one, trust) : null
  return (
    <div className="flex min-w-0 flex-col gap-4" data-steps={cloud}>
      <ol className="flex min-w-0 flex-col gap-4">
        <Step n={1}>
          <span><Place n={1} />{t('web.settings.cloudSignIn.steps.trust')}</span>
          <Told id="issuer" name={t('web.settings.cloudSignIn.steps.issuerName')} value={list.issuer} />
          <span className="text-secondary">{t(words.trust)}</span>
          {audience !== null && (
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-secondary">{t('web.settings.cloudSignIn.steps.audience')}</span>
              <code dir="ltr" className="min-w-0 select-all font-mono wrap-anywhere" data-told="audience">{audience}</code>
              <CopyIt name={t('web.settings.cloudSignIn.audienceLabel')} value={audience} />
            </span>
          )}
        </Step>
        <Step n={2}>
          <span><Place n={2} />{t(subjects.length > 1 ? 'web.settings.cloudSignIn.steps.allowSubjects' : 'web.settings.cloudSignIn.steps.allowSubject')}</span>
          {one && subjects.slice(0, LISTED).map((subject) => <Told key={subject} id="subject" name={t('web.settings.cloudSignIn.steps.subjectName')} value={subject} />)}
          {!one && subjects.map((subject) => <code key={subject} className="rounded-md border border-dashed border-strong px-3 py-2 font-mono text-label-sm text-secondary wrap-anywhere" data-told="example">{subject}</code>)}
          {subjects.length > LISTED && <span className="text-secondary">{t('web.settings.cloudSignIn.steps.moreSubjects', { count: subjects.length - LISTED, number: formatNumber(subjects.length - LISTED) })}</span>}
          {forRules && <span className="text-secondary" data-steps-rules="">{t(cloud === 'aws' ? 'web.settings.cloudSignIn.steps.rulesAudience' : 'web.settings.cloudSignIn.steps.rulesClaim')}</span>}
          {cloud === 'azure' && subjects.length > AZURE_SUBJECTS && <span className="text-destructive" data-steps-many="">{t('web.settings.cloudSignIn.steps.azureMany', { max: AZURE_SUBJECTS })}</span>}
          <span className="text-secondary">{t(words.subject)}{one && one.repositories.length > 0 && ` ${t('web.settings.cloudSignIn.steps.otherBranch')}`}</span>
        </Step>
        <Step n={3}>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
            <span><Place n={3} />{t(words.nameLabel)}</span>
            {name && <code dir="ltr" className="min-w-0 font-mono wrap-anywhere" data-told="name">{name}</code>}
            {one && !name && cloud !== 'other' && <span className="text-secondary" data-told="no-name">{t('web.settings.cloudSignIn.steps.noName')}</span>}
          </span>
          <span className="text-secondary">{t(words.name)}</span>
          {one && mayChange && cloud !== 'other' && <SecondaryButton className="self-start" onClick={() => onChange(one.id)} data-steps-change="">{t(name ? 'web.settings.cloudSignIn.steps.change' : 'web.settings.cloudSignIn.steps.enter')}</SecondaryButton>}
        </Step>
      </ol>
      {!one && mayChange && <SecondaryButton className="self-start" disabled={isFull} onClick={onAdd} data-steps-add="">{t('web.settings.cloudSignIn.add')}</SecondaryButton>}
      {policy && (
        <details className="min-w-0 rounded-md border border-border" data-policy={policy.as}>
          <summary className="cursor-pointer rounded-md px-3 py-2 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11">{t(policy.as === 'json' ? 'web.settings.cloudSignIn.policy.json' : 'web.settings.cloudSignIn.policy.commands')}</summary>
          <div className="flex min-w-0 flex-col gap-2 border-t border-border p-3">
            {hasBlanks(policy) && <p className="text-label-sm text-secondary">{t('web.settings.cloudSignIn.policy.hint')}</p>}
            <pre dir="ltr" tabIndex={0} aria-label={t('web.settings.cloudSignIn.policy.name')} className="max-h-96 min-w-0 overflow-auto rounded-md bg-sunken p-3 font-mono text-caption whitespace-pre outline-none focus-visible:ring-2 focus-visible:ring-accent" data-policy-text="">{policy.text}</pre>
            <CopyIt name={t('web.settings.cloudSignIn.policy.name')} value={policy.text}>{t('web.common.copyValue')}</CopyIt>
          </div>
        </details>
      )}
    </div>
  )
}

/** Drawn, and not left to the list: a screen reader says it with the sentence, also where a browser takes the numbers of a list without bullets away. */
const Place = ({ n }: { n: number }) => <span className="tabular-nums">{n}. </span>
