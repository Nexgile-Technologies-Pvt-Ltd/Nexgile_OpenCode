/** The frame of what somebody has to decide or to answer in a conversation: what it is about, how it stands, and what is needed for the decision. */
import { useId, type ReactNode } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import type { Tone } from '../../runs/sentence.ts'
import type { InboxPlace } from '../../inbox/pages/parts.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Said } from '../../ui/Voice.tsx'
import type { Standing } from '../words.ts'

export interface TalkPlace {
  area: Pick<AreaOfMe, 'id' | 'roles' | 'features'>
  me: { id: string; name: string }
}

/** What the parts of the inbox need to know, when they stand in a conversation: nothing goes on to a next one. */
export const inboxIn = ({ area, me }: TalkPlace): InboxPlace => ({ area, me, search: '', goOn: async () => {} })

const PILLS: Record<Tone, string> = {
  plain: 'bg-fill-hover text-secondary',
  good: 'bg-success-tint text-success',
  waiting: 'bg-info-tint text-info',
  bad: 'bg-destructive-tint text-destructive',
}

export function Card({ title, standing, isMine, of, children }: { title: string; standing: Standing; /** It waits for the person who reads. */ isMine: boolean; /** The id of what tells it apart from another one with the same title. */ of?: string; children?: ReactNode }) {
  const id = useId()
  return (
    <section data-card aria-labelledby={id} aria-describedby={of} className={`flex max-w-2xl min-w-0 flex-col gap-3 rounded-xl border bg-paper px-4 py-3 ${isMine ? 'border-info/60' : 'border-subtle'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} tabIndex={-1} className="flex min-w-0 items-start gap-2 text-label-lg font-semibold">
          <Icon name="shield" className="mt-0.5 text-accent" />
          <span className="min-w-0 break-words">{title}</span>
        </h2>
        <Said isAside className={`rounded-full px-3 py-0.5 text-label font-medium ${PILLS[standing.tone]}`}>
          {standing.words}
        </Said>
      </div>
      {children}
    </section>
  )
}
