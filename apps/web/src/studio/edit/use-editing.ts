/**
 * What a page needs to change a project with commands (STU-5): the store, the files as they stand now, what the check finds in them, and
 * the last thing that could not be done.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { Finding } from '@nexgile/agent-spec/check'
import type { KnownSystems } from '@nexgile/agent-spec/apps'
import type { Command, Edited, EditProblem } from '@nexgile/agent-spec/edit'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { studioLockHolds, type StudioProject } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useKnownSession } from '../../shell/session'
import { CodeStore } from '../code/code-store'
import { draftKeeper, type DraftKeeper } from '../code/kept-drafts'
import { WAIT_FOR_CHECK_MS, within } from '../code/notes'
import { secretsToSave } from '../code/secrets'
import { useCheck } from '../code/use-check'
import { useGap } from '../gaps'
import { type Others, useOthers } from '../others/use-others'
import { studioRuntimesPath } from '../paths'
import type { Company } from '../ready/company-fields'
import { useSystems } from '../ready/systems'
import type { StudioClient } from '../home-store'
import { useLockEnd } from '../locks/SaveCopy'
import { readFiles } from '../project/check'
import { EditStore, type EditSnapshot, type UndoHistory } from './edit-store'

export type Done = Extract<Edited, { ok: true }>

export interface Editing {
  client: StudioClient
  project: StudioProject
  store: EditStore
  now: EditSnapshot
  files: PackageFiles
  model: PackageModel
  findings: readonly Finding[]
  /** What the findings are about, where that is not yet `files`. */
  checkedFiles?: PackageFiles
  /** Nothing can be changed: first the person says whose words stay where two people changed the same. */
  isLocked: boolean
  /** Emails in the words of the package, and people outside the company who may answer, are offered (FLW-9). */
  hasMails: boolean
  /** Whether a form offers what comes with the ready connections (CNX-3). */
  hasConnections: boolean
  /** Knowledge bases are offered (KBS-2). */
  hasBases: boolean
  /** The rows of a file are offered as a result of a step (FIL-3). */
  hasFiles: boolean
  /** A read can say about which tables agents may ask (DAT-5). */
  hasQuestions: boolean
  /** The other projects whose flows and agents this one may use (FLW-5). */
  others: Others
  /** Flows of other projects are offered. */
  hasOthers: boolean
  /** What the forms know about the ready connections and about other projects. */
  systems: KnownSystems | undefined
  /** The way to ask a connected Runtime about the company's systems. What it says stays for as long as this page. */
  company: Company
  /** Whether steps with code, and scripts for them, are offered here (SBX-2). */
  hasScripts: boolean
  /** The rules of a package for the texts of its runs are offered (SAF-1). */
  hasContentRules: boolean
  /** An agent can read a text always, in place of when it needs it (LIB-3). */
  hasAlways: boolean
  /** Why the last thing was not done. */
  refusal: EditProblem | null
  setRefusal(problem: EditProblem | null): void
  /** What was done last, for a screen reader. */
  said: string
  /** Does it as one change, or says why not and gives null. `words` says what it is. */
  run(commands: Command | readonly Command[], words: string): Done | null
  /** A text that the person wrote in place of `from`, as one change (`EditStore.write`). False: the file is gone. */
  write(file: string, from: string, text: string, words: string): boolean
  /** The same as `run` without a word about a refusal, for who asks further. */
  attempt(commands: Command | readonly Command[], words: string): Edited
  undo(): void
  redo(): void
}

export interface EditingOf {
  client: StudioClient
  project: StudioProject
  version: number
  files: PackageFiles
  findings: readonly Finding[]
  onReload(): Promise<void>
  history: UndoHistory
  keeper?: DraftKeeper
}

