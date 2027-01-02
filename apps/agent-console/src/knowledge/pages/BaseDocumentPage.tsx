/**
 * One document of a knowledge base as an agent reads it, in the version that answers or in an older one: `?name=…&version=3`. The record of a
 * run leads here, so an old run still shows what stood there then (docs/agents/knowledge-bases.md). With `&from=2` it shows what is different to that version, and with
 * `&part=4` it begins at the place that a fact comes from, or that a search has found. Of a scan or a photo, the picture of the page stands there too.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { addressOf, ApiError } from '../../api/client.ts'
import { isNotInText, noticedTexts } from '../../files/holds.ts'
import { isOnPaper } from '../../files/on-paper.ts'
import { OnPaper } from '../../files/OnPaper.tsx'
import { OutsideBox } from '../../inbox/pages/Values.tsx'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { changedDayIn, dateIn } from '../../ui/time.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { type AskedDocument, basePath, documentPath, sourcePath } from '../address.ts'
import { desksOf } from '../adding.ts'
import { type Kept, useKept } from '../kept.ts'
import { nameOfIndex } from '../name-of-index.ts'
import { systemCalled, systemOfDocument } from '../systems.ts'
import { type OneBase, type OneDocument, readerName, recognisedIn, standsOutside } from '../words.ts'
import { AboutDocument, ReadersOfDocument } from './DocumentDialogs.tsx'
import { Differences, DocumentText } from './DocumentText.tsx'
import { Refused } from './Refused.tsx'
import { WhoHasRead } from './WhoHasRead.tsx'

type Texts = NonNullable<OneDocument['texts']>

interface PageOfDocument extends AskedDocument {
  area: AreaOfMe
  me: string
  base: string
}
/** What the ways to change a document get. */
export interface OfDocument {
  area: AreaOfMe
  me: string
  base: OneBase
  document: OneDocument
  /** When the page heard last. */
  at: number | null
  refresh(): Promise<void>
}

export function BaseDocumentPage({ area, me, base: id, name, version, from, part, at }: PageOfDocument) {
  const { t } = useTexts()
  const { address } = useConsole()
  const params = { area: area.id, base: id }
  const known = useAnswer('knowledge_bases.document', { params, query: { name, ...(version !== null && { version }) } })
  const kept = useKept(known)
  const { data } = kept
  // whoever sees the document sees the base too
  const ofBase = useAnswer('knowledge_bases.get', { params })
  const base = ofBase.data
  const isNotThere = kept.isGone && !kept.isKept
  const isNewest = base !== undefined && data !== undefined && data.inVersion === base.latest
  const refresh = async (): Promise<void> => void (await Promise.all([known.refresh(), ofBase.refresh()]))
  // somebody has changed the document here, and where the owner has to approve it, the version of this address stays as it was
  const [follows, setFollows] = useState(false)
  useEffect(() => {
    if (!follows || !base || !data) return
    setFollows(false)
    if (data.inVersion !== base.latest) address.go(documentPath(area.id, id, { name, version: base.latest === base.inUse ? null : base.latest }), { replace: true, isByPerson: true })
  }, [follows])
  return (
    <Page title={visible(data?.title ?? t('documents.one'))} above={<BackToBase area={area.id} id={id} title={base?.title ?? id} />} {...(!isNotThere && { known: kept.shown })}>
      {isNotThere && <Notice>{t('bases.document.notThere')}</Notice>}
      {/* a wrong document is often taken out at once, and then somebody asks who has read it */}
      {isNotThere && base?.may.change && (
        <div className="mt-4">
          <WhoHasRead area={area} base={id} name={name} version={null} hasVersions={!standsOutside(base)} timeZone={base.timeZone} />
        </div>
      )}
      {!isNotThere && data && (
        <>
          {base && !standsOutside(base) && data.inVersion !== base.inUse && (
            <div className="mb-4 max-w-3xl">
              <Notice>
                <p>{t(data.inVersion < base.inUse ? 'bases.document.older' : 'bases.document.waits', { version: data.inVersion, now: base.inUse })}</p>
                {base.inUse > 0 && (
                  <Link to={documentPath(area.id, id, { name })} className="font-medium underline underline-offset-2">
                    {t('bases.document.now')}
                  </Link>
                )}
              </Notice>
            </div>
          )}
          {base?.may.change && !standsOutside(base) && (isNewest || kept.isKept) && <Ways area={area} me={me} base={base} document={data} at={kept.at} refresh={refresh} kept={kept} onSaved={() => void refresh().then(() => setFollows(true))} />}
          <About document={data} of={id} area={area.id} seesReaders={base?.may.change === true} index={base && standsOutside(base) ? base.index : null} timeZone={base?.timeZone} />
          {base?.may.change && <WhoHasRead key={data.inVersion} area={area} base={id} name={name} version={data.version} hasVersions={!standsOutside(base)} timeZone={base.timeZone} />}
          {data.texts === null ? (
            <Notice>{t('bases.document.notForYou')}</Notice>
          ) : from !== null && from !== data.inVersion ? (
            <Compared area={area.id} base={id} name={name} from={from} document={data} texts={data.texts} />
          ) : (
            <Text document={data} texts={data.texts} area={area} base={id} part={part} at={at} />
          )}
          <AreaClock timeZone={base?.timeZone} />
        </>
      )}
    </Page>
  )
}

