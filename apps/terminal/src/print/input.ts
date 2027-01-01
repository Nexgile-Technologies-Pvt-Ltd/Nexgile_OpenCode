/** What comes through the pipe: a short text stands in the message, a long one goes along as a file that the agent reads in parts. */
import { fstatSync } from 'node:fs'
import type { ReadStream } from 'node:tty'
import type { FileAttachment } from '@nexgile/shared/utils/files'

export const IN_THE_MESSAGE = 60_000
export const MOST_INPUT = 50_000_000

/** Whether something is connected to the input that has an end: a file or a pipe, and no terminal. */
export function hasInput(stream: Pick<ReadStream, 'isTTY'> = process.stdin): boolean {
  if (stream.isTTY) return false
  try {
    const stat = fstatSync(0)
    return stat.isFIFO() || stat.isFile() || stat.isSocket()
  } catch {
    // Closed (`<&-`)
    return false
  }
}

export async function readInput(stream: AsyncIterable<Uint8Array | string> = process.stdin, onSlow?: () => void): Promise<string> {
  const parts: Buffer[] = []
  let size = 0
  // Nobody can tell a slow pipe from one that never ends; a person who waits must know for what
  const slow = onSlow ? setTimeout(onSlow, 3_000) : null
  try {
    for await (const part of stream) {
      if (slow) clearTimeout(slow)
      const bytes = Buffer.from(part)
      size += bytes.length
      if (size > MOST_INPUT) throw new Error(`The input is larger than ${MOST_INPUT / 1_000_000} MB. Write it into a file and name the file in the task.`)
      parts.push(bytes)
    }
  } finally {
    if (slow) clearTimeout(slow)
  }
  const all = Buffer.concat(parts)
  // A zero byte in the first part: no text
  if (all.subarray(0, 8_000).includes(0)) throw new Error('The input is no text. Write it into a file and name the file in the task.')
  return new TextDecoder('utf-8').decode(all)
}

export interface Given {
  text: string
  file: FileAttachment | null
}

/** The task with its input. The input is marked as what it is: something to work on, and no words of the person. */
export function withInput(task: string, input: string): Given {
  if (!input.trim()) return { text: task, file: null }
  if (!task.trim()) return input.length <= IN_THE_MESSAGE ? { text: input, file: null } : { text: 'The task is in the file input.txt. Read it and do it.', file: fileOf(input) }
  if (input.length <= IN_THE_MESSAGE) {
    // A fence that the input cannot close
    const fence = '`'.repeat(Math.max(3, ...[...input.matchAll(/`{3,}/g)].map((one) => one[0].length + 1)))
    return { text: `${task}\n\nThe input:\n\n${fence}\n${input.replace(/\n$/, '')}\n${fence}`, file: null }
  }
  const lines = input.split('\n').length
  return { text: `${task}\n\nThe input is in the file input.txt that comes with this message (${lines.toLocaleString('en')} lines, ${(Buffer.byteLength(input) / 1_000_000).toFixed(1)} MB). Read the parts that you need.`, file: fileOf(input) }
}

function fileOf(text: string): FileAttachment {
  return { type: 'text', path: 'input.txt', name: 'input.txt', mimeType: 'text/plain', text, size: Buffer.byteLength(text) }
}
