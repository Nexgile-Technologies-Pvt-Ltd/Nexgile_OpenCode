/**
 * The frame of `/sign-in`, `/sign-up` and the first page after a first sign-in: the form on the left on the page's own
 * white, the products (`AuthProducts`) or what the page gives as `aside` on the right on a very light grey, the links to
 * the legal pages at the bottom of the form's side. While the frame shows, the shell's header stands over the form's side
 * alone, without its line (`auth-card.css`). On a page narrower than 64rem the right side follows the form.
 */
import type { ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from '../shell/page-heading'
import { AuthProducts } from './AuthProducts'
import { AuthFooter } from './page-parts'
import './auth-card.css'

export function AuthCard({ title, description, step = 'start', aside, children }: {
  title: string
  description: ReactNode
  /** `start` also says who decides about access; the steps after it have one thing to do and leave that out. */
  step?: 'start' | 'next'
  aside?: ReactNode
  children: ReactNode
}) {
  const heading = usePageHeadingFocus()
  const { t } = useTranslation()

  return (
    <div className="auth-page font-sans text-foreground" data-auth-step={step}>
      <div className="auth-side">
        <div className="auth-card">
          <div className="auth-heading">
            <h1 ref={heading} tabIndex={-1} className="auth-title outline-none">{title}</h1>
            <p className="auth-description">{description}</p>
          </div>
          {children}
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
