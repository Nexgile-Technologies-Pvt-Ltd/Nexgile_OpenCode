/** What a company has at Google already, for development and for the browser tests: a website, documents with pages, a table, and documents of which each person sees their own. */
import { PROJECT } from './google.ts'
import type { RagFake } from './rag-engine.ts'
import type { VertexFake } from './vertex-ai-search.ts'

export interface OwnPart {
  title: string
  text: string
  /** Who may see it. */
  roles: readonly string[]
}

/** `after`: stands behind each name, so that several tests can have their own. `see`: who may see which of the personal documents. `field`: the one that says who may see a document of the handbook. */
export async function bringCompany(fake: VertexFake, parts: readonly OwnPart[], { after = '', field = 'roles', see = {} }: { after?: string; field?: string; see?: Readonly<Record<string, readonly string[]>> } = {}): Promise<{ website: string; files: string; table: string; personal: string }> {
  const send = async (path: string, body: object): Promise<void> => {
    const answer = await fetch(`${fake.url}/v1/projects/${PROJECT}/locations/eu/collections/default_collection${path}`, { method: 'POST', headers: { ...fake.signedIn(), 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(`${path}: ${await answer.text()}`)
  }
  const make = (id: string, displayName: string, about: object) => send(`/dataStores?dataStoreId=${id}`, { displayName, industryVertical: 'GENERIC', solutionTypes: ['SOLUTION_TYPE_SEARCH'], ...about })
  const names = { website: `help-centre${after}`, files: `handbook${after}`, table: `products${after}`, personal: `drives${after}` }

  await make(names.website, 'Help centre', { contentConfig: 'PUBLIC_WEBSITE', advancedSiteSearchConfig: {} })
  await send(`/engines?engineId=app-${names.website}`, { displayName: 'Help centre', solutionType: 'SOLUTION_TYPE_SEARCH', dataStoreIds: [names.website], searchEngineConfig: { searchTier: 'SEARCH_TIER_ENTERPRISE' } })
  for (const [n, { title, text }] of parts.filter(({ roles }) => roles.length === 1).entries()) fake.bring(names.website, { id: `page-${n + 1}`, title, uri: `https://help.example.test/${n + 1}`, pages: [`${title}. ${text}`] })

  await make(names.files, 'Handbook', { contentConfig: 'CONTENT_REQUIRED', documentProcessingConfig: { chunkingConfig: { layoutBasedChunkingConfig: { chunkSize: 500 } } } })
  for (const [n, { title, text, roles }] of parts.entries()) fake.bring(names.files, { id: `document-${n + 1}`, title: `${title}.pdf`, uri: `gs://handbook/${n + 1}.pdf`, pages: [text], data: { [field]: [...roles] } })

  await make(names.table, 'Products', { contentConfig: 'NO_CONTENT' })
  for (const [n, [name, price, about]] of ([['Lamp', 39, 'A lamp for the desk that can be dimmed.'], ['Bulb', 7, 'A warm bulb for every lamp of ours.'], ['Shade', 15, 'A shade of paper, white or green.']] as const).entries()) fake.bring(names.table, { id: `product-${n + 1}`, title: name, pages: [], data: { title: name, price, about } })

  await make(names.personal, 'Drives of the staff', { contentConfig: 'CONTENT_REQUIRED', aclEnabled: true, documentProcessingConfig: { chunkingConfig: { layoutBasedChunkingConfig: { chunkSize: 500 } } } })
  for (const [n, [email, own]] of Object.entries(see).entries()) {
    fake.allowPeople(email)
    for (const [at, text] of own.entries()) fake.bring(names.personal, { id: `own-${n + 1}-${at + 1}`, title: `Notes ${at + 1}.docx`, uri: `https://drive.example.test/${n + 1}/${at + 1}`, pages: [text], readers: [email] })
  }
  return names
}

/** The same company in the RAG Engine: its handbook, which says who may see a file, and a folder of a drive, of which nobody has said anything. Gives the numbers of the two. */
export function bringCorpora(fake: RagFake, parts: readonly OwnPart[], { after = '', field = 'roles' }: { after?: string; field?: string } = {}): { handbook: string; drive: string } {
  const [handbook, drive] = [fake.corpus({ displayName: `Handbook${after}` }), fake.corpus({ displayName: `Drive of the help desk${after}` })]
  for (const [n, { title, text, roles }] of parts.entries()) fake.bring(handbook, { title: `${title}.pdf`, uri: `gs://handbook/${n + 1}.pdf`, pages: [text], data: { [field]: [...roles], number: n + 1 } })
  for (const [n, { title, text }] of parts.filter(({ roles }) => roles.length === 1).entries()) fake.bring(drive, { title, uri: `https://drive.google.com/file/d/made-up-${n + 1}`, pages: [text] })
  return { handbook, drive }
}
