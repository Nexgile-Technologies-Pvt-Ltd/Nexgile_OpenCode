/**
 * Where the keys of the model connections come from: an environment variable or a file, read again for each call, so
 * that a changed key works without a restart. GTW-7 (#1384) puts the customer's key services behind the same interface.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { KeyPlace } from './settings.ts'

export interface SecretSource {
  /** Throws `SecretMissing`, whose text names the place and never a value. */
  read(place: KeyPlace): Promise<string>
}

export class SecretMissing extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SecretMissing'
  }
}

/** A file is looked for from `folder` on, where the settings lie that name it. */
export function localSecrets(env: Record<string, string | undefined> = process.env, folder = '.'): SecretSource {
  return {
    async read(place) {
      if ('env' in place) {
        const value = env[place.env]?.trim()
        if (!value) throw new SecretMissing(`The variable ${place.env} is empty or not set.`)
        return value
      }
      let text: string
      try {
        text = await readFile(resolve(folder, place.file), 'utf8')
      } catch {
        throw new SecretMissing(`The file ${place.file} cannot be read.`)
      }
      // A file made with an editor or with echo ends with a line feed, which no key has
      const value = text.trim()
      if (value === '') throw new SecretMissing(`The file ${place.file} is empty.`)
      return value
    },
  }
}

/**
 * Takes secrets out of a text that comes from outside, such as the error of a vendor that repeats the key. It also finds
 * the forms that a secret takes in an address, in JSON and in a header.
 */
export function withoutSecrets(text: string, secrets: readonly string[]): string {
  let clean = text
  for (const secret of secrets) {
    if (secret.length < 4) continue
    const forms = new Set([
      secret,
      encodeURIComponent(secret),
      JSON.stringify(secret).slice(1, -1),
      Buffer.from(secret, 'utf8').toString('base64'),
      Buffer.from(secret, 'utf8').toString('base64url'),
    ])
    for (const form of [...forms].sort((a, b) => b.length - a.length)) clean = clean.replaceAll(form, '[secret]')
  }
  return clean
}
