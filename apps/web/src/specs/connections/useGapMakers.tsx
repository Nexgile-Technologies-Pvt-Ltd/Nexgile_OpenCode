/**
 * What makes a thing that is missing in the line of a requirement (LNK-3), each with one press: the form for a source in its text, a work
 * item, and a test, which the agent drafts where it may be asked and the person writes otherwise. Nothing is made without the person.
 */
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_LIMITS, WORK_ITEM_LIMITS, type Connections, type OpenConnectionNode, type Spec, type SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { flagsStore } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { needsSetup, useAgentReadiness } from '../agent/readiness'
import { documentLabel, referenceKey } from '../agent/chat/references'
import { closeSheet } from '../components/sheet-address'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { NewWorkItemDialog } from '../items/NewWorkItem'
import { projectAllows } from '../permissions'
import { useProjectPeople } from '../project-people'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { draftFlagsOn, draftTestCasesWithAgent, requestTitle } from '../tests/draft-with-agent'
import { NewTestCaseDialog } from '../tests/NewTestCaseDialog'
import { useProjectVariants } from '../variants/project-variants'
import { hrefOfNode, wholeKey, type Gap } from './connections-model'
import type { Maker } from './ConnectionsMap'
import { linkAt, linkWhenOpen, openText, subscribeText } from './pressed-place'

interface At {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
}

export interface GapMakers {
  /** Null where this person may not make it. */
  makerOf(gap: Gap): Maker | null
  /** The gap whose form is being fetched. */
  busy: Gap | null
  problem: SpecsProblem | null
  /** The form that is open. */
  form: ReactNode
}

const cut = (words: string, chars: number): string => {
  const line = [...words.replace(/\s+/g, ' ').trim()]
  return line.length <= chars ? line.join('') : `${line.slice(0, chars - 1).join('').trimEnd()}…`
}
/** The requirement by its number and its words, as a title of its own has it. */
const nameOf = (start: OpenConnectionNode): string => (start.title === '' ? wholeKey(start.place.anchor ?? '') : start.title)

/** `answer` is that of the requirement; `onMade` reads it again. */
export function useGapMakers({ org, project, client, answer, mayAsk, onMade }: At & { answer: Connections | null; mayAsk: boolean; onMade(): void }): GapMakers {
  const { t } = useTranslation()
  const [form, setForm] = useState<{ gap: Gap; of: string; spec: Spec | null } | null>(null)
  const [busy, setBusy] = useState<Gap | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const isBusy = useRef(false)
  const start = answer?.nodes.find((n): n is OpenConnectionNode => n.ref === answer.of && !('hidden' in n))
  const { documentId = '', anchor = '', spec: slug } = start?.place ?? {}
  const link = useSyncExternalStore(subscribeText, () => linkAt(documentId), () => null)
  const isOpen = useSyncExternalStore(subscribeText, () => openText()?.documentId === documentId, () => false)
  const mayWrite = projectAllows(project, 'document.edit')
  // an agent without an AI connection drafts nothing: the person does then
  const agent = useAgentReadiness(mayAsk ? client : null, org.orgId, project.id)
  const asks = mayAsk && !needsSetup(agent, 'chat')
  const at = { org, project, client }

  if (!start || documentId === '' || anchor === '') return { makerOf: () => null, busy: null, problem: null, form: null }

  /** Reads the spec once, however often it is pressed, and opens the form of it. */
  const openForm = async (gap: Gap) => {
    if (isBusy.current) return
    isBusy.current = true
    setBusy(gap)
    setProblem(null)
    try {
      const spec = gap === 'work_item' && slug !== undefined ? await client.call('specs.specs.getBySlug', { params: { orgId: org.orgId, projectId: project.id, slug } }) : null
      setForm({ gap, of: start.ref, spec })
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      isBusy.current = false
      setBusy(null)
    }
  }
  const ask = async (from: HTMLElement) => {
    if (isBusy.current) return
    isBusy.current = true
    setBusy('test')
    const ref = { kind: 'document' as const, id: documentId }
    const words = { place: wholeKey(anchor), page: requestTitle(start.place.page ?? ''), words: requestTitle(start.title) }
    try {
      await draftTestCasesWithAgent({
        orgId: org.orgId,
        projectId: project.id,
        from,
        request: t(slug === undefined ? 'specs.tests.draft.ruleRequest' : 'specs.tests.draft.criterionRequest', words),
        // the page of the text names it already
        reference: isOpen ? null : { key: referenceKey(ref), ref, kind: 'document', label: documentLabel({ title: start.place.page ?? '', specTitle: null }) },
      })
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      isBusy.current = false
      setBusy(null)
    }
  }

  const makers: Record<Gap, () => Maker | null> = {
    source: () => {
      if (isOpen) return link && (() => { closeSheet(); link(anchor) })
      const page = hrefOfNode(start, { orgSlug: org.slug, projectKey: project.key })
      return mayWrite && page ? () => { linkWhenOpen(documentId, anchor); navigateShell(page.href) } : null
    },
    work_item: () => (projectAllows(project, 'workItem.write') && slug !== undefined ? () => void openForm('work_item') : null),
    test: () => {
      if (!mayWrite) return null
      if (asks && draftFlagsOn(org.orgId) && (slug !== undefined || flagsStore.isOn(org.orgId, 'specs.rule_tests'))) return (from) => void ask(from)
      return start.kind === 'criterion' && slug !== undefined && flagsStore.isOn(org.orgId, 'specs.tests') ? () => void openForm('test') : null
    },
  }
  const close = () => setForm(null)
  const made = () => {
    close()
    onMade()
  }
  // another requirement was opened meanwhile: its form is not this one
  const open = form?.of === start.ref ? form : null
  return {
    makerOf: (gap) => makers[gap](),
    busy,
    problem,
    form: open?.gap === 'work_item' && open.spec ? <ItemForm {...at} spec={open.spec} anchor={wholeKey(anchor)} title={nameOf(start)} onClose={close} onMade={made} />
      : open?.gap === 'test' ? <TestForm {...at} criterion={`${slug}:${wholeKey(anchor)}`} title={nameOf(start)} onClose={close} onMade={made} /> : null,
  }
}

interface FormProps extends At {
  title: string
  onClose(): void
  onMade(): void
}

function ItemForm({ org, project, client, spec, anchor, title, onClose, onMade }: FormProps & { spec: Spec; anchor: string }) {
  const { assignees } = useProjectPeople(client, org.orgId, project)
  const { snapshot } = useProjectSpecs(org.orgId, project.id, client)
  return (
    <NewWorkItemDialog
      org={org}
      project={project}
      client={client}
      features={[spec, ...snapshot.items.filter((one) => one.id !== spec.id)]}
      assignees={assignees}
      first={{ specId: spec.id, title: cut(title, WORK_ITEM_LIMITS.titleChars), requirement: { specId: spec.id, id: anchor } }}
      onClose={onClose}
      onCreated={onMade}
    />
  )
}

function TestForm({ org, project, client, criterion, title, onClose, onMade }: FormProps & { criterion: string }) {
  const { assignees } = useProjectPeople(client, org.orgId, project)
  const variants = useProjectVariants(org.orgId, project.id, client)
  return <NewTestCaseDialog orgId={org.orgId} projectId={project.id} client={client} people={assignees} variants={variants} first={{ title: cut(title, TEST_LIMITS.titleChars) }} criteria={[criterion]} onClose={onClose} onCreated={onMade} />
}
