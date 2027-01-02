/** "Did one of our agents write this file?": for somebody who has one in their hand, such as a letter that a customer sends back. */
import { useId, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { type Found, LARGEST, whereIs } from '../in-hand.ts'
import { addressText, type ListedFile, type Looked, LOOKS_FOR_NOTHING } from '../look.ts'

interface InHandProps {
  area: AreaOfMe
  looked: Looked
  /** What the list shows now. Undefined: it is on its way. */
  files: readonly ListedFile[] | undefined
  go(looked: Looked): void
}

export function FileInHand({ area, looked, files, go }: InHandProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const areas = useAnswer('me.get').data?.areas ?? []
  const id = useId()
  const chooser = useRef<HTMLInputElement>(null)
  const isAsked = looked.sha256 !== '' || looked.mark !== ''
  const now = addressText(looked)
  /** `of`: what the page looked for when the answer came. Whoever looks for something else has read it. */
  const [said, setSaid] = useState<{ name: string; of: string; is: 'reads' | 'large' | 'unreadable' | Found | ReturnType<typeof failureOf> } | null>(null)
  const last = useRef<File | null>(null)
  const take = async (file: File): Promise<void> => {
    last.current = file
    const say = (is: NonNullable<typeof said>['is'], of = now): void => {
      if (last.current === file) setSaid({ name: file.name, of, is })
    }
    if (file.size > LARGEST) return say('large')
    say('reads')
    const bytes = await file.arrayBuffer().catch(() => null)
    if (bytes === null) return say('unreadable')
    try {
      const others = areas.filter((one) => one.id !== area.id && maySee({ needs: 'files.list' }, one.roles) && isHere({ feature: 'files' }, one)).map((one) => one.id)
      const found = await whereIs(new Uint8Array(bytes), area.id, others, async (one, same) => (await client('files.list', { params: { area: one }, query: { ...same, limit: 1 } })).files.length > 0)
      if (last.current !== file) return
      if (found.kind !== 'here') return say(found)
      const next = { ...LOOKS_FOR_NOTHING, ...found.same }
      say(found, addressText(next))
      go(next)
    } catch (error) {
      say(failureOf(error))
    }
  }
  const { name = null, is = null } = said?.of === now ? said : {}
  return (
    <section aria-labelledby={`${id}-asks`} className="mb-4 text-label" data-in-hand>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p id={`${id}-asks`} className="font-medium">{t('areaFiles.mine')}</p>
        <Button onClick={() => chooser.current?.click()} aria-describedby={`${id}-asks ${id}-stays`}>{t(name === null && !isAsked ? 'areaFiles.mine.choose' : 'areaFiles.mine.other')}</Button>
        <input
          ref={chooser}
          type="file"
          tabIndex={-1}
          aria-hidden
          className="hidden"
          onChange={(event) => {
            const [file] = event.target.files ?? []
            if (file) void take(file)
            // the same file once more is a new question
            event.target.value = ''
          }}
        />
        <p id={`${id}-stays`} className="text-secondary">{t('areaFiles.mine.stays')}</p>
      </div>
      <Said isResult isAnswer when={`${now} ${name} ${typeof is === 'string' ? is : is && 'kind' in is ? is.kind : String(is && 'failed')} ${files === undefined}`} className="mt-2 empty:hidden">
        {is === 'reads' ? <p className="text-secondary">{t('areaFiles.mine.reads', { name: visible(name!) })}</p>
          : is === 'large' || is === 'unreadable' ? <Notice kind="bad">{t(`areaFiles.mine.${is}`, { name: visible(name!) })}</Notice>
          : is instanceof Lost ? <Notice kind="bad">{t('areaFiles.mine.lost')}</Notice>
          : is instanceof ApiError ? <ErrorWords error={is} />
          : isAsked ? files && <Here files={files} looked={looked} name={name} path={areaPath(area.id, 'files')} />
          : is && is.kind !== 'here' && <NotHere name={name!} found={is} areas={areas} />}
      </Said>
    </section>
  )
}

/** The list below shows it. */
function Here({ files, looked, name, path }: { files: readonly ListedFile[]; looked: Looked; name: string | null; path: string }) {
  const { t } = useTexts()
  const by = files.find(({ who: { kind } }) => kind === 'agent') ?? files.find(({ who: { kind } }) => kind === 'workflow')
  const written = by && (by.isDrawn ? 'picture' : by.who.kind === 'agent' ? 'agent' : by.aiWords === null ? 'workflow' : 'words')
  // its number stands in the file, and everything else in it can be new
  const isChanged = looked.sha256 === ''
  const words = files.length === 0 ? 'gone' : isChanged ? 'began' : !by ? 'came' : written!
  return (
    <Notice title={t(`areaFiles.mine.${words}`)}>
      {name !== null && <p className="wrap-anywhere"><bdi>{visible(name)}</bdi></p>}
      {files.length > 0 && <p>{t(isChanged ? 'areaFiles.mine.changed' : 'areaFiles.mine.exact')}</p>}
      <p>
        <Link to={path} className="underline underline-offset-2">{t('areaFiles.showAll')}</Link>
      </p>
    </Notice>
  )
}

function NotHere({ name, found, areas }: { name: string; found: Exclude<Found, { kind: 'here' }>; areas: readonly AreaOfMe[] }) {
  const { t } = useTexts()
  const there = found.kind === 'there' ? areas.find(({ id }) => id === found.area) : undefined
  return (
    <Notice title={t(`areaFiles.mine.${found.kind}`)}>
      <p className="wrap-anywhere"><bdi>{visible(name)}</bdi></p>
      {found.kind === 'there' ? (
        <p>
          <Link to={areaPath(found.area, 'files') + addressText({ ...LOOKS_FOR_NOTHING, ...found.same })} className="underline underline-offset-2">
            {t('areaFiles.mine.there.open', { area: visible(there?.name ?? found.area) })}
          </Link>
        </p>
      ) : (
        <>
          <p>{t(`areaFiles.mine.${found.kind}.more`)}</p>
          {found.unasked > 0 && <p>{t('areaFiles.mine.unasked', { count: found.unasked })}</p>}
        </>
      )}
    </Notice>
  )
}
