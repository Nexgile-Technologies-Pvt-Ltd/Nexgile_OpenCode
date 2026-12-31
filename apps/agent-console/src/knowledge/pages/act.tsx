/** What a button of these pages does (KBS-5), with their words for a no. */
import type { Shown } from '../../state/console.tsx'
import { type Act, useActWith } from '../../ui/act.tsx'
import { Refused } from './Refused.tsx'

export type { Act }

export const useAct = <T,>(known: Shown<T>): Act<T> => useActWith(known, { unsure: 'bases.unsure', refused: (error) => <Refused failure={{ error, isHeard: true }} /> })
