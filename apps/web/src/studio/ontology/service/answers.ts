/**
 * What the worker of the page "Take in a service" does (CNX-12): it reads the file of a service with the code of `draft-map --openapi`, so that
 * the page and the command make the same entries. It works in the browser, so a key in a pasted command never leaves this page.
 */
import { draftFromOpenApi, keyInAddress, nameOfFile, readCurl, serviceIn, textOfFile, type LeftOut, type OpenApiDrafts, type OpenApiRefusal, type OperationToChoose, type ServiceInFile } from '@nexgile/agent-ontology/from-openapi'
import type { PackageFiles } from '@nexgile/agent-spec/files'

/** Whether calls that take or give files are drafted too (FIL-8). Without it they are left out, as before. */
interface WithFiles { files?: boolean }

export type ServiceQuestion =
  /** What the file says about its service. */
  | ({ do: 'read' } & WithFiles)
  /** The entries for what a person chose. */
  | ({ do: 'draft'; ref: string; connection: string; readAt: string; choose: readonly string[] } & WithFiles)
  /** Whether an address holds a key, before it goes anywhere. */
  | { do: 'address'; address: string }

export type Refusal = { ok: false; code: OpenApiRefusal['code'] | 'no_text'; message: string }
export interface ServiceRead {
  ok: true
  do: 'read'
  service: ServiceInFile
  operations: OperationToChoose[]
  /** Parts of the file that its other parts name and that are not there. */
  missing: { path: string; text: string }[]
  /** How the map names this source when nobody says another name. */
  ref: string
  /** Pasted commands without their secrets. Null for a file. */
  clean: string | null
}
export interface ServiceDrafted {
  ok: true
  do: 'draft'
  finds: OpenApiDrafts['finds']
  counts: OpenApiDrafts['counts']
  leftOut: LeftOut[]
}
export type ServiceAnswer = Refusal | ServiceRead | ServiceDrafted | { ok: true; do: 'address'; holdsKey: boolean }

const refused = ({ code, message }: Omit<Refusal, 'ok'>): Refusal => ({ ok: false, code, message })

/** Commands have no file name, so the map names them after the host that they call. */
function nameOf(path: string, { form, addresses }: ServiceInFile): string {
  if (form !== 'curl') return nameOfFile(path)
  try { return new URL(addresses[0] ?? '').host } catch { return '' }
}

/** `files` holds the one file of the service, by its name. */
export async function answer(files: PackageFiles, question: ServiceQuestion): Promise<ServiceAnswer> {
  if (question.do === 'address') return { ok: true, do: 'address', holdsKey: keyInAddress(question.address) }
  const [[path, bytes] = ['', new Uint8Array()]] = files
  const text = textOfFile(bytes)
  if (text === null) return refused({ code: 'no_text', message: 'This is no text.' })
  if (question.do === 'draft') {
    const { ref, connection, readAt, choose } = question
    const drafts = await draftFromOpenApi({ text, ref, connection, readAt, choose, files: question.files })
    return drafts.ok ? { ok: true, do: 'draft', finds: drafts.finds, counts: drafts.counts, leftOut: drafts.leftOut } : refused(drafts)
  }
  const read = serviceIn(text, { files: question.files })
  if (!read.ok) return refused(read)
  const commands = read.service.form === 'curl' ? readCurl(text) : null
  return { ok: true, do: 'read', service: read.service, operations: read.operations, missing: read.missing, ref: nameOf(path, read.service), clean: commands?.ok ? commands.clean : null }
}
