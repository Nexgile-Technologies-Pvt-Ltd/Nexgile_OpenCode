/**
 * The request for a release (STU-8): who may say yes, who may not and why, what they should know, and one press. Whoever changed something in
 * the version since the last release cannot approve it, and the service checks that again.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, Users } from 'lucide-react'
import type { StudioRelease, StudioReleaseApprover, StudioReleasePage } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { initialsOf } from '../../initials'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { useSession } from '../../shell/session'
import type { StudioClient } from '../home-store'
import type { TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { isUnanswered } from '../studio-errors'
import { useUnsentText } from '../unsent'
import { LABEL, Refused, useStep, WordsField } from './parts'
import { nameOr } from './words'
import './release.css'

/** Who may say yes, without the person who asks: nobody has to be told about their own request. */
export const whoMayApprove = (approvers: readonly StudioReleaseApprover[], me: string | null): StudioReleaseApprover[] => approvers.filter(({ person, versions }) => versions === 0 && person.id !== me)

function Person({ approver: { person, role, versions }, children }: { approver: StudioReleaseApprover; children?: ReactNode }) {
  const { t } = useTranslation()
  const roleLabel = useRoleLabel()
  const name = nameOr(t, person)
  return (
    <>
      <span aria-hidden="true" className="ask-face">{initialsOf(name)}</span>
      <span className="min-w-0 flex-1">
        <strong dir="auto">{name}</strong>
        <small>{roleLabel(role)}. {versions === 0 ? t('studio.releases.ask.free') : t('studio.releases.ask.changed', { count: versions, number: formatNumber(versions) })}</small>
      </span>
      {children}
    </>
  )
}

function Approvers({ approvers, isUnknown, me, to, onChange, disabled }: { approvers: readonly StudioReleaseApprover[]; isUnknown: boolean; me: string | null; to: string | null; onChange(to: string | null): void; disabled: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const able = whoMayApprove(approvers, me)
  const not = approvers.filter(({ versions }) => versions > 0)
  const mine = approvers.some(({ person, versions }) => person.id === me && versions === 0)
  return (
    <fieldset disabled={disabled} className="ask-people" data-approvers={able.length}>
      <legend className={LABEL}>{t('studio.releases.ask.who')}</legend>
      <div>
        {able.length > 1 && (
          <label data-approver="any">
            <input type="radio" name={id} checked={to === null} onChange={() => onChange(null)} />
            <span aria-hidden="true" className="ask-face"><Users className="size-4.5" strokeWidth={1.75} /></span>
            <span className="min-w-0 flex-1"><strong>{t('studio.releases.ask.any')}</strong><small>{t('studio.releases.ask.anyAbout', { count: able.length, number: formatNumber(able.length) })}</small></span>
          </label>
        )}
        {able.map((one) => (
          <label key={one.person.id} data-approver={one.person.id}>
            <input type="radio" name={id} checked={to === one.person.id} onChange={() => onChange(one.person.id)} />
            <Person approver={one} />
          </label>
        ))}
        {not.map((one) => <p key={one.person.id} data-cannot-approve={one.person.id}><Person approver={one}><Lock aria-hidden="true" className="size-4 shrink-0" /></Person></p>)}
      </div>
      {able.length === 0 && mine && <p className="text-label-sm" data-only-you="">{t(isUnknown ? 'studio.releases.ask.notYou' : 'studio.releases.ask.onlyYou')}</p>}
    </fieldset>
  )
}

/** A request that went out and was not answered. */
export interface Unanswered { version: number; words: string; forTests: boolean; focus: TakeFocus }

/** Where the words of a request wait until it is there. */
export const askPlace = (projectId: string, forTests: boolean): string => `release.${forTests ? 'tests' : 'ask'}.${projectId}`

/** The request is there after all: among what waits now, the one of this person about this version, with these words. */
export const arrivedOf = (open: readonly StudioRelease[], sent: Unanswered, me: string | null): StudioRelease | null => open.find((one) =>
  one.forTests === sent.forTests && one.againOf === undefined && one.projectVersion === sent.version && one.asked.by?.id === me && one.asked.words.trim() === sent.words.trim()) ?? null

export interface AskFormProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  page: Pick<StudioReleasePage, 'version' | 'approvers' | 'editors'>
  forTests: boolean
  onAsked(release: StudioRelease, focus: TakeFocus): void
  /** Nobody knows yet whether it is there. When it is, this form goes, and the page opens it. */
  onUnanswered(sent: Unanswered): void
  onChanged(): void
}

