import type { LoadedSource } from '../../shared/types'

/** What the address of a source is called on its page: a folder has a location, not a URL. */
export function sourceAddressLabelKey(type: LoadedSource['config']['type']): 'common.location' | 'common.url' {
  return type === 'local' ? 'common.location' : 'common.url'
}
