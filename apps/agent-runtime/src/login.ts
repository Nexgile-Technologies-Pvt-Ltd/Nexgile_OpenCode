import { readFileSync } from 'node:fs'
import { userInfo } from 'node:os'

/** Who works on this machine, for the record. Bun knows the name from the environment alone, and a container, a job and `kubectl exec` have none there: then the list of users has it, or the number has to do. */
export function loginName(env: Record<string, string | undefined> = process.env, uid = userInfo().uid): string {
  const named = env.USER || env.USERNAME
  if (named) return named
  let users = ''
  try {
    users = readFileSync('/etc/passwd', 'utf8')
  } catch { /* another system, or an image without it */ }
  return users.split('\n').map((line) => line.split(':')).find(([, , id]) => id === String(uid))?.[0] || `user ${uid}`
}
