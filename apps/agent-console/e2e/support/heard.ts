/**
 * What a page gives to a screen reader, without one: where the focus goes, what the voice of the Console says (`src/ui/Voice.tsx`) and what comes into a box with
 * `role="alert"`. It says nothing about whether a browser and a screen reader read it out: that is what `e2e/by-ear` is for.
 */
import type { BrowserContext, Page } from '@playwright/test'

export interface Heard {
  by: 'focus' | 'voice' | 'alert'
  text: string
}

/** Listens to each page that is opened from now on. */
export async function listen(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const heard: Heard[] = []
    Object.assign(globalThis, { heardByEar: heard })
    const wordsOf = (node: Node): string => (node.textContent ?? '').replace(/\s+/g, ' ').trim()
    const note = (by: Heard['by'], text: string): void => {
      if (text !== '') heard.push({ by, text })
    }
    document.addEventListener('focusin', ({ target }) => note('focus', wordsOf(target as Node)))
    new MutationObserver((changes) => {
      const alerts = new Set<Element>()
      for (const { target, addedNodes } of changes) {
        const place = target instanceof Element ? target : target.parentElement
        if (place?.closest('[role=status]')) for (const node of addedNodes) for (const sentence of node.childNodes) note('voice', wordsOf(sentence))
        for (const one of [place, ...addedNodes]) {
          if (!(one instanceof Element) || !one.isConnected) continue
          const around = one.closest('[role=alert]')
          for (const alert of around ? [around] : one.querySelectorAll('[role=alert]')) alerts.add(alert)
        }
      }
      for (const alert of alerts) note('alert', wordsOf(alert))
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
}

export const heardOn = (page: Page): Promise<Heard[]> => page.evaluate(() => (globalThis as unknown as { heardByEar: Heard[] }).heardByEar)
