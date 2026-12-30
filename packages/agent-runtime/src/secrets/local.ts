/**
 * The secrets of the installation itself, such as the keys of its models: an environment variable or a file, read again for each call, so
 * that a changed key works without a restart. The secrets of an area are in `area-secrets.ts`.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { KeyPlace } from './places.ts'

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
      if ('kept' in place) throw new SecretMissing(`The key of the connection "${place.kept}" is kept in the database, and nothing here can read it.`)
      if ('named' in place) throw new SecretMissing(`The key of the connection "${place.by}" is the secret "${place.named}" of the area, and nothing here can read it.`)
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
