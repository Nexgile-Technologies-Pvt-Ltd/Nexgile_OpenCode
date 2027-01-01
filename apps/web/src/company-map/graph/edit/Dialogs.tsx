/** The dialogs in which somebody changes the map (GRF-2): each ends in one step that can be taken back, and nothing is sent before Save. Loaded with the first one that is opened. */
import { useState } from 'react'
import type { TFunction } from 'i18next'
import type { CompanyMapDecided, CompanyMapEntry, CompanyMapKind } from '@nexgile/platform-client'
import { type Change, change, idIn, isSameText, keyOf, kindOf, make, type MapText, newId, type Step, takeOut, takeOutStep, titleOf } from '@nexgile/agent-ontology/edit'
import { written } from '@nexgile/agent-spec/signs'
import { formatList, formatNumber } from '../../../format'
import { DangerButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { sessionStore } from '../../../shell/session'
import { kindWord } from '../../../studio/ontology/entry-words'
import { useMapText } from '../../../studio/ontology/map-text'
import { isGroup, isText, keepUnsent, unsentOf } from '../../../studio/unsent'
import { EntryForm, type Writing } from '../../write/EntryForm'
import { fromPerson } from '../../write/new'
import { NewEntryForm } from '../../write/NewEntry'
import type { Names } from '../words'
import type { About } from './about'
import { CompareDialog } from './CompareDialog'
import type { Desk, DeskState } from './desk'
import { deskCalls, namesOf } from './desk-calls'
import type { Doing, GraphEditing } from './editing'
import { Effects } from './Effects'
import { JoinDialog } from './JoinDialog'
import { sourcesIn } from './link'
import { LinkDialog } from './LinkDialog'
import { ClosedNote, quoted, ReadingStatus } from './parts'
import { SplitDialog } from './SplitDialog'
import { useKnown } from './use-known'

/** `key`: the entry to look at now. `out`: what is not there any more. */
export interface Done { key?: string; out?: readonly string[] }
export interface DialogsProps {
  doing: Exclude<Doing, { is: 'name' }>
  desk: Desk
  state: DeskState
  editing: GraphEditing
  about: About
  names: Names | undefined
  /** Null: nothing was done. */
  onDone(done: Done | null): void
  /** Something else first, or in another way. */
  onInstead(doing: Doing): void
  /** For what stands here when the code of the dialogs does not arrive (`lazyPart`). */
  onClose?(): void
}
export interface DialogProps<Is extends Doing['is']> extends Omit<DialogsProps, 'doing'> { doing: Extract<Doing, { is: Is }> }

export default function Dialogs(props: DialogsProps) {
  return dialogOf(props)
}
function dialogOf({ doing, ...props }: DialogsProps) {
  switch (doing.is) {
    case 'new': return <NewDialog {...props} doing={doing} />
    case 'change': return <ChangeDialog {...props} doing={doing as DialogProps<'change'>['doing']} />
    case 'out': return <OutDialog {...props} doing={doing as DialogProps<'out'>['doing']} />
    case 'link': return <LinkDialog {...props} doing={doing} />
    case 'join': return <JoinDialog {...props} doing={doing} />
    case 'split': return <SplitDialog {...props} doing={doing as DialogProps<'split'>['doing']} />
    case 'compare': return <CompareDialog {...props} doing={doing} />
  }
}

/** Those of which the person does not see everything, by name. */
export const closedNames = (t: TFunction, desk: Desk, step: Change): string | null => {
  const closed = desk.closedIn(step)
  const { now } = desk.getSnapshot()
  return closed.length === 0 ? null : formatList(closed.slice(0, 5).map((key) => { const text = now.get(key); return quoted(t, written(text ? titleOf(text) : idIn(key))) }))
}
const isInMap = (kind: CompanyMapKind): kind is Exclude<CompanyMapKind, 'match'> => kind !== 'match'

// --- A new entry ------------------------------------------------------------------------------------------------------------------------------

function NewDialog({ doing: { kind, first }, desk, editing, about, onDone }: DialogProps<'new'>) {
  const t = useMapText()
  const [calls] = useState(() => ({
    ...deskCalls(editing.calls, desk), name: `${editing.name}.graph`,
    // nothing is sent: it is one more step, and the map gets it with the others
    create: (body: { kind: CompanyMapKind; content: Record<string, unknown>; area?: string }): Promise<CompanyMapDecided> => {
      const { kind, content, area = null } = body
      const id = isInMap(kind) ? newId(desk.getSnapshot().now, kind, String(content.title ?? '')) : ''
      const text: MapText = { kind, id, content, area, sources: sourcesIn(content) }
      if (!desk.step((map, step) => make(map, text, step))) return Promise.reject(new Error('It is being saved.'))
      return Promise.resolve({ entry: { kind, id } as unknown as CompanyMapEntry, version: null } as CompanyMapDecided)
    },
  }))
  return (
    <SettingsDialog title={t('companyMap.write.newOf', { kind: kindWord(t, kind) })} onClose={() => onDone(null)} wide="lg" scrollBody name="map-new">
      <div className="flex min-w-0 flex-col gap-4" data-new-entry={kind}>
        <NewEntryForm
          kind={kind} calls={calls as Parameters<typeof NewEntryForm>[0]['calls']} client={editing.client} orgId={editing.orgId} roles={about.roles} areas={about.areas} sources={about.sources} mayApprove={false} begins={first}
          words={{ save: t('companyMap.graph.edit.take'), then: t('companyMap.graph.edit.thenHere') }} hrefOf={() => ''} onMade={(entry) => onDone({ key: keyOf(entry as { kind: CompanyMapKind; id: string }) })} onCancel={() => onDone(null)}
        />
      </div>
    </SettingsDialog>
  )
}

// --- All fields of an entry ---------------------------------------------------------------------------------------------------------------------

const isKept = (kept: unknown): kept is { was: string; writing: Writing } => isGroup(kept) && isText(kept.was) && isGroup(kept.writing) && isGroup(kept.writing.content) && (kept.writing.text === null || isText(kept.writing.text))
function ChangeDialog({ doing: { key }, desk, editing, about, onDone }: DialogProps<'change'>) {
  const t = useMapText()
  const known = useKnown(desk, [key])
  const place = `map.${editing.name}.graph.change.${key}`
  const [calls] = useState(() => deskCalls(editing.calls, desk))
  const [kept] = useState(() => unsentOf(place, isKept))
  const text = desk.getSnapshot().now.get(key)
  const was = JSON.stringify(text?.content)
  const close = (done: Done | null): void => { keepUnsent(place, null); onDone(done) }
  const kind = kindOf(key) as CompanyMapKind
  return (
    <SettingsDialog title={text ? t('companyMap.graph.edit.changeOf', { title: written(titleOf(text)) }) : t('studio.map.change.title')} onClose={() => onDone(null)} wide="lg" scrollBody name="map-change">
      {!known.isThere || !text ? <ReadingStatus known={known} /> : desk.of(key)?.more ? <ClosedNote /> : (
        <div className="flex min-w-0 flex-col gap-4" data-change-entry={key}>
          <EntryForm
            kind={kind} id={idIn(key)} was={text.content} first={kept?.writing ?? null} isOlder={kept !== null && kept.was !== was} names={namesOf(desk, text)} sources={about.sources} busy={false} calls={calls} tryIt={calls.tryIt} mayApprove={false}
            source={text.sources.find((one) => one.startsWith('database '))?.slice('database '.length) ?? ''} onSource={null} words={{ save: t('companyMap.graph.edit.take'), then: t('companyMap.graph.edit.thenHere') }}
            onWrite={(writing) => keepUnsent(place, writing && { was, writing })} onCancel={() => close(null)}
            onSave={(content) => {
              // whoever looked and left everything as it was has changed nothing
              if (isSameText(text, { ...text, content })) return close({ key })
              // whoever reads it has to see where it comes from
              const next = text.sources.length === 0 ? { ...content, source: fromPerson(sessionStore.snapshot().session?.user) } : content
              if (desk.step((map, id) => change(map, key, { content: next }, id))) close({ key })
            }}
          />
        </div>
      )}
    </SettingsDialog>
  )
}

// --- Out of the map -----------------------------------------------------------------------------------------------------------------------------

function OutDialog({ doing: { key }, desk, state, onDone }: DialogProps<'out'>) {
  const t = useMapText()
  const known = useKnown(desk, [key])
  const text = state.now.get(key)
  const plan = known.isThere && text ? takeOut(state.now, [key]) : null
  const more = plan ? plan.out.length - 1 : 0
  const closed = plan && closedNames(t, desk, plan)
  const title = text ? written(titleOf(text)) : ''
  const take = (): void => {
    let step: Step | null = null
    if (desk.step((map, id) => (step = takeOutStep(map, key, id)))) onDone({ out: (step as Step | null)?.out ?? [] })
  }
  return (
    <SettingsDialog
      title={t('companyMap.graph.edit.out.title', { title })} onClose={() => onDone(null)} wide scrollBody name="map-out" onSubmit={take}
      actions={<><SecondaryButton onClick={() => onDone(null)}>{t('common.cancel')}</SecondaryButton><DangerButton type="submit" disabled={plan === null || closed !== null} data-take-out="">{more > 0 ? t('companyMap.graph.edit.out.all', { count: more + 1, number: formatNumber(more + 1) }) : t('companyMap.graph.edit.out.one')}</DangerButton></>}
    >
      {plan === null ? <ReadingStatus known={known} /> : (
        <>
          <p className="text-label-sm text-secondary">{t('companyMap.graph.edit.out.about')}</p>
          <Effects effects={plan.effects} names={{ stays: title, follows: title }} of="out" choices={{}} onChoose={() => undefined} />
          {closed !== null && <ClosedNote names={closed} />}
        </>
      )}
    </SettingsDialog>
  )
}
