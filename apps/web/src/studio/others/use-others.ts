/** The other projects whose flows and agents this one may use (FLW-5), as far as somebody needs them: a page without a call to another project reads nothing. */
import { useCallback, useMemo, useState } from 'react'
import { lookAt, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import { otherCalls, type OtherPackage } from '@nexgile/agent-spec/others'
import { filePath } from '@nexgile/agent-spec/schema'
import type { StudioOtherPackage, StudioPackageReleases } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import type { OtherTitles } from '../canvas/facts'
import type { StudioClient } from '../home-store'
import { useKeptFresh } from '../tests/use-kept'
import { newestIn } from './others'

export interface Others {
  /** The name of this package. Empty: it has none that can be read. */
  caller: string
  /** `off`: nobody has asked yet, or it is not switched on here. */
  state: 'off' | 'reading' | 'failed' | 'there'
  /** Why it could not be read. */
  error: unknown
  /** The projects with a signed release that the person may see. Those that offer something to this one come first. */
  list: readonly StudioOtherPackage[]
  /** There are more than these. */
  isMore: boolean
  /** The same for the forms, with every release of those that this package uses. */
  known: readonly OtherPackage[]
  again(): void
  /** Somebody opened a form that needs them. `name`: the package whose releases it shows. */
  ask(name?: string): void
}

const NONE: readonly never[] = []
const PACKAGE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

const nameOf = (files: PackageFiles): string => {
  const { name } = (lookAt(files, filePath('manifest'))?.value ?? {}) as { name?: unknown }
  return typeof name === 'string' && PACKAGE_NAME.test(name) ? name : ''
}

export function useOthers({ client, orgId, files, model, isOn }: { client: StudioClient; orgId: string; files: PackageFiles; model: PackageModel; isOn: boolean }): Others {
  const caller = useMemo(() => nameOf(files), [files])
  const [asked, setAsked] = useState<{ isAsked: boolean; names: readonly string[] }>({ isAsked: false, names: NONE })
  const ask = useCallback((name?: string) => setAsked((now) => {
    const isNew = name !== undefined && PACKAGE_NAME.test(name) && !now.names.includes(name)
    return now.isAsked && !isNew ? now : { isAsked: true, names: isNew ? [...now.names, name] : now.names }
  }), [])
  // A name has no space in it, so this is the same text as long as the same packages are used
  const names = useMemo(() => [...new Set([...otherCalls(model).map((call) => call.package), ...asked.names])].filter((name) => PACKAGE_NAME.test(name) && name !== caller).sort().join(' '), [model, asked.names, caller])
  const isWanted = isOn && caller !== '' && (asked.isAsked || names !== '')
  const readAll = useCallback((signal: AbortSignal) => client.call('studio.packages.list', { params: { orgId }, query: { caller } }, { signal }), [client, orgId, caller])
  const readUsed = useCallback(async (signal: AbortSignal): Promise<ReadonlyMap<string, StudioPackageReleases>> => {
    // One that is not there, or that the person may not see, is said where it is used
    const read = (name: string) => client.call('studio.packages.get', { params: { orgId, name }, query: { caller } }, { signal }).catch((error: unknown) => {
      if (codeOf(error) === 'not_found') return null
      throw error
    })
    return new Map((await Promise.all(names.split(' ').map(read))).flatMap((one) => (one ? [[one.name, one] as const] : [])))
  }, [client, orgId, caller, names])
  const all = useKeptFresh(isWanted ? readAll : null)
  const used = useKeptFresh(isWanted && names !== '' ? readUsed : null)
  const [readAllAgain, readUsedAgain] = [all.again, used.again]
  const again = useCallback(() => {
    readAllAgain()
    readUsedAgain()
  }, [readAllAgain, readUsedAgain])
  const known = useMemo<readonly OtherPackage[]>(() => {
    const newest = (all.value?.packages ?? NONE).map(({ name, title, version, offers }) => ({ name, title, releases: [{ version, offers }] }))
    const whole = [...(used.value?.values() ?? NONE)].map(({ name, title, releases }) => ({ name, title, releases }))
    return [...new Map([...newest, ...whole].map((one) => [one.name, one])).values()] as unknown as OtherPackage[]
  }, [all.value, used.value])
  const isReading = (all.value === null && all.reading) || (names !== '' && used.reading && !names.split(' ').every((name) => used.value?.has(name)))
  const error = isWanted ? (all.error ?? used.error) : null
  const state = !isWanted ? 'off' : isReading ? 'reading' : error !== null ? 'failed' : 'there'
  return useMemo(() => ({ caller, state, error, list: all.value?.packages ?? NONE, isMore: all.value?.more ?? false, known, again, ask }), [caller, state, error, all.value, known, again, ask])
}

/** For the cards of a picture (`Context.others`). Undefined until something is known, so that a card changes once. */
export function useOtherTitles({ known, list }: Pick<Others, 'known' | 'list'>): OtherTitles | undefined {
  return useMemo(() => {
    if (known.length === 0) return undefined
    const [byName, units] = [new Map(known.map((one) => [one.name, one])), new Map(list.map((one) => [one.name, one.unit]))]
    return (name, range) => {
      const other = byName.get(name)
      return other ? { title: other.title, version: newestIn(other.releases, range)?.version ?? null, unit: units.get(name) ?? null } : null
    }
  }, [known, list])
}
