/** What a setting says about the memory service of an area (`memoryServices.<kind>`): where it is, and where its key lies. Never the key. */
import { z } from 'zod'
import { isReference, type OuterSource, secretAddress } from '../../secrets/places.ts'
import type { MemoryServiceKind } from './kinds.ts'

const inService = (source: 'vault' | 'aws' | 'azure', example: string) => z.string().refine((text) => isReference(source, text), `is no place in this key service. Write ${example}`)
/** `stored`: an administrator gives it on the page, and the Runtime keeps it encrypted. A variable or a file of the machine is not for a page to name. */
const KeyLies = z.union(
  [z.literal('stored'), z.strictObject({ vault: inService('vault', 'path#field') }), z.strictObject({ aws: inService('aws', 'the name of the secret') }), z.strictObject({ azure: inService('azure', 'the name of the secret') })],
  { error: 'is "stored" when it is given on the page, or { vault: path#field }, { aws: name } or { azure: name } for a key service' },
)

export const memoryServiceSchema = ({ address }: Pick<MemoryServiceKind, 'address'>) =>
  z.strictObject({
    address: secretAddress(address).default(address),
    key: KeyLies.default('stored'),
    /** Whoever sets it says yes to that, on whatever way. It stands in the record with their reason. */
    textsLeaveTheNetwork: z.literal(true, { error: 'has to be true: what agents remember goes to another company, and an administrator says yes to that' }),
  })
export type MemoryServiceSettings = z.output<ReturnType<typeof memoryServiceSchema>>

/** Null: the Runtime keeps it itself. */
export function outerKeyOf({ key }: MemoryServiceSettings): { source: OuterSource; reference: string } | null {
  if (key === 'stored') return null
  const [[source, reference]] = Object.entries(key) as [['vault' | 'aws' | 'azure', string]]
  return { source, reference }
}
