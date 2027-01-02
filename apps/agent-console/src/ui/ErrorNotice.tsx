import { useLayoutEffect } from 'react'
import { type ApiError, DISK_FULL, NO_CHANGES, ONLY_LOOK, RUNTIME_FULL, VALUE_LOST } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { useConnection, useConsole, useTexts } from '../state/console.tsx'
import { Notice } from './Notice.tsx'
import { AsWhom } from './AsWhom.tsx'
import { visible } from './outside.ts'
import { Said } from './Voice.tsx'

const WORDS: Record<string, TextKey> = {
  not_found: 'shell.error.notFound',
  forbidden: 'shell.error.forbidden',
  conflict: 'shell.error.conflict',
  not_signed_in: 'shell.error.notSignedIn',
  page_closed: 'shell.error.pageClosed',
  bad_request: 'shell.error.notTaken',
  too_large: 'shell.error.tooLarge',
  too_large_on_the_way: 'shell.error.tooLargeOnTheWay',
  too_many: 'shell.error.tooOften',
  unavailable: 'shell.error.notNow',
}

/** Where the reason says more than the code. */
const WHY: Record<string, TextKey> = {
  [DISK_FULL]: 'shell.error.diskFull',
  [NO_CHANGES]: 'shell.error.noChanges',
  [RUNTIME_FULL]: 'shell.error.runtimeFull',
  [ONLY_LOOK]: 'shell.error.onlyLook',
  [VALUE_LOST]: 'shell.error.valueLost',
  check_away: 'shell.error.checkAway',
  names_not_possible: 'shell.error.notLookedAt',
  not_looked_at: 'shell.error.notLookedAt',
  key_missing: 'shell.error.keyMissing',
  people: 'shell.error.people',
  reports_wait: 'shell.error.notNow',
  still_counting: 'shell.error.notNow',
}
/** What these say is a guess. With a reason the Runtime knows it better, unless the reason says the same. */
const GUESSES: readonly string[] = ['conflict', 'forbidden', 'too_many']
const AS_GUESSED: readonly string[] = ['not_allowed', 'behind', 'changed', 'changed_again', 'closed', 'ended', 'is_over', 'not_open', 'not_waiting', 'older_number', 'over', 'taken', 'too_often']

type Said = Pick<ApiError, 'code' | 'requestId'> & { reason?: string | null; message?: string; roles?: ApiError['roles'] }

/** A reason for which the Console has no words of its own. */
const isNews = ({ code, reason }: Said): boolean => !!reason && code !== 'not_signed_in' && !Object.hasOwn(WHY, reason) && !AS_GUESSED.includes(reason)

/** The same in one sentence, for a place that has more to say. */
export const errorText = (error: Said): TextKey => WHY[error.reason ?? ''] ?? (isNews(error) && GUESSES.includes(error.code) ? 'shell.error.couldNot' : WORDS[error.code]) ?? 'shell.error.other'

/** Why the Runtime said no, read out as soon as it stands there. `isPage`: to what the address of a page asks for, and not to something that a person sent. */
export function ErrorNotice({ error, isPage = false }: { error: Said; isPage?: boolean }) {
  return (
    <div role="alert" data-not-yet={isPage ? '' : undefined}>
      <ErrorWords error={error} isPage={isPage} />
    </div>
  )
}

/** The same for a place that is read out itself, because it has other sentences too. The number is the one under which the log of the Runtime has more. */
export function ErrorWords({ error, isPage = false }: { error: Said; isPage?: boolean }) {
  const { t } = useTexts()
  const { answers } = useConsole()
  useLayoutEffect(() => answers.says(error, isPage), [answers, error, isPage])
  const wasSignedOut = useWasSignedOut(error)
  const words = isPage && error.code === 'bad_request' ? 'shell.error.badAddress' : errorText(error)
  // a sentence for people, and the Runtime speaks English
  const says = !wasSignedOut && isNews(error) ? error.message : ''
  return (
    <Notice kind="bad" title={t(wasSignedOut ? 'shell.error.wasSignedOut' : words)}>
      {says ? <p lang="en" className="wrap-anywhere">{visible(says)}</p> : !wasSignedOut && words === 'shell.error.notTaken' && <p>{t('shell.error.notTaken.more')}</p>}
      {isPage && !wasSignedOut && (error.code === 'not_found' || error.code === 'forbidden') && <AsWhom roles={error.roles} />}
      {!wasSignedOut && error.requestId && <p className="wrap-anywhere text-secondary">{t('shell.error.number', { number: error.requestId })}</p>}
    </Notice>
  )
}

/** The session was over when it was sent, and the person has signed in again since: the page goes on, and what it says about them would be wrong. */
export const useWasSignedOut = (error: Pick<Said, 'code'> | null): boolean => !useConnection().signedOut && error?.code === 'not_signed_in'
