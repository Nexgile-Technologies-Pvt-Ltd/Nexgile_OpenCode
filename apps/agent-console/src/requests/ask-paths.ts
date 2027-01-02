/** The addresses of what a letter asks or says (docs/agents/requests-of-people.md). In a file without words: the inbox leads there, and needs none of the words of those pages. */
import { areaPath } from '../state/address.ts'

const withAsk = (path: string, ask: string): string => `${path}?${new URLSearchParams({ ask }).toString()}`
/** The form for a request, filled in with what stands in the letter. */
export const pathToNewFrom = (area: string, ask: string): string => withAsk(areaPath(area, 'requests', 'new'), ask)
/** The letter that says that somebody has died, with the form that ends every letter of an agent to them. */
export const pathToDeath = (area: string, ask: string): string => withAsk(areaPath(area, 'requests', 'said-no', 'new'), ask)
/** The page with what people have to look at in letters. */
export const pathToLetters = (area: string): string => areaPath(area, 'requests')
/** The list of those who have said no to agents. */
export const pathToSaidNo = (area: string): string => areaPath(area, 'requests', 'said-no')
export const askIn = (address: URLSearchParams): string | null => (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(address.get('ask') ?? '') ? address.get('ask') : null)
