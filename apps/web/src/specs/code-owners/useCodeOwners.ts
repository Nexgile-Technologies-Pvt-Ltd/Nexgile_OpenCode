import { useCallback, useEffect, useRef, useState } from 'react'
import type { CodeOwner, CodeOwners, ReadCodeOwnersResult } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ownerKey, ownersProblem, type OwnersProblem } from './model'

export interface CodeOwnersState {
  view: CodeOwners | null
  problem: OwnersProblem | null
  read(): void
  /** Says who an owner is here. */
  choose(owner: CodeOwner, userIds: readonly string[]): Promise<void>
  /** Has a repository's file read again. */
  readFile(repositoryId: string): Promise<ReadCodeOwnersResult>
}

/** The code owners of a project (RPO-12); `on` false: not asked for yet. They are asked for again when `of` is another text. */
export function useCodeOwners(client: SpecsClient, orgId: string, projectId: string, on = true, of = ''): CodeOwnersState {
  const [view, setView] = useState<CodeOwners | null>(null)
  const [problem, setProblem] = useState<OwnersProblem | null>(null)
  const round = useRef(0)
  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const now = await client.call('specs.codeOwners.get', { params: { orgId, projectId } })
      if (mine !== round.current) return
      setView(now)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(ownersProblem(error))
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    if (on) void load()
    return () => {
      round.current += 1
    }
  }, [load, on, of])
  const read = useCallback(() => void load(), [load])
  const choose = useCallback(
    async (owner: CodeOwner, userIds: readonly string[]) => {
      const now = await client.call('specs.codeOwners.setPeople', { params: { orgId, projectId }, body: { owner: owner.name, userIds: [...userIds], previous: owner.people.map((p) => p.id) } })
      setView((v) => v && { ...v, owners: v.owners.map((o) => (ownerKey(o.name) === ownerKey(now.name) ? now : o)) })
    },
    [client, orgId, projectId],
  )
  const readFile = useCallback(
    async (repositoryId: string) => {
      const result = await client.call('specs.codeOwners.read', { params: { orgId, projectId }, body: { repositoryId } })
      await load()
      return result
    },
    [client, orgId, projectId, load],
  )
  return { view, problem, read, choose, readFile }
}
