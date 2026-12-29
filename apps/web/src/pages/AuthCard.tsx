/**
 * Shared by sign-in, sign-up and first run. The product preview or custom aside sits
 * beside the form on wide screens. Legal links span the full width below both.
 */
import { useLayoutEffect, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from '../shell/page-heading'
import { AuthProducts } from './AuthProducts'
import { browserZoom } from './browser-zoom'
import { AuthFooter } from './page-parts'
import './auth-card.css'

export function AuthCard({ title, description, step = 'start', aside, children }: {
  title: string
  description?: ReactNode
  /** `start` also says who decides about access; the steps after it have one thing to do and leave that out. */
  step?: 'start' | 'next'
  aside?: ReactNode
  children: ReactNode
}) {
  useLayoutEffect(() => {
    const shell = document.querySelector<HTMLElement>('[data-shell-frame]')
    if (!shell || !window.matchMedia('(pointer: fine)').matches) return

    // The form keeps its size when the browser zooms. Read again at each change of the window: it may have been moved to
    // a screen with another scale, or got a sidebar. Resizing the window itself still reflows the form.
    const syncScale = () => {
      const zoom = browserZoom(window)
      if (zoom === 1) shell.style.removeProperty('zoom')
      else shell.style.setProperty('zoom', String(1 / zoom))
    }

    syncScale()
    window.addEventListener('resize', syncScale)
    return () => {
      window.removeEventListener('resize', syncScale)
      shell.style.removeProperty('zoom')
    }
  }, [])

  const heading = usePageHeadingFocus()
  const { t } = useTranslation()

  return (
    <div className="auth-page font-sans text-foreground" data-auth-step={step}>
      <div className="auth-side">
        <div className="auth-card">
          <div className="auth-panel">
            <div className="auth-heading">
              <h1 ref={heading} tabIndex={-1} className="auth-title outline-none">{title}</h1>
              {description && <p className="auth-description">{description}</p>}
            </div>
            {children}
          </div>
          {step === 'start' && (
            <p className="auth-promise">
              <ShieldCheck aria-hidden="true" size={18} strokeWidth={1.8} />
              <span>{t('web.entry.promise')}</span>
            </p>
          )}
        </div>
      </div>
      {aside ?? <AuthProducts />}
      <AuthFooter />
    </div>
  )
}
