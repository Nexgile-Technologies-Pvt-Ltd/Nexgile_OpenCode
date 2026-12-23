/**
 * RPL-1.2: the folders of a side's feature tree, by which the agent goes through the old system: a feature with others
 * below it is a folder, which it leads itself; the features at the top without any below them are together the last one
 * without a name (`null`). Pure.
 */
export interface TreePlace {
  id: string
  /** 1 at the top. */
  depth: number
}

/** The folder of each feature, by its id; `features` in tree order. */
export function foldersOf(features: readonly TreePlace[]): Map<string, string | null> {
  const out = new Map<string, string | null>()
  const above: TreePlace[] = []
  features.forEach((f, n) => {
    while (above.length > 0 && above.at(-1)!.depth >= f.depth) above.pop()
    const leads = (features[n + 1]?.depth ?? 0) > f.depth
    out.set(f.id, leads ? f.id : (above.at(-1)?.id ?? null))
    above.push(f)
  })
  return out
}

/** The folder a run goes on with: that of the first feature that is left, in tree order, the one without a name last. Undefined: nothing is left. */
export function nextFolder(features: ReadonlyArray<TreePlace & { left: boolean }>): string | null | undefined {
  const folders = foldersOf(features)
  const left = features.filter((f) => f.left).map((f) => folders.get(f.id)!)
  return left.find((id) => id !== null) ?? (left.length > 0 ? null : undefined)
}
