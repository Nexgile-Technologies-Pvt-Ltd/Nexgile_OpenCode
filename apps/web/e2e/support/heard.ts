/**
 * What somebody hears who does not see the page, without a screen reader: the sentences of the voice of the app (`src/shell/voice.ts`), what comes into a live place of its
 * own (`aria-live`, `role="alert"`), and where the focus is. What a real screen reader makes of it is tested by ear (`e2e/by-ear`).
 */
import type { Page } from '@playwright/test'

declare global { interface Window { __heard?: string[] } }

/** Before the first page is opened. */
export const listen = (page: Page): Promise<unknown> => page.addInitScript(() => {
  const heard: string[] = window.__heard = []
  const words = (of: Element | null) => (of?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const last = new WeakMap<Element, string>()
  let voice = ''
  const OWN = '[role="alert"], [aria-live="polite"], [aria-live="assertive"]'
  new MutationObserver((changes) => {
    const now = document.querySelector<HTMLElement>('body > [data-voice]')?.dataset.voice ?? ''
    if (now && now !== voice) heard.push(now)
    voice = now
    const places = new Set<Element>()
    for (const { target, addedNodes } of changes) {
      const around = (target instanceof Element ? target : target.parentElement)?.closest(OWN)
      if (around) places.add(around)
      // only an alert is read when it comes together with its words
      for (const node of addedNodes) if (node instanceof Element) for (const one of [node, ...node.querySelectorAll('[role="alert"]')]) if (one.matches('[role="alert"]')) places.add(one)
    }
    for (const place of places) {
      if (place.closest('body > [data-voice]')) continue
      const text = words(place)
      if (text && last.get(place) !== text) heard.push(text)
      last.set(place, text)
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-voice'] })
})

/** What was said since `forget`, in its order. */
export const heard = (page: Page): Promise<string[]> => page.evaluate(() => [...window.__heard!])
export const forget = (page: Page): Promise<void> => page.evaluate(() => void (window.__heard!.length = 0))
