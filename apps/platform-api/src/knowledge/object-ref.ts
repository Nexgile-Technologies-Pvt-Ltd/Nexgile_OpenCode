/** How a stored object of the class `knowledge` names its file: `knowledge_file:<id>`. */
const OWNER_REF = /^knowledge_file:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export const ownerRefOf = (fileId: string) => `knowledge_file:${fileId}`

/** The file id of a `knowledge_file:<id>` owner reference, or null. */
export function fileIdOfOwnerRef(ownerRef: string | null | undefined): string | null {
  return OWNER_REF.exec(ownerRef ?? '')?.[1] ?? null
}
