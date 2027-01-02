/**
 * Nobody says yes to what does not stand there yet: that it is far above the ones before, that it looks like something that was done already, that somebody has answered the customer already, that nothing proves who sent the email behind it, that a day in it can be another one or that nobody has finished it, the text that others will read and the lines that change come a moment after the rest of a question, on a slow line several
 * seconds. The buttons come after them, so they do not move away under a finger either. Where the Runtime cannot give the lines now, the page says so in their place and asks again.
 */
import { useState } from 'react'
import type { Approval } from './words.ts'

type StandsOut = Pick<Approval, 'farAbove' | 'mailSender' | 'readsAlike' | 'twoWays' | 'unfinished' | 'answered' | 'isAnswer' | 'state'>
/** There is a notice at the top of it, or there can be one in a moment. */
export const standsOut = ({ farAbove, mailSender, readsAlike, twoWays, unfinished, answered, isAnswer, state }: StandsOut): boolean =>
  farAbove.length > 0 || mailSender !== null || readsAlike !== null || twoWays.length > 0 || unfinished.length > 0 || answered.length > 0 || (isAnswer && state === 'open')

export function useReadFirst(view: (StandsOut & Pick<Approval, 'shows' | 'push' | 'values'>) | null | undefined) {
  const [read, setRead] = useState({ far: false, text: false, change: false })
  return {
    /** What goes out stands there, or there is nothing of the kind. */
    isRead: !view || view.state !== 'open' || view.values !== 'shown' || ((read.far || !standsOut(view)) && (read.text || view.shows === null) && (read.change || view.push === null)),
    onFar: () => setRead((now) => ({ ...now, far: true })),
    onText: () => setRead((now) => ({ ...now, text: true })),
    onChange: () => setRead((now) => ({ ...now, change: true })),
  }
}