export function useEditing({ client, project, version, files: saved, findings: first, onReload, history, keeper }: EditingOf): Editing {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const hasMails = useGap('flw', orgId)
  const hasOthers = hasMails
  const hasConnections = useGap('cnx', orgId)
  const hasBases = useGap('kbs', orgId)
  const hasFiles = useGap('fil', orgId)
  const hasQuestions = useGap('dat', orgId)
  const hasScripts = useGap('sbx', orgId)
  const hasContentRules = useGap('saf', orgId)
  const hasAlways = useGap('lib', orgId)
  const userId = useKnownSession().session?.user.id ?? ''
  const start = useRef({ version, files: saved })
  /** What the store asks the page for, as it is at that moment. */
  const page = useRef<{ onReload(): Promise<void>; findingsOf(files: PackageFiles): Promise<readonly Finding[] | null>; locks: StudioProject['locks'] }>(null!)
  const store = useMemo(() => {
    const code = new CodeStore({ client, orgId, projectId: project.id, keeper: keeper ?? draftKeeper({ userId, orgId, projectId: project.id }) }, start.current)
    return new EditStore({
      code,
      history,
      onSaved: () => void page.current.onReload(),
      isHeld: (changed) => page.current.locks?.some(({ path }) => changed.some((file) => studioLockHolds(path, file))) === true,
      secretsIn: async (snapshot) => secretsToSave(snapshot, await within(page.current.findingsOf(snapshot.files), WAIT_FOR_CHECK_MS)),
    })
  }, [client, orgId, project.id, userId, history, keeper])
  const now = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const { files, toDecide, changes } = now.code
  const company = useMemo<Company>(() => ({ client, params: { orgId, projectId: project.id }, runtimesHref: studioRuntimesPath(slug), kept: new Map() }), [client, orgId, slug, project.id])
  const { checked, findingsOf } = useCheck(files, first)
  page.current = { onReload, findingsOf, locks: project.locks }
  const { model } = useMemo(() => readFiles(files), [files]).package
  const others = useOthers({ client, orgId, files, model, isOn: hasOthers })
  const systems = useSystems(files, hasConnections, others.known)

  useEffect(() => {
    void store.open()
    return () => store.close()
  }, [store])
  useEffect(() => store.follow({ version, files: saved }), [store, version, saved])
  // The network is back: the next try comes now
  useEffect(() => {
    const again = () => store.save()
    window.addEventListener('online', again)
    return () => window.removeEventListener('online', again)
  }, [store])
  // So does what a lock held back, as soon as it ends
  useLockEnd(now.code.refused, project.locks, () => store.save())
  const isChanged = changes.size > 0
  // The tab may be gone a moment after it is out of sight
  useEffect(() => {
    if (!isChanged) return
    const keep = () => store.keepNow()
    window.addEventListener('beforeunload', keep)
    window.addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', keep)
    return () => {
      window.removeEventListener('beforeunload', keep)
      window.removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', keep)
    }
  }, [store, isChanged])

  const [refusal, setRefusal] = useState<EditProblem | null>(null)
  const [said, setSaid] = useState('')
  const attempt = useCallback((commands: Command | readonly Command[], words: string): Edited => {
    const done = store.do(commands, words)
    setRefusal(null)
    if (done.ok && done.change.size > 0) setSaid(words)
    return done
  }, [store])
  const run = useCallback((commands: Command | readonly Command[], words: string): Done | null => {
    const done = attempt(commands, words)
    if (done.ok) return done
    setRefusal(done.problem)
    return null
  }, [attempt])
  const write = useCallback((file: string, from: string, text: string, words: string): boolean => {
    setRefusal(null)
    const isDone = store.write(file, from, text, words)
    if (isDone) setSaid(words)
    return isDone
  }, [store])
  const takeBack = useCallback((what: 'undo' | 'redo') => {
    const words = store.getSnapshot()[what]
    const say = (one: string) => t(what === 'undo' ? 'studio.edit.undo.did' : 'studio.edit.redo.did', { what: one })
    const how = store[what](say)
    setRefusal(how === 'changed_since' ? { code: 'by_hand', message: t('studio.edit.changedSince', { what: words }) } : null)
    if (how === 'done') setSaid(say(words ?? ''))
  }, [store, t])
  const undo = useCallback(() => takeBack('undo'), [takeBack])
  const redo = useCallback(() => takeBack('redo'), [takeBack])
  return { client, project, store, now, files, model, findings: checked.findings, checkedFiles: checked.files, isLocked: toDecide.size > 0, hasMails, hasConnections, hasBases, hasFiles, hasQuestions, others, hasOthers, systems, company, hasScripts, hasContentRules, hasAlways, refusal, setRefusal, said, run, write, attempt, undo, redo }
}
