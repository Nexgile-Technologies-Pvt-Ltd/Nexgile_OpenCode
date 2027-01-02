import type { Page } from '@playwright/test'

/** What the browser keeps of the chats without a workspace. */
export const keptChats = (page: Page): Promise<string> => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('nexgile-cowork', 1)
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const all = open.result.transaction('threads').objectStore('threads').getAll()
    all.onsuccess = () => resolve(JSON.stringify(all.result.map(({ turns }) => turns)))
  }
}))
