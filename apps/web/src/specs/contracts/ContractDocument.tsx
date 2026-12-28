/**
 * An API contract of a spec (DSI-1) on its page: the file's text in the collaborative editor (`SpecDocumentEditor`),
 * and other views of it, chosen in the address (`?view=`): **Read** (`ContractReading`), **Changes**
 * (`ContractChanges`) and **Callers** (IMP-4, `ApiCallersView`). The editor stays connected under them. Its checks run while it is open (`checks.ts`), each
 * problem at its line; a line named in another view, in the Checks tab or by a comment opens in the source text. A result
 * of the search opens at its part (SPC-14): a route unfolded in Read (`&route=`), a component in the source (`?component=`).
 *
 * Editors rename it, replace its text with a file, choose the repository's file it is compared with, and delete it.
 */
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { FileUp, FolderGit2, Pencil, Trash2 } from 'lucide-react'
import type { SpecContract } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ApiCallersView } from '../api-callers/ApiCallersView'
import { ShellLink } from '../components/parts'
import { showThreadText } from '../comments/attach'
import { commentStoreFor } from '../comments/store'
import { useInDocumentMenu } from '../editor/document-menu'
import { reportEditorProblem } from '../editor/report'
import { revealRange } from '../editor/reveal'
import { SpecDocumentEditor, type EditorParts, type SpecDocumentEditorProps } from '../editor/SpecDocumentEditor'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specContractPath, specPath } from '../paths'
import { onSearchJump } from '../search/jump'
import { startContractChecks } from './checks'
import { ContractChanges } from './ContractChanges'
import { DeleteContractDialog, RenameContractDialog, ReplaceContractDialog, RepositoryFileDialog } from './ContractDialogs'
import { ContractReading, useContractOutline } from './ContractReading'
import { contractPartOf, contractViewOf, contractViews, type ContractPart, type ContractViewName } from './model'
import { createContractLibrary, type ContractLibrary } from './references'
import { lineStarts, rangeAt, rangeOfLine, settledText } from './text'
import { contractClient } from './worker-client'

/** What to show once the source text is on the page: a range of it, or a comment thread's words. */
type Place = { from: number; to: number } | { thread: string }

type DialogName = 'rename' | 'replace' | 'repository' | 'delete'

export interface ContractDocumentProps {
  client: SpecsClient
  orgSlug: string
  projectKey: string
  spec: { id: string; slug: string }
  contract: SpecContract
  /** The other contracts of the spec as they are listed: a change of them is read by the checks. */
  contracts: readonly SpecContract[]
  /** The person may rename, replace and delete it now. */
  mayEdit: boolean
  /** The person may choose the repository's file, also while the contract is approved. */
  mayChooseFile: boolean
  /** Where its requirements are; null when the spec has none. */
  hasRequirements: boolean
  editor: Omit<SpecDocumentEditorProps, 'above' | 'instead' | 'document' | 'specId'>
  /** Something about the contract changed: the list is read again. */
  onChanged(contract?: SpecContract): void
  onDeleted(): void
}

