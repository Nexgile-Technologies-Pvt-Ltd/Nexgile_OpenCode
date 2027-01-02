/** Something can come while somebody has the question open. Their yes is for what they have read, so it says which one that was, and with another one the page asks them to read that first. */
import { useState } from 'react'
import type { Approval } from '../inbox/words.ts'

export interface Meanwhile {
  /** What goes with a yes: the last one that stood there when they saw the buttons, or that they say they have read. */
  body: { cameAgain?: number }
  /** Something has come that did not stand there when they began to read. */
  isNewer: boolean
  /** They have read it. */
  read(): void
}

export function useMeanwhile({ cameAgain }: Pick<Approval, 'cameAgain'>): Meanwhile {
  const came = cameAgain?.came ?? 0
  const [seen, setSeen] = useState(came)
  return { body: seen > 0 ? { cameAgain: seen } : {}, isNewer: came > seen, read: () => setSeen(came) }
}
