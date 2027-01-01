/**
 * Who sees something because of a part of the project (SGN-7), for the dialogs that change it: a specification's features
 * (also of a new one), a feature that is deleted, and a feature that moves (`useMoveQuestion`).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureTreeNode, MoveFeatureBody, SpecAreaReaders, SpecProjectDetail } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import { NotRead, type Choices } from '../components/choices'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { isNotTheirs, notRead } from '../not-read'
import type { SpecsProblem } from '../specs-errors'
import { AREAS_FLAG, moveChange, readerLabel, specChange, together, type PartChange, type PartReader } from './model'

type Call = Pick<SpecsClient, 'call'>
type MovedFeature = Pick<FeatureTreeNode, 'id' | 'parentId' | 'title'>

/** People, one a line, under a sentence. */
function Readers({ text, people, name }: { text: string; people: readonly PartReader[]; name: string }) {
  const { t } = useTranslation()
  if (people.length === 0) return null
  return (
    <div className="flex flex-col gap-0.5 text-label-sm" data-part-readers={name} data-count={people.length}>
      <p>{text}</p>
      <ul className="list-disc ps-5">
        {people.map(person => <li key={person.userId} className="min-w-0 break-words">{readerLabel(t, person)}</li>)}
      </ul>
    </div>
  )
}

/** Who sees a specification, and who gains and who loses it with the features chosen now; nothing where nobody has a part. */
export function SpecReaders({ change, fresh }: { change: PartChange; fresh: boolean }) {
  const { t } = useTranslation()
  if (change.after.length === 0 && change.lose.length === 0) return null
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-foreground/[0.03] p-3" aria-live="polite" data-spec-readers="">
      <Readers name="after" text={t('specs.areas.readers.spec')} people={change.after} />
      {!fresh && <Readers name="gain" text={t('specs.areas.readers.gainSpec')} people={change.gain} />}
      {!fresh && <Readers name="lose" text={t('specs.areas.readers.loseSpec')} people={change.lose} />}
    </div>
  )
}

/** The answers for features, each asked for once while the dialog is open. `answer` null: they are not known, or `unread` says that they could not be read. */
function useReaders(client: Call, orgId: string, projectId: string, ids: readonly string[], on: boolean): { answer: SpecAreaReaders | null; unread: Pick<Choices<never>, 'problem' | 'again'> } {
  const [known, setKnown] = useState<SpecAreaReaders>({ items: [] })
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [tries, setTries] = useState(0)
  const again = useCallback(() => setTries(n => n + 1), [])
  const missing = ids.filter(id => !known.items.some(i => i.documentId === id)).sort().join(',')
  useEffect(() => {
    if (!on || !missing) {
      setProblem(null)
      return
    }
    let live = true
    client.call('specs.areas.readers', { params: { orgId, projectId }, query: { documentIds: missing } }).then(
      answer => {
        if (!live) return
        setKnown(now => ({ items: [...now.items.filter(i => !answer.items.some(a => a.documentId === i.documentId)), ...answer.items] }))
        setProblem(null)
      },
      (error: unknown) => {
        const found = notRead('readers', error)
        // nobody is given something without a word: what is not known is said
        if (live) setProblem(isNotTheirs(found) ? null : found)
      },
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, missing, on, tries])
  return { answer: on && !missing ? known : null, unread: { problem, again } }
}

/** The note under the features of a specification. `current` null: a new one. */
export function SpecReadersNote({ client, orgId, projectId, current, selected }: { client: Call; orgId: string; projectId: string; current: readonly string[] | null; selected: readonly string[] }) {
  const on = useFlag(AREAS_FLAG, orgId)
  const { answer, unread } = useReaders(client, orgId, projectId, [...new Set([...(current ?? []), ...selected])], on)
  if (!answer) return <NotRead choices={unread} />
  return <SpecReaders change={specChange(answer, current ?? [], selected)} fresh={current === null} />
}

/** The note of a feature that is about to be deleted. */
export function DeletedReadersNote({ client, orgId, projectId, featureId }: { client: Call; orgId: string; projectId: string; featureId: string }) {
  const { t } = useTranslation()
  const on = useFlag(AREAS_FLAG, orgId)
  const { answer, unread } = useReaders(client, orgId, projectId, [featureId], on)
  if (!answer) return <NotRead choices={unread} />
  const people = together(answer.items.flatMap(i => (i.documentId === featureId ? i.readers : [])))
  if (people.length === 0) return null
  return <div className="rounded-md border border-border bg-foreground/[0.03] p-3"><Readers name="lose" text={t('specs.areas.readers.loseDeleted')} people={people} /></div>
}

/** The question of a move that changes who sees the feature; `change` null: that could not be read. */
export function MoveQuestion({ title, change, onAnswer }: { title: string; change: PartChange | null; onAnswer(move: boolean): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="move-feature"
      title={t('specs.areas.move.title', { title })}
      description={<p>{t('specs.areas.move.intro')}</p>}
      onClose={() => onAnswer(false)}
      onSubmit={() => onAnswer(true)}
      actions={
        <>
          <SecondaryButton onClick={() => onAnswer(false)} data-move-feature-cancel="">{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" autoFocus data-move-feature-confirm="">{t('specs.areas.move.confirm')}</PrimaryButton>
        </>
      }
    >
      {change ? (
        <>
          <Readers name="gain" text={t('specs.areas.move.gain')} people={change.gain} />
          <Readers name="lose" text={t('specs.areas.move.lose')} people={change.lose} />
        </>
      ) : (
        <p className="text-label-sm" data-part-readers="unknown">{t('specs.areas.move.unknown')}</p>
      )}
    </SettingsDialog>
  )
}

/**
 * Asks before a move that changes who sees a feature: `ask` answers true at once for one that changes nothing (within the
 * same parent, or where nobody has a part of the project), and after the person's answer for the others.
 */
export function useMoveQuestion(client: Call, orgId: string, project: Pick<SpecProjectDetail, 'id' | 'hasParts'>): { ask: ((node: MovedFeature, body: MoveFeatureBody) => Promise<boolean>) | undefined; question: ReactNode } {
  const on = useFlag(AREAS_FLAG, orgId) && project.hasParts === true
  const [open, setOpen] = useState<{ title: string; change: PartChange | null; answer(move: boolean): void } | null>(null)
  const waiting = useRef<((move: boolean) => void) | null>(null)
  // a page that goes away answers no, so that nothing moves behind it
  useEffect(() => () => waiting.current?.(false), [])
  const ask = useCallback(
    async (node: MovedFeature, body: MoveFeatureBody) => {
      if (body.parentId === node.parentId) return true
      const ids = [node.id, ...(body.parentId ? [body.parentId] : [])]
      let change: PartChange | null = null
      try {
        change = moveChange(await client.call('specs.areas.readers', { params: { orgId, projectId: project.id }, query: { documentIds: ids.join(',') } }), node.id, body.parentId)
      } catch {
        // nobody is given something without a word: the question says that it could not be read
      }
      if (change?.gain.length === 0 && change.lose.length === 0) return true
      waiting.current?.(false)
      return new Promise<boolean>(resolve => {
        const answer = (move: boolean) => {
          waiting.current = null
          setOpen(null)
          resolve(move)
        }
        waiting.current = answer
        setOpen({ title: node.title, change, answer })
      })
    },
    [client, orgId, project.id],
  )
  return { ask: on ? ask : undefined, question: open ? <MoveQuestion title={open.title} change={open.change} onAnswer={open.answer} /> : null }
}
