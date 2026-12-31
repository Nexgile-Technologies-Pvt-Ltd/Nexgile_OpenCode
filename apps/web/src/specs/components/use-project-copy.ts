/**
 * The form of a new project made from this one, without its look: **Copy project** (SPJ-1) and **Divide the project** (BIG-1) use it.
 * One `Idempotency-Key` per submission, so a double click or a Retry makes one project. The focus goes to the name when it opens, and
 * to the field that the server refused.
 *
 * #2408: the new project is there from the first moment, and what goes into it comes after. When the server goes away in the middle, no
 * answer says so. So after a failure that may hide one (`mayBeMade`) the form looks whether the project is there now, and treats it as made.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectCopy, SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useKeyCheck } from '../hooks/useKeyCheck'
import { projectsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { keyAfterKeyInput, keyAfterNameChange, type KeyField } from '../key-suggest'
import { checkCopy, copiedOf, copyBody, copyDefaults, copyProblem, type CopyValues } from '../project-copy'
import { codeOf, reasonOf, statusOf } from '../../shell/errors'
import { useSession } from '../../shell/session'
import { serverNow } from '../../server-clock'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import type { CopyFieldsProps } from './CopyProjectDialog'

export interface Copied {
  project: SpecProjectDetail
  copy: ProjectCopy
}

/** Whether the project may be there although the server did not say so: the answer was lost on the way, or a first press made it and the next one finds its key taken. */
export function mayBeMade(error: unknown): boolean {
  const status = statusOf(error)
  return status === undefined || status >= 500 || codeOf(error) === 'key_taken' || reasonOf(error) === 'idempotency_in_progress'
}

/** What the server's clock and ours may be apart: the header that tells its time has whole seconds. */
const CLOCKS_APART_MS = 5_000

/** The project with this key when this person made it from this one since `since`, with its copy as it stands; null when there is none, or it cannot be asked. */
export async function madeMeanwhile(client: SpecsClient, orgId: string, wanted: { sourceId: string; key: string; userId: string | null; since: number }): Promise<Copied | null> {
  try {
    const project = await client.call('specs.projects.getByKey', { params: { orgId, key: wanted.key } })
    const copy = await client.call('specs.projects.copyRecord', { params: { orgId, projectId: project.id } })
    const isIt = copy.sourceProjectId === wanted.sourceId && copy.createdBy !== null && copy.createdBy === wanted.userId && Date.parse(copy.createdAt) >= wanted.since - CLOCKS_APART_MS
    return isIt ? { project, copy } : null
  } catch {
    return null
  }
}

export interface ProjectCopyForm {
  fields: CopyFieldsProps
  busy: boolean
  /** What went wrong that belongs to no field. */
  problem: SpecsProblem | null
  result: Copied | null
  /** Shows the result instead of the form. */
  setResult(result: Copied): void
  /** The name follows what the person chooses, until they wrote one. */
  suggestName(name: string): void
  submit(event?: FormEvent): Promise<void>
}

export interface ProjectCopyInput {
  org: Pick<CurrentOrg, 'orgId' | 'slug' | 'personal'>
  project: Pick<SpecProjectDetail, 'id' | 'name' | 'key' | 'description' | 'visibility'>
  client: SpecsClient
  /** What the form cannot check itself: false when something is missing, which then has the focus. */
  isReady?(): boolean
  /** BIG-1: of the features only these. */
  features?: readonly string[]
  onDone(copied: Copied): void
}

export function useProjectCopy({ org, project, client, isReady, features, onDone }: ProjectCopyInput): ProjectCopyForm {
  const { t } = useTranslation()
  const start = useMemo(() => copyDefaults(project, name => t('specs.project.copy.defaultName', { name }), org.personal), [project, org.personal, t])
  const [values, setValues] = useState<CopyValues>(start.values)
  const [keyField, setKeyField] = useState<KeyField>(start.keyField)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [result, setResult] = useState<Copied | null>(null)
  const { session } = useSession()
  const open = useRef(true)
  /** When this form was sent for the first time. */
  const since = useRef<number | null>(null)
  const isNamed = useRef(false)
  const nameRef = useRef<HTMLInputElement>(null) as RefObject<HTMLInputElement>
  const keyRef = useRef<HTMLInputElement>(null) as RefObject<HTMLInputElement>
  // The field the server refused takes the focus once the form is enabled again (a disabled field cannot take it)
  const [refocus, setRefocus] = useState<'name' | 'key' | null>(null)
  const submitter = useMemo(
    () => new Submitter<ReturnType<typeof copyBody>, Copied>((body, idempotencyKey) =>
      client.call('specs.projects.copy', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey })),
    [client, org.orgId, project.id],
  )
  const keyCheck = useKeyCheck(client, org.orgId, values.key, result === null && !busy)

  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  useEffect(() => {
    if (busy || refocus === null) return
    ;(refocus === 'key' ? keyRef : nameRef).current?.focus()
    setRefocus(null)
  }, [busy, refocus])

  function rename(name: string) {
    const nextKey = keyAfterNameChange(keyField, name)
    setKeyField(nextKey)
    setValues(v => ({ ...v, name, key: nextKey.value }))
    if (problem?.field === 'name' || (problem?.field === 'key' && nextKey.value !== values.key)) setProblem(null)
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (isReady && !isReady()) return
    const found = checkCopy(values)
    if (found.length > 0) {
      const first = found[0]!.field
      if (first === 'name') nameRef.current?.focus()
      else if (first === 'key') keyRef.current?.focus()
      else document.querySelector<HTMLInputElement>(`[data-copy-project-fields] ${first === 'parts' ? '[data-copy-part]' : 'textarea'}`)?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    since.current ??= serverNow()
    let outcome = await submitter.submit(copyBody(values, features))
    if (outcome.kind === 'failed' && mayBeMade(outcome.error)) {
      const made = await madeMeanwhile(client, org.orgId, { sourceId: project.id, key: values.key, userId: session?.user.id ?? null, since: since.current })
      if (made) outcome = { kind: 'done', value: made }
    }
    if (outcome.kind === 'done') {
      const { project: made, copy } = outcome.value
      // The Specs home shows it at once, whether the dialog is still open or not
      projectsStore(org.orgId, client).update(items => [{ ...made, specsCount: 0, featuresCount: copiedOf(copy, 'features'), lastActivityAt: made.updatedAt }, ...items.filter(p => p.id !== made.id)])
    }
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onDone(outcome.value)
    else if (outcome.kind === 'failed') {
      const refused = copyProblem(outcome.error)
      setProblem(refused)
      if (refused.field) setRefocus(refused.field)
    }
  }

  return {
    fields: {
      values,
      keyField,
      keyCheck,
      personal: org.personal,
      faults: touched ? checkCopy(values) : [],
      problem,
      busy,
      nameRef,
      keyRef,
      onName: (name) => {
        isNamed.current = true
        rename(name)
      },
      onKey: (text) => {
        const nextKey = keyAfterKeyInput(text)
        setKeyField(nextKey)
        setValues(v => ({ ...v, key: nextKey.value }))
        if (problem?.field === 'key') setProblem(null)
      },
      onChange: next => setValues(v => ({ ...v, ...next })),
    },
    busy,
    problem: problem && !problem.field ? problem : null,
    result,
    setResult,
    suggestName: name => !isNamed.current && rename(name),
    submit,
  }
}
