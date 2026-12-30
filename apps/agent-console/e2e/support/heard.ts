/**
 * What a page gives to a screen reader, without one: where the focus goes, what the voice of the Console says (`src/ui/Voice.tsx`) and what comes into a box with
 * `role="alert"`. It says nothing about whether a browser and a screen reader read it out: that is what `e2e/by-ear` is for.
 *
 * `place` is what Orca says of the new place of the focus, as it was measured there: the names of the groups and dialogs that the focus has come into, its own name, and its
 * description. Two things keep it silent. When the element that had the focus goes away in the same moment, Orca has found the next one by itself, and says nothing of it.
 * When that element is shut off, because a dialog has opened, the names around the new place are left out.
 */
import type { BrowserContext, Page } from '@playwright/test'

export interface Heard {
  by: 'focus' | 'place' | 'voice' | 'alert'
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
    const named = (ids: string | null): string => (ids ?? '').split(' ').flatMap((id) => document.getElementById(id) ?? []).map(wordsOf).join(' ')
    const nameOf = (one: Element): string => named(one.getAttribute('aria-labelledby')) || (one.getAttribute('aria-label') ?? [...((one as HTMLInputElement).labels ?? [])].map(wordsOf).join(' '))
    const MOMENT_MS = 100
    const SOON_MS = 30
    let last: Element | null = null
    document.addEventListener('focusin', ({ target }) => {
      const [before, now] = [last, target as Element]
      last = now
      note('focus', wordsOf(now))
      setTimeout(() => {
        if (document.activeElement !== now || (before && !before.isConnected)) return
        const isShut = before !== null && now.closest('dialog') !== null && !now.closest('dialog')!.contains(before)
        const around: string[] = []
        for (let one = now.parentElement; one && !one.contains(before); one = one.parentElement) if (one.matches('dialog, form, [role=group]')) around.unshift(nameOf(one))
        for (const text of [...(isShut ? [] : around), nameOf(now) || wordsOf(now), named(now.getAttribute('aria-describedby'))]) note('place', text)
      }, MOMENT_MS)
    })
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
      for (const alert of alerts) {
        const words = wordsOf(alert)
        // a box that is no alert any more, because the voice says its words after a dialog (`src/ui/open-dialog.ts`), is not read out
        setTimeout(() => (alert.matches('[role=alert]') || !alert.isConnected) && note('alert', words), SOON_MS)
      }
    }).observe(document, { subtree: true, childList: true, characterData: true, attributeFilter: ['role'] })
  })
}

export const heardOn = (page: Page): Promise<Heard[]> => page.evaluate(() => (globalThis as unknown as { heardByEar: Heard[] }).heardByEar)

/** Whether a person heard all of it in this order, whatever else came in between. */
export function isHeardInOrder(sentences: readonly string[], hears: readonly RegExp[]): boolean {
  let at = 0
  for (const sentence of sentences) if (hears[at]?.test(sentence)) at += 1
  return at === hears.length
}
