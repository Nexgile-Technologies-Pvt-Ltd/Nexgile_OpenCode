/**
 * Nobody says yes to what does not stand there yet: that a letter behind it says that somebody was hurt, or has died, that somebody wants to be reached in another way, that only whoever writes says that it is so, that a system says otherwise, that a letter of theirs still waits for its answer, that it is far above the ones before, that it looks like something that was done already, that the system will cut or change something of it, that somebody has answered the customer already, that something else came for its case, that nothing proves who sent the email behind it, that this email is written to somebody else, that it waits for the morning, that a day in it can be another one, that nobody has finished it or that the agent has read an address of it nowhere, the text that others will read and the lines that change come a moment after the rest of a question, on a slow line several
 * seconds. The buttons come after them, so they do not move away under a finger either. Where the Runtime cannot give the lines now, the page says so in their place and asks again.
 */
import { useRef, useState } from 'react'
import { REAL_PEOPLE_CHECK } from '@nexgile/agent-spec/content'
import type { Approval } from './words.ts'

/** The words of its texts that mean another day when it goes out than when they were written. */
export const movedIn = (moving: Approval['moving']): NonNullable<Approval['moving']>['words'] => moving?.words.filter((word) => word.isMoved) ?? []

/** An area for tests, and somebody outside of the company would get it for real. */
export const isForReal = ({ checks }: Pick<Approval, 'checks'>): boolean => checks.some(({ name }) => name === REAL_PEOPLE_CHECK)

type StandsOut = Pick<Approval, 'checks' | 'danger' | 'died' | 'askedOtherwise' | 'letterWaits' | 'farAbove' | 'elsewhere' | 'mailSender' | 'mailInCopy' | 'notNow' | 'readsAlike' | 'putsBack' | 'keepsOtherwise' | 'twoWays' | 'oneOf' | 'promised' | 'otherDay' | 'notAttached' | 'cameIn' | 'speaksFor' | 'onlyClaimed' | 'standsOtherwise' | 'appointment' | 'nobodyReads' | 'unfinished' | 'papers' | 'moving' | 'unread' | 'answered' | 'isAnswer' | 'state' | 'cameAgain' | 'wanted'>
/** There is a notice at the top of it, or there can be one in a moment. */
export const standsOut = ({ checks, danger, died, askedOtherwise, letterWaits, farAbove, elsewhere, mailSender, mailInCopy, notNow, readsAlike, putsBack, keepsOtherwise, twoWays, oneOf, promised, otherDay, notAttached, cameIn, speaksFor, onlyClaimed, standsOtherwise, appointment, nobodyReads, unfinished, papers, moving, unread, answered, isAnswer, state, cameAgain, wanted }: StandsOut): boolean =>
  isForReal({ checks }) || danger.length > 0 || died.length > 0 || askedOtherwise !== null || letterWaits !== null || wanted !== null || farAbove.length > 0 || elsewhere !== null || mailSender !== null || mailInCopy || notNow !== null || readsAlike !== null || putsBack !== null || keepsOtherwise.length > 0 || twoWays.length > 0 || oneOf.length > 0 || promised !== null || otherDay !== null || notAttached !== null || cameIn !== null || speaksFor !== null || onlyClaimed !== null || standsOtherwise !== null || appointment !== null || nobodyReads.length > 0 || unfinished.length > 0 || papers?.isMixed === true || movedIn(moving).length > 0 || unread.length > 0 || answered.length > 0 || cameAgain !== null || (isAnswer && state === 'open')

export function useReadFirst(view: (StandsOut & Pick<Approval, 'shows' | 'push' | 'values'>) | null | undefined) {
  const [read, setRead] = useState({ far: false, text: false, change: false })
  const isAsked = view != null && view.state === 'open' && view.values === 'shown'
  const wasRead = useRef(false)
  // what comes for the case while the page is open takes no button away, and nothing that somebody has begun to write: that is said beside the yes (`came/use-meanwhile.ts`)
  if (isAsked) wasRead.current ||= (read.far || !standsOut(view)) && (read.text || view.shows === null) && (read.change || view.push === null)
  return {
    /** What goes out stands there, or there is nothing of the kind. */
    isRead: !isAsked || wasRead.current,
    onFar: () => setRead((now) => ({ ...now, far: true })),
    onText: () => setRead((now) => ({ ...now, text: true })),
    onChange: () => setRead((now) => ({ ...now, change: true })),
  }
}
