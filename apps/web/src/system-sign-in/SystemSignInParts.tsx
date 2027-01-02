/** What the pages show of a person's own sign-in at a system: the button, and what there is to say while the window is open. */
import { useTranslation } from 'react-i18next'
import type { OAuthDoneResult, SystemSignInState } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { SpecsProblemNotice } from '../specs/components/parts'
import { SYSTEM_SIGN_IN_WORDS } from './message'
import type { SignInSaid } from './use-system-sign-in'

/** The button's words: a person who was signed in before does it again. */
export const signInKey = (mine: Exclude<SystemSignInState, 'done'>): string => (mine === 'ended' ? 'web.systemSignIn.signInAgain' : 'web.systemSignIn.signIn')

/** Whether the person can be asked to press the button now: not while the page waits for the address of the window, or signs out. */
export const isBusy = (said: SignInSaid | null): boolean => said?.at === 'opening' || said?.at === 'leaving'

/** Signs in, or out where the person is signed in. `name`: the system's, for who hears the button without what stands beside it. */
export function SystemSignInButton({ mine, name, said, onSignIn, onSignOut, disabled = false }: { mine: SystemSignInState; name: string; said: SignInSaid | null; onSignIn(): void; onSignOut(): void; disabled?: boolean }) {
  const { t } = useTranslation()
  const isIn = mine === 'done'
  return (
    <SecondaryButton
      className="shrink-0 whitespace-nowrap !px-3 !text-label-sm"
      disabled={disabled || isBusy(said)}
      aria-label={t(isIn ? 'web.systemSignIn.signOutOf' : mine === 'ended' ? 'web.systemSignIn.signInAgainAt' : 'web.systemSignIn.signInAt', { name })}
      onClick={isIn ? onSignOut : onSignIn}
      data-system-sign-in={mine}
    >
      {t(isIn ? 'web.systemSignIn.signOut' : signInKey(mine))}
    </SecondaryButton>
  )
}

/** What there is to say about the sign-in that runs, or how it ended; nothing before it began. `endings`: what a page says in words of its own. */
export function SystemSignInNotes({ said, onStartOver, endings = {} }: { said: SignInSaid | null; onStartOver(): void; endings?: Partial<Record<OAuthDoneResult, string>> }) {
  const { t } = useTranslation()
  if (!said || said.at === 'opening' || said.at === 'leaving') return null
  if (said.at === 'failed') return <SpecsProblemNotice problem={said.problem} />
  if (said.at === 'ended') return <div data-press-result="" data-system-sign-in-ended={said.result}><Notice tone={said.result === 'ok' ? 'info' : 'error'}>{endings[said.result] ?? t(SYSTEM_SIGN_IN_WORDS[said.result].text)}</Notice></div>
  return (
    <div role="status" data-press-result="" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-system-sign-in-waits={said.at}>
      <span className="min-w-0 flex-1 basis-56">{t(said.at === 'blocked' ? 'web.systemSignIn.blocked' : 'web.systemSignIn.waiting')}</span>
      {said.at === 'blocked'
        ? <a href={said.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-2">{t('web.systemSignIn.continue')}</a>
        : <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={onStartOver}>{t('web.systemSignIn.startOver')}</button>}
    </div>
  )
}
