import { useCallback, useState } from 'react'

/** News that the page reads this soon after a message is said with it: the region holds one text, and a screen reader reads what is in it. */
export const SAID_TOGETHER_MS = 1_000

export interface Said {
  text: string
  at: number
}

/** What is said when news of the list arrives: after the message of what the person just did, never in place of it. */
export function withNews(before: Said, news: string, now: number): Said {
  const isFresh = before.text !== '' && before.text !== news && now - before.at < SAID_TOGETHER_MS
  return { text: isFresh ? `${before.text} ${news}` : news, at: now }
}

/**
 * The text of a live region. `setAnnouncement` says what the person did, `announceNews` what the page found when it read the
 * list again, which the answer of the same request can bring too: a description is saved, and the picture was read meanwhile.
 */
export function useAnnouncement(): { announcement: string; setAnnouncement: (text: string) => void; announceNews: (text: string) => void } {
  const [said, setSaid] = useState<Said>({ text: '', at: 0 })
  const setAnnouncement = useCallback((text: string) => setSaid({ text, at: Date.now() }), [])
  const announceNews = useCallback((news: string) => {
    const now = Date.now()
    setSaid((before) => withNews(before, news, now))
  }, [])
  return { announcement: said.text, setAnnouncement, announceNews }
}
