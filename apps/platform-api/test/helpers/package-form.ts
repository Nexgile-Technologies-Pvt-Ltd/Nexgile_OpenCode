/** The form with which a program sends a whole package (OPN-1): `curl -F package=@refund.tar.gz -F message="Build 4711"`. */
import { packAsFile, type PackageFileKind } from '@nexgile/agent-spec/as-file'

/** Package files by path, or the bytes of any file. */
export function packageForm(what: ReadonlyArray<{ path: string; content: string }> | Uint8Array, fields: Record<string, string> = {}, kind: PackageFileKind = 'tar.gz'): FormData {
  const form = new FormData()
  let bytes: Uint8Array
  if (what instanceof Uint8Array) bytes = what
  else {
    const packed = packAsFile(new Map(what.map(({ path, content }) => [path, new TextEncoder().encode(content)])), kind)
    if (!packed.ok) throw new Error(packed.problems[0]!.message)
    bytes = packed.file
  }
  form.append('package', new File([bytes as Uint8Array<ArrayBuffer>], `package.${kind}`))
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  return form
}

/** The smallest package without a mistake: one thing of the business, and nothing that works with it. */
export const SMALL_PACKAGE = [
  { path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: small\nversion: "1.0.0"\ntitle: Small\ndescription: A package of a test.\nowner: role:finance-head\n' },
  {
    path: 'ontology/objects/thing.yaml',
    content: 'id: thing\ntitle: Thing\ndescription: Something of a test.\nkey: [id]\nfields:\n  id: { type: string, title: Id }\nstate: draft\nsource: { kind: document, ref: things.pdf }\nowner: role:finance-head\nvalid: { from: 2027-01-01, until: null }\n',
  },
]
