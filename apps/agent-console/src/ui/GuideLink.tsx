import { partGuide } from '@nexgile/agent-spec/parts'
import type { ReactNode } from 'react'

/** The way to a guide in `docs/agents`, such as `models` or `files#files-of-old-office-programs`. */
export const GuideLink = ({ guide, children }: { guide: string; children: ReactNode }) => (
  <a href={partGuide(guide)} target="_blank" rel="noreferrer" className="underline underline-offset-2">
    {children}
  </a>
)
