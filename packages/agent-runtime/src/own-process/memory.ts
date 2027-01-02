/** The memory of a process and of the container, where the system tells it (Linux), and who goes first when there is too little for all. */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { setPriority } from 'node:os'

const read = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '')

/** What a process has in memory, in bytes. 0: nobody tells it. */
export async function usedBy(pid: number): Promise<number> {
  return Number(/^VmRSS:\s+(\d+)\s+kB/m.exec(await read(`/proc/${pid}/status`))?.[1] ?? 0) * 1024
}

/** The same for a process and all that it has started. */
export async function usedByAll(pid: number): Promise<number> {
  const threads = await readdir(`/proc/${pid}/task`).catch(() => [])
  const started = (await Promise.all(threads.map((thread) => read(`/proc/${pid}/task/${thread}/children`)))).flatMap((line) => line.split(' ').map(Number).filter((one) => one > 0))
  const all = await Promise.all([usedBy(pid), ...started.map(usedByAll)])
  return all.reduce((sum, bytes) => sum + bytes, 0)
}

/** When the machine or the container has no memory left, the system ends this process first, and not the Runtime. */
export async function endFirst(pid: number): Promise<void> {
  // it may have ended already, and other systems have no such file
  await writeFile(`/proc/${pid}/oom_score_adj`, '1000').catch(() => {})
}

/**
 * When all processors have work, this process gets a third of what the Runtime gets: people wait for a page or for the first word of an agent, and
 * a report takes its time anyway. With a processor to spare it is as quick as before. All that it starts comes behind the Runtime too.
 */
export function comesSecond(pid: number): void {
  try {
    setPriority(pid, 5)
  } catch {
    // it may have ended already
  }
}

/**
 * How many bytes the container of this program can still take, all its processes counted. Null: it has no limit, or nobody tells it. Kubernetes
 * ends every process of a container together when it takes more than its limit, so whoever comes near it has to stop before.
 */
export const roomInContainer = async (folder?: string): Promise<number | null> => (await memoryOfContainer(folder))?.left ?? null

export interface ContainerMemory {
  most: number
  /** As `roomInContainer`. */
  left: number
}

/** The same, and how much it may have in all. */
export async function memoryOfContainer(folder = '/sys/fs/cgroup'): Promise<ContainerMemory | null> {
  // the second way is the one of older systems
  const ways = [
    { most: 'memory.max', used: 'memory.current', stat: 'memory.stat', files: /^(?:in)?active_file (\d+)$/gm },
    { most: 'memory/memory.limit_in_bytes', used: 'memory/memory.usage_in_bytes', stat: 'memory/memory.stat', files: /^total_(?:in)?active_file (\d+)$/gm },
  ]
  for (const { most, used, stat, files } of ways) {
    const limit = Number.parseInt(await read(`${folder}/${most}`), 10)
    // without a limit it is the word "max", or a number that no machine has
    if (Number.isNaN(limit) || limit > 2 ** 50) continue
    const [taken, told] = await Promise.all([read(`${folder}/${used}`), read(`${folder}/${stat}`)])
    if (taken === '') continue
    // files that the system keeps in memory give way at once
    const kept = [...told.matchAll(files)].reduce((sum, [, bytes]) => sum + Number(bytes), 0)
    return { most: limit, left: limit - Number(taken) + kept }
  }
  return null
}