export function ContractDocument({ client, orgSlug, projectKey, spec, contract, contracts, mayEdit, mayChooseFile, hasRequirements, editor: editorProps, onChanged, onDeleted }: ContractDocumentProps) {
  const { t } = useTranslation()
  // IMP-4: who calls the API is nothing for people with a part of the project
  const callersOn = useFlag('specs.api_callers', editorProps.orgId) && !editorProps.part
  const views = contractViews({ callersOn, part: editorProps.part === true })
  const search = useShellSearch()
  const view = contractViewOf(search, views)
  const [place, setPlace] = useState<Place | null>(null)
  const [dialog, setDialog] = useState<DialogName | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  // what was done is said until the person goes on: to another view or another action
  useEffect(() => setSaid(null), [view, contract.id])
  const open = (name: DialogName) => {
    setSaid(null)
    setDialog(name)
  }
  const isInMenu = useInDocumentMenu('contract', [
    mayEdit && { id: 'contract-replace', group: 'work', order: 40, icon: FileUp, label: t('specs.frame.menu.contractReplace'), data: { 'data-contract-action': 'replace' }, onSelect: () => open('replace') },
    mayChooseFile && { id: 'contract-repository', group: 'repository', order: 10, icon: FolderGit2, label: t('specs.frame.menu.contractRepository'), data: { 'data-contract-action': 'repository' }, onSelect: () => open('repository') },
    mayEdit && { id: 'contract-rename', group: 'place', order: 5, icon: Pencil, label: t('specs.frame.menu.contractRename'), data: { 'data-contract-action': 'rename' }, onSelect: () => open('rename') },
    mayEdit && { id: 'contract-delete', group: 'danger', order: 5, icon: Trash2, danger: true, label: t('specs.frame.menu.contractDelete'), data: { 'data-contract-action': 'delete' }, onSelect: () => open('delete') },
  ])
  const { orgId, projectId } = editorProps
  // the same result chosen again changes no address, and is shown again
  const [turn, setTurn] = useState(0)
  useEffect(() => onSearchJump((jump) => jump.documentId === contract.id && setTurn((n) => n + 1)), [contract.id])
  const part = useMemo(() => contractPartOf(search, view, turn), [search, turn, view])
  const library = useMemo(() => createContractLibrary(client, orgId, projectId), [client, orgId, projectId])
  const listed = contracts.map((c) => `${c.name}:${c.revision}`).join('|')
  useEffect(() => library.forget(), [library, listed])

  const pathOf = (name: ContractViewName) => specContractPath(orgSlug, projectKey, spec.slug, contract.id, name === 'source' ? {} : { view: name })
  const source = pathOf('source')
  const show = useCallback(
    (at: Place) => {
      setPlace(at)
      navigateShell(source)
    },
    [source],
  )
  const showLine = (editor: Editor | null, line: number) => {
    if (!editor || editor.isDestroyed) return
    const settled = settledText(editor.state.doc)
    show(rangeOfLine(settled, lineStarts(settled.text), line))
  }

  const above = (parts: EditorParts) => (
    <div className="flex flex-col gap-3">
      <ContractWork parts={parts} view={view} contract={contract} specSlug={spec.slug} client={client} library={library} place={place} part={part} onPlace={show} onShown={() => setPlace(null)} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t('specs.contracts.view.label')}>
          <ul className="flex flex-wrap gap-1">
            {views.map((name) => (
              <li key={name}>
                <ShellLink href={pathOf(name)} aria-current={name === view ? 'page' : undefined} className={`inline-flex h-8 items-center rounded-md border px-3 text-label-sm no-underline ${name === view ? 'border-accent font-medium text-foreground' : 'border-border text-foreground/70 hover:text-foreground'}`} data-contract-view={name}>
                  {t(`specs.contracts.view.${name}`)}
                </ShellLink>
              </li>
            ))}
          </ul>
        </nav>
        {!isInMenu && (mayEdit || mayChooseFile) && (
          <div className="flex flex-wrap gap-2" data-contract-actions="">
            {mayEdit && <SecondaryButton onClick={() => open('replace')} data-contract-action="replace">{t('specs.contracts.replace.action')}</SecondaryButton>}
            {mayChooseFile && <SecondaryButton onClick={() => open('repository')} data-contract-action="repository">{t('specs.contracts.path.action')}</SecondaryButton>}
            {mayEdit && <SecondaryButton onClick={() => open('rename')} data-contract-action="rename">{t('specs.contracts.rename.action')}</SecondaryButton>}
            {mayEdit && <SecondaryButton onClick={() => open('delete')} data-contract-action="delete">{t('specs.contracts.delete.action')}</SecondaryButton>}
          </div>
        )}
      </div>
      {said && <Notice tone="info"><span data-contract-said={said}>{t(said)}</span></Notice>}
    </div>
  )
  const instead = (parts: EditorParts) =>
    view === 'source' ? null : view === 'read' ? (
      <ReadView parts={parts} contract={contract} specSlug={spec.slug} library={library} part={part} requirementsHref={hasRequirements ? specPath(orgSlug, projectKey, spec.slug, 'requirements') : null} onShowLine={(line) => showLine(parts.ctx.editor, line)} />
    ) : view === 'callers' ? (
      <ApiCallersView client={client} orgId={orgId} contract={contract} />
    ) : (
      <ContractChanges client={client} orgId={orgId} contract={contract} callersOn={callersOn} mayPlan={mayChooseFile} callersHref={pathOf('callers')} onShowLine={(line) => showLine(parts.ctx.editor, line)} onChooseFile={mayChooseFile ? () => open('repository') : null} />
    )

  const close = () => setDialog(null)
  const changed = (words: string | null) => (next?: SpecContract) => {
    setDialog(null)
    setSaid(words)
    library.forget()
    onChanged(next)
  }
  const dialogProps = { client, orgId, contract, onClose: close }
  return (
    <>
      <SpecDocumentEditor {...editorProps} specId={spec.id} document={{ id: contract.id, kind: 'contract', lock: contract.lock, title: contract.name, fileName: contract.name, name: contract.name }} above={above} instead={instead} />
      {dialog === 'rename' && <RenameContractDialog {...dialogProps} onChanged={changed(null)} />}
      {dialog === 'repository' && <RepositoryFileDialog {...dialogProps} onChanged={changed('specs.contracts.path.saved')} />}
      {dialog === 'replace' && <ReplaceContractDialog {...dialogProps} onReplaced={(different) => changed(different ? 'specs.contracts.replace.done' : 'specs.contracts.replace.same')()} onStale={() => onChanged()} />}
      {dialog === 'delete' && <DeleteContractDialog {...dialogProps} onDeleted={onDeleted} />}
    </>
  )
}

