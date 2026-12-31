/** Where "Check everything" of a database, an index, a model or a service that looks at texts is: `areas/finance/checks-of-everything/database/shop`. Without a name, it is the list of all. */
import type { CallInput } from '../api/client.ts'
import { areaPath } from '../state/address.ts'

export type ProofKind = CallInput<'proofs.look'>['params']['kind']
export const PROOF_KINDS = ['database', 'index', 'model', 'cloud-check'] as const satisfies readonly ProofKind[]
export const isProofKind = (value: string | undefined): value is ProofKind => (PROOF_KINDS as readonly (string | undefined)[]).includes(value)

export const PROOFS = 'checks-of-everything'
export const proofPath = (area: string, kind: ProofKind, name: string): string => areaPath(area, PROOFS, kind, name)
export const proofsPath = (area: string): string => areaPath(area, PROOFS)
