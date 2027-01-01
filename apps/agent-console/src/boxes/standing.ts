/** What the page says about the sealed boxes of a server, from the answer of the Runtime. */
import type { Answer } from '../api/client.ts'

export type Box = Answer<'box.get'>
export type State = NonNullable<Box['state']>
export type Trial = State['trials'][number]

/** `none`: the settings name no service. `silent`: it does not answer. `broken`: it answers, and runs no code for this Runtime. */
export type Standing = 'works' | 'none' | 'silent' | 'broken'
export const standingOf = ({ service, why, state }: Pick<Box, 'service' | 'why' | 'state'>): Standing => (service === 'silent' && why !== null ? 'broken' : service !== 'there' ? service : state?.way ? 'works' : 'broken')
/** What the service, or the Runtime about it, says where code does not run. */
export const whyNot = ({ why, state }: Pick<Box, 'why' | 'state'>): string | null => state?.why ?? why

const MB = 1024 * 1024
export const megabytes = (bytes: number): number => Math.round(bytes / MB)

/** What the trial from the inside calls by a name of its own, and the two names of the guide for the places of the settings. Everything else is an address or a path and stands there as it is. */
export const TRIED = ['the database', 'the Runtime', 'environment', 'network interfaces', 'vsock', 'root', 'capabilities', 'mount', 'clock', 'new rights'] as const
export type Tried = (typeof TRIED)[number]
export const triedName = (what: string): Tried | null => TRIED.find((one) => one === what) ?? null

/** `aboutOf(trials, 'files')`: what of it was refused, and what was not. */
export const aboutOf = (trials: readonly Trial[], about: Trial['about']): { refused: string[]; open: string[] } => {
  const those = trials.filter((trial) => trial.about === about)
  return { refused: those.filter(({ refused }) => refused).map(({ what }) => what), open: those.filter(({ refused }) => !refused).map(({ what }) => what) }
}