/** What runs beside the text whatever is shown: the checks, and going to a place in it once it is on the page. */
function ContractWork({ parts, view, contract, specSlug, client, library, place, part, onPlace, onShown }: {
  parts: EditorParts
  view: ContractViewName
  contract: SpecContract
  specSlug: string
  client: SpecsClient
  library: ContractLibrary
  place: Place | null
  part: ContractPart | null
  onPlace(place: Place): void
  onShown(): void
}) {
  const { t } = useTranslation()
  const { editor, orgId } = parts.ctx
  const translate = useRef(t)
  translate.current = t
  const { id, specId, name } = contract
  const ready = parts.ready
  // SGN-7: what the server checks reads the whole spec's project, and is not for somebody with a part of it, or its guest
  const api = parts.ctx.part ? null : client
  useEffect(() => {
    if (!editor || editor.isDestroyed || !ready) return
    return startContractChecks(
      editor,
      { orgId, specId, documentId: id, specSlug, name },
      { client: contractClient(), library, api, t: (key, values) => translate.current(key, values), report: (error) => reportEditorProblem(error, 'checks', id) },
    )
  }, [api, editor, id, library, name, orgId, ready, specId, specSlug])

  const go = useRef(onPlace)
  go.current = onPlace
  // while another view is shown nobody is in the text: a selection someone sets there (a finding, a suggestion), or a
  // comment someone opens, asks for the source. A change of the shared text moves the selection too: not that
  useEffect(() => {
    if (!editor || editor.isDestroyed || view === 'source') return
    const onTransaction = ({ transaction }: { transaction: { selectionSet: boolean; docChanged: boolean; getMeta(key: unknown): unknown; selection: { from: number; to: number } } }) => {
      if (transaction.selectionSet && !transaction.docChanged && transaction.getMeta(ySyncPluginKey) === undefined) go.current({ from: transaction.selection.from, to: transaction.selection.to })
    }
    editor.on('transaction', onTransaction)
    const comments = commentStoreFor(client, orgId, id)
    let selected = comments.selected()
    const stop = comments.subscribe(() => {
      const now = comments.selected()
      if (now === selected) return
      selected = now
      if (now !== null && comments.placed().has(now)) go.current({ thread: now })
    })
    return () => {
      editor.off('transaction', onTransaction)
      stop()
    }
  }, [client, editor, id, orgId, view])

  useEffect(() => {
    if (!place || view !== 'source' || !editor || editor.isDestroyed || !ready) return
    if ('thread' in place) showThreadText(editor, commentStoreFor(client, orgId, id), place.thread)
    else revealRange(editor, place)
    onShown()
  }, [client, editor, id, onShown, orgId, place, ready, view])

  useEffect(() => {
    if (part?.kind !== 'component' || !editor || editor.isDestroyed || !ready) return
    let current = true
    const { text } = settledText(editor.state.doc)
    contractClient()
      .run({ task: 'component', component: part.name, text }, `component:${id}`)
      .then(
        (offset) => {
          if (current && !editor.isDestroyed && typeof offset === 'number') revealRange(editor, rangeAt(settledText(editor.state.doc), offset))
        },
        // the text is open without it
        () => {},
      )
    return () => {
      current = false
    }
  }, [editor, id, part, ready])
  return null
}

function ReadView({ parts, contract, specSlug, library, part, requirementsHref, onShowLine }: { parts: EditorParts; contract: SpecContract; specSlug: string; library: ContractLibrary; part: ContractPart | null; requirementsHref: string | null; onShowLine(line: number): void }) {
  const work = contractClient()
  const { state, reload } = useContractOutline(parts.ready ? parts.ctx.editor : null, { documentId: contract.id, specSlug, name: contract.name }, work, library)
  return <ContractReading state={state} client={work} part={part} requirementsHref={requirementsHref} onRetry={reload} onShowLine={onShowLine} />
}
