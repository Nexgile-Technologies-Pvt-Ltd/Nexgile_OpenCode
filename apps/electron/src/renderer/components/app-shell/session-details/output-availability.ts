import type { OutputFile } from './session-details-data'

/** Metadata only: do not read an entire output (which may be large or binary) to probe it. */
export async function availableOutputs(files: OutputFile[], exists: (path: string) => Promise<boolean>): Promise<OutputFile[]> {
  const present = await Promise.all(files.map(file => exists(file.path).catch(() => false)))
  return files.filter((_file, index) => present[index])
}
