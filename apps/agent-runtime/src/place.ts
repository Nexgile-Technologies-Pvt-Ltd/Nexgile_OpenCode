/** Where a Runtime works, as its database remembers it: its address in the browser, and the place of its object store without a key (docs/agents/copies.md). */
import type { Place } from '@nexgile/agent-runtime/recovery'
import type { ObjectSettings, Settings } from './settings.ts'

export const placeOf = ({ address, objects }: Pick<Settings, 'address' | 'objects'>): Place => ({ address: `${address.origin}${address.path}`, objects: storeOf(objects) })

function storeOf(objects: ObjectSettings): string | null {
  switch (objects.kind) {
    // each machine has its own folder of this name
    case 'folder':
      return null
    case 's3':
      return ['s3', objects.endpoint ?? '', objects.bucket, objects.prefix ?? ''].join(' ')
    case 'azure':
      return ['azure', objects.address, objects.container, objects.prefix ?? ''].join(' ')
  }
}
