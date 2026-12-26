import type { ReactNode } from 'react'
import { Bot, FileText, MessagesSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { usePageHeadingFocus } from '../shell/page-heading'
import { AuthFooter } from './page-parts'
import './auth-card.css'

const products = [
  ['agents', MessagesSquare, 'web.entry.cowork'],
  ['specs', FileText, 'web.entry.specs'],
  ['studio', Bot, 'web.entry.studio'],
] as const

export function AuthCard({ title, description, verifying, children }: { title: string; description: string; verifying?: boolean; children: ReactNode }) {
  const heading = usePageHeadingFocus()
  const { t } = useTranslation()

  return (
    <div className="auth-page font-sans text-foreground">
      <div className="auth-layout">
        <aside className="auth-intro" aria-label={t('web.shell.products.label')}>
          <p className="auth-slogan">{t('web.entry.signIn')} <span>{t('web.entry.headline')}</span></p>
          <ul>
            {products.map(([area, Icon, descriptionKey]) => (
              <li key={area}>
                <span className="auth-icon" data-area={area}><Icon aria-hidden="true" size={23} strokeWidth={1.75} /></span>
                <div><strong>{t(`web.shell.products.${area}`)}</strong><p>{t(descriptionKey)}</p></div>
              </li>
            ))}
          </ul>
        </aside>
        <div className="auth-card">
          <div className="auth-heading">
            <span className="auth-mark" aria-hidden="true">
              <img src="/favicon.svg" alt="" width="30" height="30" />
            </span>
            <h1 ref={heading} tabIndex={-1} className="auth-title outline-none">{verifying ? t('web.entry.verify') : title}</h1>
            {!verifying && <p className="auth-description">{description}</p>}
          </div>
          {children}
        </div>
      </div>
      <AuthFooter />
    </div>
  )
}
