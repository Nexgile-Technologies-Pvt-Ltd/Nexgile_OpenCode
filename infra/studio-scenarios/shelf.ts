/** Projects with documents, made as the page "Documents" makes them: the files are read by the service, and the same commands put them into the package. */
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { StudioReadDocument } from '@nexgile/platform-client'
import { addCommands, letAsk, type NewDocument } from '../../apps/web/src/studio/documents/shelf.ts'
import { owner, type Answer, type Person } from './people.ts'
import { at, type TextFile } from './studio.ts'

setupI18n()
const coder = new TextEncoder(), decoder = new TextDecoder()
export const packageOf = (files: readonly TextFile[]): PackageFiles => new Map(files.map(({ path, content }) => [path, coder.encode(content)]))
export const textsOf = (files: PackageFiles): TextFile[] => [...files].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))

export const run = (files: PackageFiles, commands: readonly Command[]): PackageFiles => commands.reduce((now, command) => {
  const done = edit(now, command)
  if (!done.ok) throw new Error(`${command.do}: ${done.problem.message}`)
  return done.files
}, files)

export type Text = Pick<NewDocument, 'title' | 'text'> & Partial<NewDocument>
/** The files of a package with these documents in it, and each agent searches there. */
export function withDocuments(files: readonly TextFile[], documents: readonly Text[], { searching = true } = {}): TextFile[] {
  const { t } = i18n
  let now = packageOf(files)
  now = run(now, addCommands(t, readPackage(now).package.model, documents.map((one) => ({ source: `${one.title}.md`, replaces: true, ...one }))).commands)
  if (searching) {
    for (const id of Object.keys(readPackage(now).package.model.agents)) {
      const { model } = readPackage(now).package
      now = run(now, letAsk(t, now, model, 'search', model.agents[id]!, '2026-01-01'))
    }
  }
  return approved(now)
}
/** The yes that a person gives in the business map. */
const approved = (files: PackageFiles): TextFile[] =>
  textsOf(files).map((one) => (/^ontology\/reads\/(search-documents|look-up-facts)/.test(one.path) ? { ...one, content: one.content.replace('state: draft', 'state: approved') } : one))

/** Each agent may also look up the facts out of the documents. */
export function withFacts(files: readonly TextFile[]): TextFile[] {
  let now = packageOf(files)
  for (const id of Object.keys(readPackage(now).package.model.agents)) {
    const { model } = readPackage(now).package
    now = run(now, letAsk(i18n.t, now, model, 'facts', model.agents[id]!, '2026-01-01'))
  }
  return approved(now)
}

export const readFile = async (projectId: string, name: string, type: string, raw: string | Uint8Array, who?: Person, server = ''): Promise<Answer<StudioReadDocument & { error?: { code: string; details?: { reason?: string } } }>> =>
  (who ?? await owner()).ask(`${server}${await at(projectId, '/documents/read')}?name=${encodeURIComponent(name)}`, { method: 'POST', raw, headers: { 'content-type': type }, timeoutMs: 120_000 })
