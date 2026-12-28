/**
 * One document of a knowledge base as an agent reads it, in the version that answers or in an older one: `?name=…&version=3`. The record of a
 * run leads here, so an old run still shows what stood there then (docs/agents/knowledge-bases.md).
 */
import { useId } from 'react'
import { addressOf, type Answer, ApiError } from '../../api/client.ts'
import { LongText, OutsideBox } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { dayIn } from '../../ui/time.ts'

interface Name {
  area: string
  base: string
  name: string
  /** Null: the one that answers now. */
  version: number | null
}
type OneDocument = Answer<'knowledge_bases.document'>

/** What stands behind the "?" of the address. A version that is none counts as none. */
export function documentOf(asked: URLSearchParams): Pick<Name, 'name' | 'version'> {
  const version = Number(asked.get('version'))
  return { name: asked.get('name') ?? '', version: Number.isSafeInteger(version) && version > 0 ? version : null }
}
const pathOf = ({ area, base, name, version }: Name): string => `${areaPath(area, 'knowledge-bases', base, 'document')}?${new URLSearchParams({ name, ...(version !== null && { version: String(version) }) })}`

export function BaseDocumentPage(asked: Name) {
  const { area, base, name, version } = asked
  const { t } = useTexts()
  const query = { name, ...(version !== null && { version }) }
  const known = useAnswer('knowledge_bases.document', { params: { area, base }, query })
  const { data } = known
  // whoever may read the document sees the base too
  const now = useAnswer('knowledge_bases.get', { params: { area, base } }).data?.inUse
  const isNotThere = known.error instanceof ApiError && known.error.code === 'not_found'
  return (
    <Page title={visible(data?.title ?? t('documents.one'))} {...(!isNotThere && { known })}>
      {isNotThere && <Notice>{t('bases.document.notThere')}</Notice>}
      {!isNotThere && data && (
        <>
          {now !== undefined && data.inVersion !== now && (
            <div className="mb-4 max-w-3xl">
              <Notice>
                <p>{t(data.inVersion < now ? 'bases.document.older' : 'bases.document.waits', { version: data.inVersion, now })}</p>
                {now > 0 && (
                  <Link to={pathOf({ ...asked, version: null })} className="font-medium underline underline-offset-2">
                    {t('bases.document.now')}
                  </Link>
                )}
              </Notice>
            </div>
          )}
          <Text document={data} of={asked} />
        </>
      )}
    </Page>
  )
}

function Text({ document: { title, address, changedOn, inVersion, notes, texts, hasFile }, of: { area, base, name } }: { document: OneDocument; of: Name }) {
  const { t, language } = useTexts()
  const { address: here } = useConsole()
  const id = useId()
  return (
    <section aria-labelledby={id} className="mb-6 max-w-3xl">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('documents.text')}
      </h2>
      <p className="mb-2 text-label break-words text-secondary">
        {t('bases.document.version', { version: inVersion, base: visible(base) })}
        {changedOn !== null && ` · ${t('documents.changed', { day: dayIn(language, changedOn.slice(0, 10)) })}`}
        {address !== null && /^https?:\/\//.test(address) && (
          <>
            {' · '}
            <a href={address} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t('bases.document.original')}
            </a>
          </>
        )}
      </p>
      {notes.length > 0 && (
        <div className="mb-3">
          <Notice title={t('bases.document.notes')}>
            <ul className="ms-4 list-disc break-words">
              {notes.map((note) => (
                <li key={note}>{visible(note)}</li>
              ))}
            </ul>
          </Notice>
        </div>
      )}
      <OutsideBox source={visible(title)} note={t('documents.outside')}>
        {texts.length === 0 && <p className="text-secondary">{t('documents.empty')}</p>}
        <ul className="space-y-3">
          {texts.map(({ place, text }, index) => (
            <li key={index}>
              {place !== '' && <p className="font-medium break-words">{visible(place)}</p>}
              <LongText text={text} label={place} />
            </li>
          ))}
        </ul>
      </OutsideBox>
      {hasFile && (
        <p className="mt-4">
          <ButtonLink href={here.base + addressOf('knowledge_bases.document_file', { area, base }, { name, version: inVersion })} download>
            {t('bases.document.file')}
          </ButtonLink>
        </p>
      )}
    </section>
  )
}
