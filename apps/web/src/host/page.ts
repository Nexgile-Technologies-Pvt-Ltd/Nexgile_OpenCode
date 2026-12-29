/**
 * The browser's side of `WebPage` (methods/types.ts). Every member reads `window` or `document`
 * when it is called, so the host can be made before the page has loaded, and in tests.
 */
import { toast } from '@/lib/host-toast'
import { insertAsStep } from '@nexgile/ui/one-step'
import type { BroadcastChannelLike, HostToast, NotificationApi, WebPage } from './methods/types'

/**
 * The class of the host's notices: their sentence, path or reference is what the person needs, so
 * `index.css` lets their title wrap and their description run to four lines, where the app's own
 * toasts keep one line (design spec D10). A busy upload's wait and a storage failure's reference
 * were cut off at 356 px (WEB-14).
 */
export const HOST_NOTICE_CLASS = 'web-host-notice'

/** Whether another notice on the page holds these words, as its title ("Couldn't remove the file: You can only view …") or under it. */
export function isSaid(message: string, toasts: ReadonlyArray<object>, ownId?: string | number): boolean {
  return toasts.some(shown => {
    const { id, title, description } = shown as { id?: string | number; title?: unknown; description?: unknown }
    return id !== ownId && [title, description].some(text => typeof text === 'string' && text.includes(message))
  })
}

export function showToast(notice: HostToast): void {
  if (!notice.unlessSaid) return show(notice)
  // The screen hears of the failure after this call: it has said what it wants to say by the next task
  setTimeout(() => { if (!isSaid(notice.message, toast.getToasts(), notice.id)) show(notice) }, 0)
}

function show({ message, description, kind, action, secondaryAction, sticky, id, onDismiss }: HostToast): void {
  const options = {
    description,
    className: HOST_NOTICE_CLASS,
    // A notice shown again with its id replaces the one on screen (an upload's progress, WEB-14);
    // sonner keeps the old buttons unless the new options name theirs, so both slots are always set
    ...(id !== undefined ? { id, action: undefined, cancel: undefined } : {}),
    ...(onDismiss ? { onDismiss: () => onDismiss(), onAutoClose: () => onDismiss() } : {}),
    ...(sticky ? { duration: Number.POSITIVE_INFINITY, closeButton: true } : {}),
    ...(action ? { action: { label: action.label, onClick: (event: { preventDefault(): void }) => { action.onClick(); if (action.keepOpen) event.preventDefault() } } } : {}),
    ...(secondaryAction ? { cancel: { label: secondaryAction.label, onClick: secondaryAction.onClick } } : {}),
  }
  if (kind === 'error') toast.error(message, options)
  else toast(message, options)
}

export function browserPage(): WebPage {
  return {
    href: () => window.location.href,
    assign: url => window.location.assign(url),
    openTab: url => {
      window.open(url, '_blank', 'noopener')
    },
    openExternal: url => {
      if (/^https?:/i.test(url.trim())) {
        window.open(url.trim(), '_blank', 'noopener,noreferrer')
        return
      }
      const link = document.createElement('a')
      link.href = url.trim()
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      document.body.appendChild(link)
      link.click()
      link.remove()
    },
    tryOpenTab: url => {
      // Opened blank first, so the page never sees this one as its opener
      const opened = window.open('about:blank', '_blank')
      if (!opened) return false
      try {
        opened.opener = null
        opened.location.href = url
      } catch {
        opened.close()
        return false
      }
      return true
    },
    focus: () => window.focus(),
    closeTab: () => window.close(),
    isFullscreen: () => Boolean(document.fullscreenElement),
    isHidden: () => document.visibilityState === 'hidden',
    getTitle: () => document.title,
    setTitle: title => {
      document.title = title
    },
    execCommand: (command, value) => {
      try {
        return command === 'insertText' ? insertAsStep(value ?? '') : document.execCommand(command, false, value)
      } catch {
        return false
      }
    },
    readClipboardText: () => (navigator.clipboard?.readText ? navigator.clipboard.readText() : Promise.reject(new Error('No clipboard'))),
    writeClipboardText: text => (navigator.clipboard?.writeText ? navigator.clipboard.writeText(text) : Promise.reject(new Error('No clipboard'))),
    storage: () => {
      try {
        // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps its per-browser choices here (WEB-02); it has no preferences file
        return window.localStorage
      } catch {
        return null
      }
    },
    notificationApi: () => (typeof Notification === 'undefined' ? undefined : (Notification as unknown as NotificationApi)),
    broadcastChannel: name => {
      try {
        return typeof BroadcastChannel === 'undefined' ? null : (new BroadcastChannel(name) as BroadcastChannelLike)
      } catch {
        return null
      }
    },
    toast: showToast,
    dismissToast: id => {
      toast.dismiss(id)
    },
    downloadUrl: url => {
      // The signed URL answers with `Content-Disposition: attachment`, so following it saves the
      // file and leaves the page where it is; `rel` keeps the storage service from seeing an opener
      const link = document.createElement('a')
      link.href = url
      link.rel = 'noopener noreferrer'
      link.hidden = true
      document.body.appendChild(link)
      link.click()
      link.remove()
    },
  }
}

/** How long a file chooser offered by a toast waits for its click. */
const PICK_OFFER_MS = 60_000

/**
 * The browser's file chooser, from a hidden `<input type="file">`. The browser opens it only
 * shortly after the person's click (the paperclip or "Add files" button, before the runner round
 * trip); once that has passed, a toast offers "Choose files" so the chooser opens from a click of
 * its own. Closing the chooser (`cancel`, every supported browser) answers null.
 */
export function browserPickFiles(page: Pick<WebPage, 'toast'>, labels: { offer: string; choose: string }) {
  return (options: { multiple: boolean; accept?: string }): Promise<File[] | null> =>
    new Promise(resolve => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = options.multiple
      if (options.accept) input.accept = options.accept
      input.hidden = true
      input.setAttribute('aria-hidden', 'true')
      input.tabIndex = -1
      let settled = false
      let offerTimer: ReturnType<typeof setTimeout> | undefined
      const finish = (files: File[] | null) => {
        if (settled) return
        settled = true
        if (offerTimer) clearTimeout(offerTimer)
        input.remove()
        resolve(files)
      }
      input.addEventListener('change', () => finish(input.files ? Array.from(input.files) : null), { once: true })
      input.addEventListener('cancel', () => finish(null), { once: true })
      document.body.appendChild(input)
      const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation
      if (activation && !activation.isActive) {
        page.toast({ message: labels.offer, action: { label: labels.choose, onClick: () => { if (offerTimer) clearTimeout(offerTimer); input.click() } } })
        offerTimer = setTimeout(() => finish(null), PICK_OFFER_MS)
        return
      }
      input.click()
    })
}