function BackToBase({ area, id, title }: { area: string; id: string; title: string }) {
  return (
    <Link to={basePath(area, id)} className="inline-flex min-h-8 max-w-full items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> <span className="min-w-0 wrap-anywhere">{visible(title)}</span>
    </Link>
  )
}

const Notes = ({ notes }: { notes: readonly string[] }) =>
  notes.length > 0 && (
    <ul className="ms-4 list-disc break-words">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  )

/** A step of a workflow has brought it: which one, with the way to its run for whoever may open that. */
function CameFrom({ from: { package: of, packageTitle, workflow, workflowTitle, run }, area, timeZone }: { from: NonNullable<OneDocument['cameFrom']>; area: string; timeZone: string | undefined }) {
  const { t, language } = useTexts()
  const named = visible(packageTitle ?? of)
  if (workflow === null) return <p className="wrap-anywhere">{t('bases.document.cameFrom.corrected', { package: named })}</p>
  return (
    <p data-came-from className="wrap-anywhere">
      {t('bases.document.cameFrom')} {t('bases.document.cameFrom.workflow', { workflow: visible(workflowTitle ?? workflow), package: named })}
      {run && (
        <>
          {' · '}
          <Link to={areaPath(area, 'runs', run.id)} className="underline underline-offset-2">
            {t('bases.document.cameFrom.run', { run: visible(run.subject ?? run.caseKey), day: dateIn(language, Date.parse(run.createdAt), timeZone) })}
          </Link>
        </>
      )}
    </p>
  )
}

/** They have a line of their own. */
const OF_RECOGNITION = ['recognised', 'unsure_words']

