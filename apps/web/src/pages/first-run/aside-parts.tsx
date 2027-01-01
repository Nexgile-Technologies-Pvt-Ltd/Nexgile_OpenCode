/** What the cards beside the first pages are made of: the first page itself, and the page of an invitation. */
import { useId, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { InvitableRole } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import './first-run.css'

export type Note = [Icon: LucideIcon, text: string]

/** What each role may do, in one line. */
export const ROLE_DOES = {
  owner: 'web.firstRun.role.owner',
  admin: 'web.firstRun.role.admin',
  editor: 'web.firstRun.role.editor',
  viewer: 'web.firstRun.role.viewer',
} as const satisfies Record<InvitableRole | 'owner', string>

export const initial = (name: string) => Array.from(name.trim())[0]?.toUpperCase() ?? ''

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="first-run-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

export function Card({ name, icon, line, chip, children }: { name: string; icon?: ReactNode; line?: string | null; chip?: ReactNode; children: ReactNode }) {
  return (
    <div className="first-run-card">
      <div className="first-run-head">
        <span aria-hidden="true" className="first-run-mark">{icon ?? initial(name)}</span>
        <div className="min-w-0 flex-1">
          <p className="first-run-name line-clamp-2" title={name} data-first-run-name="" {...nameProps(name)} />
          {line && <p className="truncate text-label text-secondary">{line}</p>}
        </div>
        {chip}
      </div>
      {children}
    </div>
  )
}

/** The column beside the form: a title, one line, the card, and what is good to know. */
export function Aside({ title, line, notes, kind, children }: { title: string; line: string; notes: readonly Note[]; kind: string; children: ReactNode }) {
  const id = useId()
  return (
    <aside className="auth-aside" aria-labelledby={id} data-first-run-aside={kind}>
      <div>
        <h2 id={id} className="first-run-title">{title}</h2>
        <p className="first-run-line">{line}</p>
        {children}
        <ul className="first-run-notes">
          {notes.map(([Icon, text]) => (
            <li key={text}><Icon aria-hidden="true" size={18} strokeWidth={1.8} /><span>{text}</span></li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
