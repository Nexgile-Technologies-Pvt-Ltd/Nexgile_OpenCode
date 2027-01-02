/** MCH-11: names of files and folders come from ids alone: whatever the platform sends, it is no path. */
import { Refusal } from '../refusal.ts'

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

function id(text: string, what: string): string {
  const small = text.toLowerCase()
  if (!ID.test(small)) throw new Refusal('invalid', `the ${what} is not an id`)
  return small
}
/** Sixteen letters of its id: a socket on macOS has 104 letters with its path, and many a program on Windows takes 260. Whose folder it is stands beside it (./disks.ts). */
const short = (whole: string): string => whole.slice(0, 8) + whole.slice(-8)
export const workspaceNameOf = (workspaceId: string): string => short(id(workspaceId, 'workspace'))
export const runnerNameOf = (runnerInstanceId: string): string => id(runnerInstanceId, 'runner')
export const isId = (text: string): boolean => ID.test(text)
