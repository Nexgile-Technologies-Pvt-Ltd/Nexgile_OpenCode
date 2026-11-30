/**
 * The browser's side of `WebPage` (methods/types.ts). Every member reads `window` or `document`
 * when it is called, so the host can be made before the page has loaded, and in tests.
 */
import { toast } from '@/lib/host-toast'
import type { BroadcastChannelLike, HostToast, NotificationApi, WebPage } from './methods/types'

function showToast({ message, description, kind, action, secondaryAction, sticky }: HostToast): void {
  const options = {
    description,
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
        return document.execCommand(command, false, value)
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
