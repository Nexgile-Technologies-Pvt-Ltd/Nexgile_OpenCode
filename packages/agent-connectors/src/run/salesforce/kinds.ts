/** Which kind of record a number belongs to: its first three signs say so. Those of a company's own kinds only the list of all kinds knows. */
import type { PrepareParts } from '../index.ts'

const KNOWN: Readonly<Record<string, string>> = { '001': 'Account', '003': 'Contact', '005': 'User', '006': 'Opportunity', '00Q': 'Lead', '00T': 'Task', '00U': 'Event', '500': 'Case', '701': 'Campaign', '800': 'Contract', '801': 'Order', '02i': 'Asset', '0Q0': 'Quote' }
/** How the kinds of records call the text that people know them by, the most usual one first. */
export const NAMES: readonly string[] = ['Name', 'CaseNumber', 'ContractNumber', 'OrderNumber', 'Subject', 'Title']

export async function kindOfId({ ask }: Pick<PrepareParts, 'ask'>, id: string): Promise<string | undefined> {
  const signs = id.slice(0, 3)
  if (Object.hasOwn(KNOWN, signs)) return KNOWN[signs]
  const { sobjects } = (await ask({ method: 'GET', path: '/sobjects' })).value as unknown as { sobjects: Array<{ name: string; keyPrefix?: string | null }> }
  return sobjects.find(({ keyPrefix }) => keyPrefix === signs)?.name
}
