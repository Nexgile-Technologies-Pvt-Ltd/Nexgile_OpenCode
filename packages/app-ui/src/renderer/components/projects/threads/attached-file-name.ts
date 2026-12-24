/** What `savePastedFile` puts before a pasted file's own name, in the threads folder's `pasted/`: the time and six characters. */
const PASTED = /[\\/]pasted[\\/]\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[0-9a-f]{6}-(?=[^\\/]+$)/

/** The name on an attached file's chip: the last part of its path, a pasted picture's without the time it was stored under. */
export function attachedFileName(path: string): string {
  const pasted = PASTED.exec(path)
  if (pasted) return path.slice(pasted.index + pasted[0].length)
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}
