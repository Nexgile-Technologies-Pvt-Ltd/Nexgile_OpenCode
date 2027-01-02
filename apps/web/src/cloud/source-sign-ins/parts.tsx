/** What the account, the card of a chat and the page of a source show alike of a person's own sign-in there (CTL-7). */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PersonSignIn } from '@nexgile/platform-client'
import { dayHere, formatDateTime, formatLongDay, formatRelative } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { SettingsProblem } from '../../settings/settings-errors'
import { invalidPaths, isHandledBySession } from '../../shell/errors'
import { ENDINGS } from './message'
import { isSecretPart, partLabel, sourceProblem } from './model'
import type { OwnSignInSaid } from './use-own-sign-in'
import { useDrawnEachMinute } from '../../shell/use-now'

const day = (at: string): string => formatLongDay(at, dayHere(serverNow()))

/** Not while the page waits for the address of the window, or signs out. */
export const isBusy = (said: OwnSignInSaid | null): boolean => said?.at === 'opening' || said?.at === 'leaving'

/** "mia@acme.test, until 3 March", "Not signed in", or a chip that says since when it has ended. */
export function SignedInAs({ mine }: { mine: PersonSignIn }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  if (mine.state === 'none') return <span className="text-secondary" data-own-sign-in="none">{t('web.ownSignIns.notSignedIn')}</span>
  if (mine.state === 'ended') {
    return (
      <span className="inline-flex rounded-full bg-info-tint px-2 py-0.5 text-label-sm text-info" data-own-sign-in="ended" title={mine.endedAt ? formatDateTime(mine.endedAt) : undefined}>
        {mine.endedAt ? t('web.ownSignIns.endedAt', { when: formatRelative(mine.endedAt) }) : t('web.ownSignIns.ended')}
      </span>
    )
  }
  const who = mine.account ?? t('web.ownSignIns.signedIn')
  return (
    <span className="wrap-anywhere" data-own-sign-in="signed_in">
      <bdi>{who}</bdi>
      {mine.until && t('web.ownSignIns.until', { date: day(mine.until) })}
      {mine.signedInAt && (
        <span className="block text-secondary">
          {mine.lastUsedAt ? t('web.ownSignIns.since', { date: day(mine.signedInAt), used: formatRelative(mine.lastUsedAt) }) : t('web.ownSignIns.sinceUnused', { date: day(mine.signedInAt) })}
        </span>
      )}
    </span>
  )
}

/** On a phone, or where one presses with a finger, a button is as high as a thumb needs it. */
export const THUMB = 'max-sm:min-h-11 pointer-coarse:min-h-11'

/** Signs in, or out where the person is signed in. `name`: the source's, for who hears the button without what stands beside it. */
export function OwnSignInButton({ state, name, said, onSignIn, onSignOut }: { state: PersonSignIn['state']; name: string; said: OwnSignInSaid | null; onSignIn(): void; onSignOut(): void }) {
  const { t } = useTranslation()
  const isIn = state === 'signed_in'
  const busy = isBusy(said) ? t(said?.at === 'leaving' ? 'web.ownSignIns.people.ending' : 'web.ownSignIns.opening') : undefined
  const Button = isIn ? SecondaryButton : PrimaryButton
  return (
    <Button
      className={`shrink-0 whitespace-nowrap !px-3 !text-label-sm ${THUMB}`}
      disabled={!!busy}
      aria-busy={!!busy}
      aria-label={busy ?? t(isIn ? 'web.systemSignIn.signOutOf' : state === 'ended' ? 'web.systemSignIn.signInAgainAt' : 'web.systemSignIn.signInAt', { name })}
      onClick={isIn ? onSignOut : onSignIn}
      data-own-sign-in-button={state}
    >
      {busy ?? t(isIn ? 'web.systemSignIn.signOut' : state === 'ended' ? 'web.systemSignIn.signInAgain' : 'web.systemSignIn.signIn')}
    </Button>
  )
}

/** What there is to say about the sign-in that runs, or how it ended; nothing before it began. */
export function OwnSignInNotes({ said, onStartOver }: { said: OwnSignInSaid | null; onStartOver(): void }) {
  const { t } = useTranslation()
  if (!said || isBusy(said)) return null
  if (said.at === 'failed') return <ProblemNotice inline problem={said.problem} />
  if (said.at === 'ended') return <div data-press-result="" data-own-sign-in-ended={said.result}><Notice tone={said.result === 'ok' ? 'info' : 'error'}>{t(ENDINGS[said.result].text)}</Notice></div>
  return (
    <div role="status" data-press-result="" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-raised px-3 py-2 text-label-sm" data-own-sign-in-waits={said.at}>
      <span className="min-w-0 flex-1 basis-56">{t(said.at === 'blocked' ? 'web.systemSignIn.blocked' : 'web.systemSignIn.waiting')}</span>
      {said.at === 'blocked'
        ? <a href={said.url} target="_blank" rel="noopener" className={`inline-flex items-center font-medium text-accent underline underline-offset-2 ${THUMB}`}>{t('web.systemSignIn.continue')}</a>
        : <button type="button" className={`font-medium text-accent underline underline-offset-2 ${THUMB}`} onClick={onStartOver}>{t('web.systemSignIn.startOver')}</button>}
    </div>
  )
}

/**
 * A source that takes a key: each part of it has a field. The key goes to the platform, which tries it at the source before it keeps it, and nothing
 * shows it again. What was typed stays when the source does not take it.
 */
export function KeyDialog({ name, parts, onKey, onClose }: { name: string; parts: readonly string[]; onKey(key: Record<string, string>): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [isBusyNow, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<{ words: SettingsProblem; part?: string } | null>(null)
  const isComplete = parts.every((part) => typed[part]?.trim())

  async function send() {
    if (running.current || !isComplete) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await onKey(Object.fromEntries(parts.map((part) => [part, typed[part]!.trim()])))
    } catch (error) {
      if (isHandledBySession(error)) return
      const named = invalidPaths(error).map((path) => path.replace(/^key\./, ''))
      setProblem({ words: sourceProblem(error), part: parts.find((part) => named.includes(part)) })
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const words = problem && t(problem.words.key, problem.words.values)
  return (
    <SettingsDialog
      name="own-source-key"
      title={t('web.systemSignIn.signInAt', { name })}
      description={<p>{t('web.ownSignIns.key.intro', { name })}</p>}
      busy={isBusyNow}
      onClose={onClose}
      onSubmit={() => void send()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isBusyNow}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusyNow || !isComplete} aria-busy={isBusyNow} data-own-source-key-send="">
            {t(isBusyNow ? 'web.ownSignIns.key.trying' : 'web.systemSignIn.signIn')}
          </PrimaryButton>
        </>
      }
    >
      {parts.map((part, at) => (
        <TextField
          key={part}
          id={`${id}-${at}`}
          label={partLabel(part, t)}
          type={isSecretPart(part) ? 'password' : 'text'}
          value={typed[part] ?? ''}
          readOnly={isBusyNow}
          autoFocus={at === 0}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          // password managers offer to keep what a password field holds, as that of this page
          data-1p-ignore=""
          data-lpignore="true" {...(isSecretPart(part) && KEY_FIELD)}
          maxLength={8000}
          error={problem?.part === part ? words : null}
          onChange={(event) => setTyped((now) => ({ ...now, [part]: event.target.value }))}
          data-own-source-key={part}
        />
      ))}
      {problem && !problem.part && <Notice>{words}</Notice>}
    </SettingsDialog>
  )
}
