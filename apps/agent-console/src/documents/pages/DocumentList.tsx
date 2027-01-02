/** The approved documents, those that need their owner first, and the search for one that is not approved yet. */
import { useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { dayIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import type { ApprovedDocument } from '../form.ts'
import { needsOwner } from '../owner.ts'
import { About, Refused, StateLine } from './parts.tsx'

/** A document system takes its time. */
export const SLOW_MS = 40_000

export function DocumentList({ area }: { area: string }) {
  const { t } = useTexts()
  const known = useAnswer('pages.list', { params: { area } })
  const { pages = [], owners = [], connections = [] } = known.data ?? {}
  const [open, others] = [pages.filter(needsOwner), pages.filter((page) => !needsOwner(page))]
  return (
    <Page title={t('documents.title')} known={known}>
      <p className="mb-4 max-w-prose text-secondary">{t('documents.about')}</p>
      {known.data && owners.length === 0 && pages.length === 0 && <Notice>{t('documents.notForYou')}</Notice>}
      {open.length > 0 && <Section title={t('documents.needYou')} area={area} pages={open} />}
      {others.length > 0 && <Section title={t('documents.approved')} area={area} pages={others} />}
      {owners.length > 0 && pages.length === 0 && <Notice>{t('documents.none')}</Notice>}
      {owners.length > 0 && (connections.length > 0 ? <Find area={area} connections={connections} known={pages} /> : <p className="mt-6 max-w-prose">{t('documents.noConnection')}</p>)}
      {known.data && (owners.length > 0 || pages.length > 0) && (
        <p className="mt-6">
          <Link to={areaPath(area, 'pages', 'answers')} className="underline underline-offset-2">
            {t('documents.toAnswers')}
          </Link>
        </p>
      )}
    </Page>
  )
}

const LIST = 'divide-y divide-subtle rounded-lg border bg-paper'
const TITLE = 'font-medium break-words underline-offset-2 hover:underline'

function Section({ title, area, pages }: { title: string; area: string; pages: ApprovedDocument[] }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="mb-6 max-w-3xl">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {title}
      </h2>
      <ul className={LIST}>
        {pages.map((page) => (
          <li key={`${page.connection} ${page.page}`} className="px-4 py-3">
            <Link to={areaPath(area, 'pages', page.connection, page.page)} className={TITLE}>
              {visible(page.title)}
            </Link>
            <StateLine page={page} />
            <About page={page} />
          </li>
        ))}
      </ul>
    </section>
  )
}

type Found = Answer<'pages.find'>['documents']
type Search = { is: 'nothing' } | { is: 'busy' } | { is: 'found'; connection: string; documents: Found } | { is: 'refused'; connection: string; error: ApiError | null }

function Find({ area, connections, known }: { area: string; connections: string[]; known: ApprovedDocument[] }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [search, setSearch] = useState<Search>({ is: 'nothing' })
  const field = useRef<HTMLInputElement>(null)
  // a later search is the one that counts, whichever answers first
  const last = useRef(0)
  const find = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const question = String(data.get('question') ?? '').trim()
    const connection = String(data.get('connection') ?? connections[0])
    if (question === '') return field.current?.focus()
    const number = ++last.current
    setSearch({ is: 'busy' })
    const result = await client('pages.find', { params: { area }, body: { connection, question } }, { timeoutMs: SLOW_MS }).then(
      ({ documents }): Search => ({ is: 'found', connection, documents }),
      (error: unknown): Search => ({ is: 'refused', connection, error: error instanceof ApiError ? error : null }),
    )
    if (number === last.current) setSearch(result)
  }
  return (
    <section aria-labelledby={id} className="mt-6 max-w-3xl">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('documents.find')}
      </h2>
      <form onSubmit={(event) => void find(event)} className="flex flex-wrap items-end gap-3">
        {connections.length > 1 && (
          <label className="basis-48 text-label">
            <span className="mb-1 block font-medium">{t('documents.find.where')}</span>
            <select name="connection" className={FIELD}>
              {connections.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="min-w-0 flex-1 basis-64 text-label">
          <span className="mb-1 block font-medium">{t('documents.find.words')}</span>
          <input ref={field} name="question" type="search" maxLength={500} className={FIELD} />
        </label>
        <Button type="submit" look="main" disabled={search.is === 'busy'}>
          {t('documents.find.go')}
        </Button>
      </form>
      <p className="mt-2 text-label text-secondary">{t('documents.find.own')}</p>
      <Said when={search} className="mt-3">
        {search.is === 'busy' && <p className="text-secondary">{t('documents.find.busy')}</p>}
        {search.is === 'refused' && <Refused error={search.error} area={area} connection={search.connection} />}
        {search.is === 'found' && <p className="text-label font-medium">{t('documents.find.count', { count: search.documents.length })}</p>}
      </Said>
      {search.is === 'found' && search.documents.length > 0 && (
        <ul className={`mt-2 ${LIST}`}>
          {search.documents.map(({ page, title, version, changedAt, isDraft, approved }) => (
            <li key={page} className="px-4 py-3">
              <Link to={areaPath(area, 'pages', search.connection, page)} className={TITLE}>
                {visible(title)}
              </Link>
              <p className="text-label break-words text-secondary">
                {t('documents.version', { version: visible(version) })}
                {changedAt !== null && ` · ${t('documents.changed', { day: dayIn(language, changedAt.slice(0, 10)) })}`}
              </p>
              <p className="text-label break-words">
                {isDraft ? t('documents.isDraft') : approved === null ? t('documents.notApproved') : t(approved.version === version ? 'documents.isApproved' : 'documents.isOther', { owner: approved.owner, version: visible(approved.version) })}
              </p>
              {known.filter((one) => one.connection === search.connection && one.page === page && (one.state === 'over' || one.state === 'later')).map((one) => <StateLine key={page} page={one} />)}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