/** `index`: the document stands there, where it has no version, and its name is only a number of the store. */
function About({ document, of, area, seesReaders, index, timeZone }: { document: OneDocument; of: string; area: string; seesReaders: boolean; index: OneBase['index']; timeZone?: string | undefined }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address: here } = useConsole()
  const { name, title, address, changedOn, madeOn, inVersion, version, notes, noticed, isInPart, recognised, fields, hasFile, readers, isReadAsThere, people, source, cameFrom, marks } = document
  const system = systemOfDocument(name)
  // a document from before there were codes has only the sentences for the agent
  const lacks = noticed === null ? notes.map(visible) : noticedTexts(texts, noticed.filter(isNotInText))
  const others = noticed === null ? [] : noticedTexts(texts, noticed.filter((one) => !isNotInText(one) && !(recognised && OF_RECOGNITION.includes(one.code))))
  const known = Object.entries(fields)
  return (
    <div className="mb-6 max-w-3xl space-y-3 text-label">
      <p className="text-secondary wrap-anywhere">
        {index ? t('bases.outside.in', { index: nameOfIndex(index) }) : t('bases.document.version', { version: inVersion, base: visible(of) })}
        {version !== inVersion && ` · ${t('bases.document.sinceVersion', { version })}`}
        {changedOn !== null && ` · ${t('documents.changed', { day: changedDayIn(language, changedOn, timeZone) })}`}
        {madeOn !== null && ` · ${t('bases.document.made', { day: changedDayIn(language, madeOn, timeZone) })}`}
        {/* that of another system says nothing to people */}
        {name !== title && system === null && !index && (
          <>
            {' · '}
            <bdi>{visible(name)}</bdi>
          </>
        )}
        {address !== null && /^https?:\/\//.test(address) && (
          <>
            {' · '}
            <a href={address} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t('bases.document.original')}
            </a>
          </>
        )}
      </p>
      {source && (
        <p className="wrap-anywhere">
          {t('bases.document.fromSource')}{' '}
          {seesReaders ? (
            <Link to={sourcePath(area, of, source.id, { search: system === null ? name : title })} className="underline underline-offset-2">
              <bdi>{visible(source.title)}</bdi>
            </Link>
          ) : (
            <bdi>{visible(source.title)}</bdi>
          )}
        </p>
      )}
      {cameFrom && <CameFrom from={cameFrom} area={area} timeZone={timeZone} />}
      {recognised && <p>{recognisedIn(texts, document)}</p>}
      {marks.length > 0 && <Notice title={t('bases.document.marked')}>{t('bases.document.marked.more')}</Notice>}
      {isInPart && (
        <Notice title={t(lacks.length > 0 ? 'bases.document.notes' : 'bases.document.inPart')}>
          <Notes notes={lacks} />
        </Notice>
      )}
      {others.length > 0 && (
        <div>
          <p className="font-medium">{t('bases.document.noticed')}</p>
          <Notes notes={others} />
        </div>
      )}
      {(known.length > 0 || (seesReaders && (readers || isReadAsThere))) && (
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
          {seesReaders && readers && (
            <>
              <dt className="text-secondary">{t('bases.document.readers')}</dt>
              <dd className="min-w-0 wrap-anywhere">{new Intl.ListFormat(language, { type: 'unit' }).format(readers.map((one) => readerName(texts, one, people)))}</dd>
            </>
          )}
          {seesReaders && isReadAsThere && (
            <>
              <dt className="text-secondary">{t('bases.document.readers')}</dt>
              <dd className="min-w-0 wrap-anywhere">{t('bases.document.readThere', { system: systemCalled(system ?? '').title })}</dd>
            </>
          )}
          {known.map(([field, values]) => (
            <div key={field} className="contents">
              <dt className="min-w-0 text-secondary wrap-anywhere">
                <bdi>{visible(field)}</bdi>
              </dt>
              <dd className="min-w-0 wrap-anywhere">
                <bdi>{values.map(visible).join(', ')}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {hasFile && (
        <p>
          <ButtonLink href={here.base + addressOf('knowledge_bases.document_file', { area, base: of }, { name, version: inVersion })} download>
            {t('bases.document.file')}
          </ButtonLink>
        </p>
      )}
    </div>
  )
}

function Text({ document: { name, title, type, inVersion, version, recognised }, texts, area, base, part, at }: { document: OneDocument; texts: Texts; area: AreaOfMe; base: string; part: number | null; at: string | null }) {
  const { t } = useTexts()
  const id = useId()
  const hasPages = isHere({ feature: 'files' }, area)
  // whoever goes on from here to put the page right comes back to the version that answers then
  const document = { name, title, version: inVersion }
  return (
    <section aria-labelledby={id} className="mb-6 max-w-3xl">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('documents.text')}
        </h2>
        {version > 1 && (
          <Link to={documentPath(area.id, base, { name, version: inVersion, from: version - 1 })} className="text-label underline underline-offset-2">
            {t('bases.document.compare', { version: version - 1 })}
          </Link>
        )}
      </div>
      <OutsideBox source={visible(title)} note={t('documents.outside')}>
        <DocumentText
          texts={texts}
          type={type}
          part={part}
          below={(number) => hasPages && isOnPaper(recognised, texts[number - 1]!.place) && <OnPaper area={area.id} base={base} document={document} part={number} words={number === part ? at : null} isOpenFirst={number === part} />}
        />
      </OutsideBox>
    </section>
  )
}

/** Beside an older version. One in which the document was not there yet has no text of it. */
function Compared({ area, base, name, from, document, texts }: { area: string; base: string; name: string; from: number; document: OneDocument; texts: Texts }) {
  const { t } = useTexts()
  const id = useId()
  const older: Shown<OneDocument> = useAnswer('knowledge_bases.document', { params: { area, base }, query: { name, version: from } })
  const isNew = older.error instanceof ApiError && (older.error.code === 'not_found' || older.error.reason === 'is_gone')
  return (
    <section aria-labelledby={id} className="mb-6 max-w-3xl">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.document.compared', { from, to: document.inVersion })}
      </h2>
      <p className="mb-2 text-label">
        <Link to={documentPath(area, base, { name, version: document.inVersion })} className="underline underline-offset-2">
          {t('bases.document.whole')}
        </Link>
      </p>
      {isNew ? (
        <Notice>{t('bases.document.wasNotThere', { version: from })}</Notice>
      ) : (
        <KnownPart known={older} isSecond>
          {older.data && (
            <OutsideBox source={visible(document.title)} note={t('documents.outside')}>
              <Differences before={older.data.texts ?? []} after={texts} />
            </OutsideBox>
          )}
        </KnownPart>
      )}
    </section>
  )
}

/** What somebody does with it who changes documents. */
function Ways({ kept, onSaved, ...of }: OfDocument & { kept: Kept<OneDocument>; onSaved(): void }) {
  const { area, me, base, document: { name, title, source }, at, refresh } = of
  const { t } = useTexts()
  const { client, connection, address } = useConsole()
  const chooser = useRef<HTMLInputElement>(null)
  const params = { area: area.id, base: base.id }
  const toBase = (): void => address.go(basePath(area.id, base.id))
  const waits = base.needsApproval && !base.may.approve
  // when the answer to a change gets lost, the list of versions says whether the next one is that of this person
  const versions = useAnswer('knowledge_bases.versions', { params, query: { limit: 5 } })
  const { saw, open, send } = useSaw(base.latest)
  const sending = {
    onOpen(): void {
      open()
      kept.keep(true)
    },
    onClose: () => kept.keep(false),
  }
  const ofChange = {
    ...sending,
    send,
    at: versions.at,
    refresh: () => Promise.all([refresh(), versions.refresh()]).then(() => {}),
    isMine: () => versions.data?.versions.some(({ number, by, named }) => number === saw + 1 && by.id === me && named[0]?.name === name) ?? false,
  }
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {/* the next reading of the site would undo it, and the Runtime does not take it */}
      {source === null && <Button onClick={() => chooser.current?.click()}>{t('bases.document.replace')}</Button>}
      <input
        ref={chooser}
        type="file"
        className="hidden"
        tabIndex={-1}
        data-chooser="replace"
        onChange={({ currentTarget }) => {
          const [file] = currentTarget.files ?? []
          if (!file) return
          desksOf({ client, connection }).of(area.id, base.id, me).add({ chosen: [{ name, file }], leftOut: 0, lost: 0 }, base.mostOfAFile)
          // the page of the base says how far it is, and why it was not taken
          toBase()
        }}
      />
      <AboutDocument {...of} {...ofChange} onSaved={onSaved} />
      {/* its system says who may read it */}
      {!of.document.isReadAsThere && <ReadersOfDocument {...of} />}
      <ReasonDialog
        label={t('bases.takeOut')}
        confirmLook="danger"
        title={t('bases.takeOut.one', { title: visible(title) })}
        confirm={t('bases.takeOut.go')}
        reasonLabel={null}
        send={() => send((seen) => client('knowledge_bases.change', { params, query: { wait: 15 }, body: { remove: [name], seen } }, { timeoutMs: 60_000 }))}
        failed={(failure) => <Refused failure={failure} />}
        onOpen={sending.onOpen}
        onClose={sending.onClose}
        refresh={() => void ofChange.refresh()}
        at={ofChange.at}
        hasArrived={ofChange.isMine}
        said={() => t('bases.takeOut.said', { count: 1 })}
        onDone={toBase}
      >
        <p className="text-label">{t(waits ? 'bases.takeOut.waits' : 'bases.takeOut.more')}</p>
        {source !== null && <p className="text-label">{t('bases.takeOut.fromSource')}</p>}
      </ReasonDialog>
      {base.may.set && (
        <ReasonDialog
          label={t('bases.erase')}
          confirmLook="danger"
          title={t('bases.erase.title', { title: visible(title) })}
          confirm={t('bases.erase.go')}
          reasonLabel={null}
          send={() => client('knowledge_bases.erase', { params, query: { name } })}
          failed={(failure) => <Refused failure={failure} />}
          onOpen={sending.onOpen}
          onClose={sending.onClose}
          refresh={() => void refresh()}
          at={at}
          hasArrived={() => kept.isGone}
          said={() => t('bases.erase.said')}
          onDone={toBase}
        >
          <p className="text-label">{t('bases.erase.more')}</p>
        </ReasonDialog>
      )}
    </div>
  )
}
