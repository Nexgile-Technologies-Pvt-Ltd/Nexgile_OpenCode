import { useCallback, useEffect, useRef, useState } from 'react'

type Card = 'info' | 'export' | 'actions'

function stylePopup(popup: Window) {
  const doc = popup.document
  const stylesReady: Promise<void>[] = []
  const base = doc.createElement('base')
  base.href = document.baseURI
  doc.head.append(base)
  for (const attr of Array.from(document.documentElement.attributes)) {
    doc.documentElement.setAttribute(attr.name, attr.value)
  }
  for (const sheet of Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style'))) {
    const copy = doc.importNode(sheet, true)
    if (sheet instanceof HTMLLinkElement && new URL(sheet.href).origin === location.origin) {
      stylesReady.push(new Promise<void>(resolve => {
        copy.addEventListener('load', () => resolve(), { once: true })
        copy.addEventListener('error', () => resolve(), { once: true })
      }))
    }
    doc.head.append(copy)
  }
  // Keep the theme on the card, including scenic themes. Only the host canvas is clear.
  // One alpha level on the backdrop lets it receive outside clicks on Windows.
  const canvas = doc.createElement('style')
  canvas.textContent = `
    html { background: transparent !important }
    html::before, html::after { content: none !important }
    body { margin: 0; background: rgba(0,0,0,0.004) !important }
  `
  doc.head.append(canvas)
  return Promise.all(stylesReady)
}

export function useSessionHeaderPopup(native: boolean, sessionId: string) {
  const [card, setCard] = useState<Card | null>(null)
  const [container, setContainer] = useState<HTMLElement>()
  const host = useRef<Window | null>(null)
  const close = useCallback(() => {
    const popup = host.current
    host.current = null
    setCard(null)
    setContainer(undefined)
    // Let React remove its portal and return focus to the trigger first.
    if (popup) setTimeout(() => { if (host.current !== popup) popup.close() }, 0)
  }, [])

  useEffect(() => {
    const unload = () => host.current?.close()
    window.addEventListener('pagehide', unload)
    return () => {
      window.removeEventListener('pagehide', unload)
      close()
    }
  }, [native, sessionId, close])

  function change(next: Card, open: boolean) {
    if (!open) {
      if (card === next) close()
      return
    }
    if (native && !host.current && window.electronAPI.sessionPopupName) {
      const name = window.electronAPI.sessionPopupName + ':' + crypto.randomUUID()
      const popup = window.open('about:blank', name)
      if (popup) {
        host.current = popup
        const stylesReady = stylePopup(popup)
        popup.document.addEventListener('pointerdown', e => {
          if (!(e.target as Element).closest('[data-radix-popper-content-wrapper]')) close()
        }, true)
        popup.addEventListener('pagehide', () => { if (host.current === popup) close() }, { once: true })
        setContainer(popup.document.body)
        const revealWhenPlaced = () => {
          if (host.current !== popup || popup.closed) return
          const bounds = popup.document.querySelector('[data-session-header-popup][data-state="open"]')?.getBoundingClientRect()
          if (!bounds || bounds.width === 0 || bounds.height === 0 || bounds.right <= 0 || bounds.bottom <= 0) {
            window.requestAnimationFrame(revealWhenPlaced)
            return
          }
          // Allow the positioned card and clear backdrop to be painted together.
          window.requestAnimationFrame(() => {
            if (host.current === popup && !popup.closed) window.electronAPI.revealSessionPopup(name)
          })
        }
        void stylesReady.then(() => window.requestAnimationFrame(revealWhenPlaced))
      }
    }
    setCard(next)
  }
  return { card, change, container }
}
