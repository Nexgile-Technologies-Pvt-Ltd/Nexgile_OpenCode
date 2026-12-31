/** `areas/<area>/checks-of-everything`: "Check everything" of a database, an index, a model or a service that looks at texts, and the list of all of them (RDY-4). */
import { withLateTexts } from '../i18n/index.ts'
import { isProofKind } from '../proofs/address.ts'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import type { ConsolePageProps } from './index.ts'

const ALL = { path: 'checks-of-everything/all', load: async () => (await withLateTexts(import('../proofs/AllProofs.tsx'), 'connections.check', 'proofs')).AllProofsPage }
const ONE = { path: 'checks-of-everything/one', load: async () => (await withLateTexts(import('../proofs/ProofPage.tsx'), 'connections', 'connections.check', 'proofs', 'proofs.last')).ProofPage }

export function ChecksOfEverything({ area, rest }: ConsolePageProps) {
  const [kind, name, ...more] = rest
  if (kind === undefined) return <OpenPage page={ALL} area={area} />
  if (!isProofKind(kind) || name === undefined || more.length > 0) return <NoSuchPage />
  return <OpenPage page={ONE} key={`${kind} ${name}`} area={area} kind={kind} name={name} />
}
