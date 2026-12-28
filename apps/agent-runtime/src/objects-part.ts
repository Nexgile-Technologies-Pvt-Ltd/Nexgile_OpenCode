/** Where values that are too big for a row lie, and the copies of the signed lists: a folder, a bucket of S3 or a container of Azure. */
import type { Network } from '@nexgile/agent-runtime/http'
import { awsMachine, azureLogin, localSecrets, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { AccessProblem, AzureObjects, FolderObjects, S3Objects, type ObjectStore } from '@nexgile/agent-runtime/store'
import { openOutside, type Environment } from './models-part.ts'
import type { ObjectSettings, Settings } from './settings.ts'

export interface Objects {
  values: ObjectStore
  /** Of the signed lists of the record. */
  copies: ObjectStore | null
}

interface Outside {
  network: Pick<Network, 'fetch'>
  env: Environment
  now: () => Date
}

/** Who the program is, in the words of the object store. The message goes into the log: it names a setting and never a value, so of an error that is not ours there is only its name. */
const orSay = <T>(identity: Promise<T>): Promise<T> =>
  identity.catch((err: unknown) => {
    throw new AccessProblem(err instanceof SecretUnreadable ? err.message : `the identity of the program cannot be read (${err instanceof Error ? err.name : 'unknown error'}).`)
  })

function storeOf(place: ObjectSettings, field: string, folder: string, { network: { fetch }, env, now }: Outside): ObjectStore {
  switch (place.kind) {
    case 'folder':
      return new FolderObjects(place.folder)
    case 's3': {
      const { kind: _, access, ...options } = place
      const identity = access === 'machine' ? awsMachine(place.region!, fetch, `${field}.s3.access`) : async () => access
      return new S3Objects({ ...options, fetch, now, credentials: () => orSay(identity()) })
    }
    case 'azure': {
      const { address, container, prefix } = place
      const login = azureLogin({ ...place, setting: `${field}.azure.access` }, { fetch, now, own: localSecrets(env, folder), env })
      return new AzureObjects({ address, container, prefix, fetch, token: (refused) => orSay(login.token(refused)) })
    }
  }
}

export function objectsOf({ objects, record, folder }: Settings, outside: Outside): Objects {
  return { values: storeOf(objects, 'objects', folder, outside), copies: record.copies && storeOf(record.copies, 'record.copies', folder, outside) }
}

/** For a command, which has no program around it. */
export async function objectsForCommand(settings: Settings, env: Environment): Promise<Objects> {
  return objectsOf(settings, { network: await openOutside(settings, env), env, now: () => new Date() })
}
