import type { ReactNode } from 'react'
import { usePageHeadingFocus } from '../shell/page-heading'
import { AuthFooter } from './page-parts'
import './auth-card.css'

export function AuthCard({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const heading = usePageHeadingFocus()

  return (
    <div className="auth-page font-sans text-foreground">
      <div className="auth-card">
        <div className="auth-heading">
          <span className="auth-mark" aria-hidden="true">
            <img src="/favicon.svg" alt="" width="30" height="30" />
          </span>
          <h1 ref={heading} tabIndex={-1} className="auth-title outline-none">{title}</h1>
          <p className="auth-description">{description}</p>
        </div>
        {children}
      </div>
      <AuthFooter />
    </div>
  )
}
