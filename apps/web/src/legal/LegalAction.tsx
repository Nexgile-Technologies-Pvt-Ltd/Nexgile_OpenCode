import type { ReactNode } from 'react'
import { LegalLinks } from './LegalLinks'
import './legal.css'

/** A short legal task, such as confirming a change to email preferences. */
export function LegalAction({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className="legal-page flex min-h-full flex-col">
      <div className="legal-width flex-1 py-4 sm:py-6">
        <div className={`legal-action flex w-full min-w-0 flex-col gap-5 ${className}`}>
          {children}
        </div>
      </div>
      <footer className="legal-width border-t border-border py-8">
        <LegalLinks />
      </footer>
    </div>
  )
}
