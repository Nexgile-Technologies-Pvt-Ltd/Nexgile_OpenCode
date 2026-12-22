/**
 * RPO-1 step 8: the Design page's note on code links that are missing in their document's own repository while the
 * project has another one that may hold them (the document list's `missingHere`). People who may suggest get **Check
 * links that are missing here in the other repositories** (`specs.designDocs.elsewhere`): the links found in exactly one
 * other repository become suggestions in their documents, and the note says how many there are and what is left to do
 * by hand. The answer stays until the page is left, also when no such link is left to count and the button is gone.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type LinksElsewhere, type MissingHere } from '@nexgile/platform-client'
import { FolderSearch } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'

/** The sentence of each thing an answer can say. */
const LINE_KEYS = {
  suggested: 'specs.designDocs.elsewhere.suggested',
  notWritten: 'specs.designDocs.elsewhere.notWritten',
  several: 'specs.designDocs.elsewhere.several',
  nowhere: 'specs.designDocs.elsewhere.nowhere',
  waiting: 'specs.designDocs.elsewhere.waiting',
  notRead: 'specs.designDocs.elsewhere.notRead',
  more: 'specs.designDocs.elsewhere.more',
  nothing: 'specs.designDocs.elsewhere.nothing',
} as const

interface ElsewhereLine {
  id: keyof typeof LINE_KEYS
  values: Record<string, string | number>
}

/** What an answer says: a sentence with its values for each thing it found. */
export function elsewhereLines(answer: LinksElsewhere): ElsewhereLine[] {
  const lines: ElsewhereLine[] = []
  const add = (id: ElsewhereLine['id'], count: number) => count > 0 && lines.push({ id, values: { count } })
  if (answer.suggestions > 0) lines.push({ id: 'suggested', values: { count: answer.suggestions, documents: answer.documents } })
  // the document's list of suggestions is full, or suggestions are switched off
  else add('notWritten', answer.found)
  add('several', answer.several)
  add('nowhere', answer.nowhere)
  add('waiting', answer.waiting)
  if (answer.notRead.length > 0) lines.push({ id: 'notRead', values: { repositories: answer.notRead.map((r) => r.fullName).join(', ') } })
  if (answer.more) lines.push({ id: 'more', values: {} })
  return lines.length > 0 ? lines : [{ id: 'nothing', values: {} }]
}

interface Props {
  orgId: string
  projectId: string
  missing: MissingHere | null
  maySuggest: boolean
  client: Pick<SpecsClient, 'call'>
  /** The suggestions are written: the page reads its documents again. */
  onChecked: () => void
}

export function MissingHereNote({ orgId, projectId, missing, maySuggest, client, onChecked }: Props) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ busy: boolean; answer: LinksElsewhere | null; error: unknown }>({ busy: false, answer: null, error: null })
  const answered = useRef<HTMLDivElement>(null)
  // the button goes once nothing is left to check: someone who pressed it by keyboard goes on from the answer
  useEffect(() => {
    if (state.answer && !missing && (document.activeElement === null || document.activeElement === document.body)) answered.current?.focus()
  }, [state.answer, missing])
  const check = async () => {
    if (state.busy) return
    setState({ busy: true, answer: null, error: null })
    try {
      const answer = await client.call('specs.designDocs.elsewhere', { params: { orgId, projectId } }, { idempotencyKey: createIdempotencyKey() })
      setState({ busy: false, answer, error: null })
      onChecked()
    } catch (error) {
      setState({ busy: false, answer: null, error })
    }
  }
  if (!missing && !state.busy && !state.answer && state.error === null) return null
  return (
    <section aria-labelledby="missing-here-title" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-missing-here={missing ? `${missing.links}/${missing.documents}` : ''}>
      <div className="flex min-w-0 items-start gap-3">
        <FolderSearch aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="missing-here-title" className="text-label-lg font-semibold">{t('specs.designDocs.elsewhere.title')}</h2>
          {missing && <p className="text-label-sm">{t('specs.designDocs.elsewhere.note', { count: missing.links, documents: missing.documents })}</p>}
          {maySuggest && <p className="text-label-sm text-foreground/70">{t('specs.designDocs.elsewhere.hint')}</p>}
        </div>
      </div>
      {maySuggest && (missing || state.busy) && (
        <SecondaryButton className="h-auto min-h-9 max-w-full self-start whitespace-normal text-left" aria-disabled={state.busy} onClick={() => void check()} data-missing-here-check="">
          {t(state.busy ? 'specs.designDocs.elsewhere.checking' : 'specs.designDocs.elsewhere.check')}
        </SecondaryButton>
      )}
      <div ref={answered} tabIndex={-1} role="status" className="flex min-w-0 flex-col gap-1 -mx-2 -my-1 rounded-md px-2 py-1 outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-missing-here-answer="">
        {state.answer &&
          elsewhereLines(state.answer).map(({ id, values }) => (
            <p key={id} className="break-words text-label-sm" data-missing-here-line={id}>
              {t(LINE_KEYS[id], values)}
            </p>
          ))}
      </div>
      {state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} />}
    </section>
  )
}