/** The form of a request. A press sends one, also when the answer to it is lost. */
export function AskForm({ client, params, page: { version, approvers, editors }, forTests, onAsked, onUnanswered, onChanged }: AskFormProps) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id ?? null
  const [words, setWords] = useUnsentText(askPlace(params.projectId, forTests))
  const [chosen, setChosen] = useState<string | null>(null)
  const [isTouched, setTouched] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(onChanged)
  const able = forTests ? [] : whoMayApprove(approvers, me)
  // somebody who was chosen may have changed something meanwhile, or left
  const to = able.length === 1 ? able[0]! : able.find(({ person }) => person.id === chosen) ?? null
  const name = to && nameOr(t, to.person)
  const submit = () => {
    setTouched(true)
    if (words.trim() === '') return
    void run('ask', async ({ focus }) => {
      const body = { version, words, forTests, ...(to && { to: to.person.id }) }
      const release = await once(body, (idempotencyKey) => client.call('studio.releases.ask', { params, body }, { idempotencyKey })).catch((caught: unknown) => {
        if (isUnanswered(caught)) onUnanswered({ version, words, forTests, focus })
        throw caught
      })
      setWords('')
      onAsked(release, focus)
    })
  }
  const Button = forTests ? SecondaryButton : PrimaryButton
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); submit() }} className="flex min-w-0 flex-col gap-4" data-ask-form={forTests ? 'tests' : 'real'}>
      {!forTests && approvers.length > 0 && <Approvers approvers={approvers} isUnknown={editors.unknown.length > 0} me={me} to={to?.person.id ?? null} onChange={setChosen} disabled={busy !== null} />}
      <WordsField
        name={forTests ? 'tests' : 'ask'} label={forTests ? t('studio.releases.tests.why') : name === null ? t('studio.releases.ask.why') : t('studio.releases.ask.whyNamed', { name })} hint={t(forTests ? 'studio.releases.tests.whyHint' : 'studio.releases.ask.whyHint')}
        value={words} onChange={setWords} isMissing={isTouched && words.trim() === ''} disabled={busy !== null}
      />
      <Refused error={error} />
      <Button type="submit" disabled={busy !== null} className={forTests ? 'w-fit' : 'min-h-11 w-full font-semibold'}>{busy ? t('studio.releases.ask.busy') : forTests ? t('studio.releases.tests.press') : name === null ? t('studio.releases.ask.press') : t('studio.releases.ask.pressNamed', { name })}</Button>
    </form>
  )
}

/** What stands at the side of the page: the request, or what is missing for it. `isAsked`: a request waits already, and the page says so above. */
export function AskCard({ missing, mayAsk, isAsked, ...form }: Omit<AskFormProps, 'forTests'> & { missing: number; mayAsk: boolean; isAsked: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  if (mayAsk && isAsked) return null
  return (
    <section aria-labelledby={id} className="ask-card" data-ask-card="">
      <h3 id={id}><Users aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={1.75} />{t('studio.releases.ask.title')}</h3>
      <div>
        {!mayAsk ? <p className="text-secondary" data-may-not-ask="">{t('studio.releases.ask.notForRole')}</p>
          : missing === 0 ? <AskForm {...form} forTests={false} />
          : <p className="font-medium" data-not-yet={missing}>{t('studio.releases.ask.notYet', { count: missing })}</p>}
      </div>
    </section>
  )
}
