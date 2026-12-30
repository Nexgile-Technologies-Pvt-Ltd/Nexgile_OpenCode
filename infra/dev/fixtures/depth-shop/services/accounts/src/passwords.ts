import { wrongInput } from '../../../packages/common/src/refused.ts'

export const SHORTEST_PASSWORD = 10

export async function hashed(password: string | undefined): Promise<string> {
  if (!password || password.length < SHORTEST_PASSWORD) throw wrongInput(`A password has at least ${SHORTEST_PASSWORD} characters.`)
  return Bun.password.hash(password)
}

export const isRight = (password: string, hash: string): Promise<boolean> => Bun.password.verify(password, hash)
