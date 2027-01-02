/** The dialogs of CMP-5, read when somebody opens the first one: what is taken, what can be chosen, and what is given. */
import { Suspense } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import type { StudioGiven, StudioSaved, StudioSharedKey, StudioTakeEffect } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'

const TakeDialog = lazyPart(() => import('./TakeDialog').then(({ TakeDialog: dialog }) => ({ default: dialog })))
const ChooseDialog = lazyPart(() => import('./ChooseDialog').then(({ ChooseDialog: dialog }) => ({ default: dialog })))
const GiveDialog = lazyPart(() => import('./GiveDialog').then(({ GiveDialog: dialog }) => ({ default: dialog })))

/** `keys` null: every newer text, or for `give` what somebody chooses there. */
export type OpenDialog = { is: 'take'; keys: readonly StudioSharedKey[] | null } | { is: 'choose'; source?: string } | { is: 'give'; keys: readonly StudioSharedKey[] | null }

export interface MapDialogsProps {
  client: StudioClient
  project: { id: string; title: string }
  open: OpenDialog | null
  mayTake: boolean
  /** Sources of the map that the project connects. */
  sources?: ReadonlyArray<{ key: string; name: string }>
  onClose(): void
  onTaken(saved: StudioSaved, effect: StudioTakeEffect): void
  onGiven(given: StudioGiven): void
}

export function MapDialogs({ client, project, open, mayTake, sources = [], onClose, onTaken, onGiven }: MapDialogsProps) {
  if (open === null) return null
  return (
    <Suspense>
      {open.is === 'take' && <TakeDialog client={client} project={project} keys={open.keys} mayTake={mayTake} onClose={onClose} onTaken={onTaken} />}
      {open.is === 'choose' && <ChooseDialog client={client} project={project} sources={sources} source={open.source} onClose={onClose} onTaken={onTaken} />}
      {open.is === 'give' && <GiveDialog client={client} project={project} keys={open.keys} onClose={onClose} onGiven={onGiven} />}
    </Suspense>
  )
}
