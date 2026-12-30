/**
 * What the catalogue of ready connections says about the systems that a package names (#2011). Each system is a file of its own, so a page
 * loads those that it needs and no other.
 */
import { useEffect, useMemo, useState } from 'react'
import { factsFor } from '@nexgile/agent-connectors/catalogue'
import { appsNamed, NO_APPS } from '@nexgile/agent-spec/apps'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath } from '@nexgile/agent-spec/schema'
import type { KnownApps } from '../code/checking'

type Load = typeof factsFor
const load = (names: readonly string[], from: Load): Promise<KnownApps> => (names.length === 0 ? Promise.resolve(NO_APPS) : from(names).catch(() => null))
const CONNECTIONS = filePath('connections')
/** Only the file that names them is read: the code editor asks at each change, while somebody writes in another file of 5,000 lines. */
const namesIn = (connections: Uint8Array | undefined): string[] => (connections ? appsNamed(readPackage(new Map([[CONNECTIONS, connections]])).package.model) : [])

/** For whoever waits for the files anyway. */
export const appsOf = (files: PackageFiles, from: Load = factsFor): Promise<KnownApps> => load(namesIn(files.get(CONNECTIONS)), from)

/** For files that are there. Null until the systems are, and at once when the package names none. */
export function useApps(files: PackageFiles, from: Load = factsFor): KnownApps {
  // an id has no space in it, so this is the same text as long as the package names the same systems
  const connections = files.get(CONNECTIONS)
  const names = useMemo(() => namesIn(connections).join(' '), [connections])
  const [loaded, setLoaded] = useState<{ names: string; apps: KnownApps }>({ names: '', apps: NO_APPS })
  useEffect(() => {
    if (names === '') return
    let isHere = true
    void load(names.split(' '), from).then((apps) => {
      if (isHere) setLoaded({ names, apps })
    })
    return () => {
      isHere = false
    }
  }, [names, from])
  if (names === '') return NO_APPS
  return loaded.names === names ? loaded.apps : null
}
