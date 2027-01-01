/** How the emails of an area look, and the page behind their button: which design of the organisation it uses, and which pages stand in front of ours. */
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { addressOf, ApiError } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { type Design, type Designs, type DesignsPart, doneWith, frontsWanted } from '../designs.ts'
import { Fronts } from './Fronts.tsx'
import { NotHereYet } from './NotHereYet.tsx'
import { Refused } from './Refused.tsx'

export function MailDesigns({ area, mayChange }: { area: string; mayChange: boolean }) {
  const { t } = useTexts()
  const known = useAnswer('mail_designs.get', { params: { area } })
  const { data } = known
  return (
    <section aria-labelledby="outside-designs" className="min-w-0 rounded-lg border bg-paper">
      <div className="px-4 pt-4 pb-3">
        <h2 id="outside-designs" className="text-label-lg font-semibold">
          {t('outside.design.head')}
        </h2>
        <p className="mt-1 max-w-3xl text-label text-secondary">{t('outside.design.what')}</p>
      </div>
      {!data ? (
        <div className="px-4 pb-4">{known.error ? <Failed error={known.error} /> : <Waiting />}</div>
      ) : (
        <>
          <Listed area={area} data={data} known={known} mayChange={mayChange} />
          {(data.designs.length > 0 || data.fronts.length > 0) && <Fronts area={area} data={data} known={known} mayChange={mayChange} wanted={frontsWanted(data)} />}
          {data.mayBring && <Bring area={area} known={known} />}
        </>
      )}
    </section>
  )
}

function Listed({ area, data, known, mayChange }: DesignsPart) {
  const { t, language } = useTexts()
  const { designs, choice } = data
  const used = choice?.design ?? null
  const isWaiting = (data.studio?.waiting.length ?? 0) > 0
  const isGone = used !== null && !designs.some(({ name }) => name === used)
  /** The title of a design that a person wanted to use, and that had gone meanwhile, with its row. */
  const [late, setLate] = useState<string | null>(null)
  return (
    <>
      <div role="alert" className="empty:hidden px-4 pb-3">
        {late !== null && <Notice kind="bad">{t('outside.design.goneNow', { title: late })}</Notice>}
      </div>
      {isGone && (
        <div className="px-4 pb-3">
          <Notice title={t('outside.design.gone', { design: visible(used) })}>{t('outside.design.gone.more')}</Notice>
        </div>
      )}
      {isWaiting && <NotHereYet area={area} mayChange={mayChange} studio={data.studio!} />}
      {designs.length === 0 ? (
        <p className="max-w-3xl px-4 pb-4">{t(isWaiting ? 'outside.design.none.waits' : data.studio ? 'outside.design.none.studio' : data.mayBring ? 'outside.design.none' : 'outside.design.none.others')}</p>
      ) : (
        <ul className="divide-y divide-subtle border-t border-subtle">
          <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                {t('outside.design.plain')} {used === null && <Pill tone="good">{t('outside.design.used')}</Pill>}
              </h3>
              <p className="text-label text-secondary">{t('outside.design.plain.more')}</p>
            </div>
            {mayChange && used !== null && <Choose area={area} data={data} known={known} design={null} onLate={setLate} />}
          </li>
          {designs.map((one) => (
            <One key={one.name} area={area} data={data} known={known} mayChange={mayChange} design={one} isUsed={one.name === used} onLate={setLate} />
          ))}
        </ul>
      )}
      {choice && (
        <p className="border-t border-subtle px-4 py-3 text-label break-words text-secondary">{t('outside.design.by', { who: visible(choice.setBy), at: momentIn(language, Date.parse(choice.setAt)), why: visible(choice.reason) })}</p>
      )}
    </>
  )
}

type OnLate = (title: string | null) => void

function One({ design: one, isUsed, onLate, ...part }: DesignsPart & { design: Design; isUsed: boolean; onLate: OnLate }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { area, data, known, mayChange } = part
  const [isShown, setShown] = useState(false)
  const id = useId()
  const title = visible(one.title)
  const at = momentIn(language, Date.parse(one.takenAt))
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {one.look && <Colours look={one.look} />}
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 font-semibold">
              <bdi className="min-w-0 break-words">{title}</bdi> {isUsed && <Pill tone={one.look ? 'good' : 'bad'}>{t('outside.design.used')}</Pill>}
            </h3>
            <p className="text-label break-words text-secondary">
              {t('outside.design.version', { number: one.number })} · {one.through.kind === 'studio' ? t('outside.design.from.studio', { at }) : one.through.name === null ? t('outside.design.from.file', { at }) : t('outside.design.from.person', { name: visible(one.through.name), at })}
            </p>
            <p className="text-label break-words text-secondary">{t('outside.design.name', { name: one.name })}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {one.look && (
            <Button aria-expanded={isShown} aria-controls={isShown ? `${id}-look` : undefined} aria-label={t(isShown ? 'outside.design.close.named' : 'outside.design.look.named', { title })} onClick={() => setShown(!isShown)}>
              {t(isShown ? 'outside.design.close' : 'outside.design.look')}
            </Button>
          )}
          {mayChange && !isUsed && one.look && <Choose area={area} data={data} known={known} design={one} onLate={onLate} />}
          {data.mayBring && one.through.kind === 'person' && (
            <ReasonDialog
              label={t('outside.design.remove')}
              named={t('outside.design.remove.named', { title })}
              confirmLook="danger"
              title={t('outside.design.remove.title', { title })}
              confirm={t('outside.design.remove.now')}
              reasonLabel={t('box.reason')}
              send={(reason) => doneWith(client('mail_designs.remove', { params: { area, design: one.name }, body: { reason } }))}
              failed={(failure) => <Refused failure={failure} />}
              refresh={() => void known.refresh()}
              at={known.at}
              hasArrived={() => !known.data?.designs.some(({ name }) => name === one.name)}
              said={() => t('outside.design.remove.done', { title })}
              onDone={() => void known.refresh()}
              goesAway
            >
              <p className="text-label">{t('outside.design.remove.more')}</p>
            </ReasonDialog>
          )}
        </div>
      </div>
      {one.notUsed && <p className="mt-2 text-label font-medium break-words text-destructive">{t(`outside.design.not.${one.notUsed}`)}</p>}
      {isShown && (
        <div id={`${id}-look`} className="mt-3">
          <p className="mb-2 text-label text-secondary">{t('outside.design.look.more')}</p>
          <Frame area={area} design={one.name} title={t('outside.design.look.frame', { title })} />
        </div>
      )}
    </li>
  )
}

/** The two colours, for whoever sees them. The words beside them say the rest. */
const Colours = ({ look: { colours } }: { look: NonNullable<Design['look']> }) => (
  <span aria-hidden className="mt-0.5 flex shrink-0 overflow-hidden rounded-md border border-subtle">
    {[colours.header, colours.button].map((colour, index) => (
      <span key={index} className="block size-6 forced-color-adjust-none" style={{ background: colour }} />
    ))}
  </span>
)

/** The email as a browser draws it: no script, no form, no window, and an origin of its own. What it may load, the Runtime says with the page. */
function Frame({ area, design, title }: { area: string; design: string; title: string }) {
  const { language } = useTexts()
  const { address } = useConsole()
  return <iframe sandbox="" src={`${address.base}${addressOf('mail_designs.shown', { area, design })}?language=${language}`} title={title} referrerPolicy="no-referrer" className="h-160 max-h-[80dvh] w-full max-w-2xl rounded-md border border-subtle bg-white" />
}

/** Uses this design from now on, or none. */
function Choose({ area, data, known, design, onLate }: Omit<DesignsPart, 'mayChange'> & { design: Design | null; onLate: OnLate }) {
  const { t } = useTexts()
  const { client } = useConsole()
  /** What stood there when the person began: a change by somebody else since then is not overwritten. */
  const [seen, setSeen] = useState<string | null>(null)
  const isLate = useRef(false)
  const title = design ? visible(design.title) : ''
  const name = design?.name ?? null
  const words = design ? 'use' : 'stop'
  return (
    <ReasonDialog
      label={t(`outside.design.${words}`)}
      {...(design && { named: t('outside.design.use.named', { title }) })}
      confirmLook="main"
      title={t(`outside.design.${words}.title`, { title })}
      confirm={t(`outside.design.${words}.now`)}
      reasonLabel={t('box.reason')}
      onOpen={() => {
        setSeen(data.choice?.setAt ?? null)
        isLate.current = false
        onLate(null)
      }}
      send={async (reason) => {
        isLate.current = (await doneWith(client('mail_designs.choose', { params: { area }, body: { design: name, seen, reason } }))) === 'gone'
        if (isLate.current) onLate(title)
      }}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => known.data !== undefined && (known.data.choice?.design ?? null) === name}
      said={() => (isLate.current ? null : t(`outside.design.${words}.done`, { title }))}
      onDone={() => void known.refresh()}
      goesAway={() => document.getElementById('outside-designs')}
    >
      <p className="text-label">{t(`outside.design.${words}.more`)}</p>
    </ReasonDialog>
  )
}

/** `before`: which versions were here when the file was sent. */
type Sent = 'idle' | 'missing' | 'empty' | 'sends' | { taken: string } | ApiError | { lost: Lost; before: string }
const versionsOf = (data: Designs | undefined): string => JSON.stringify((data?.designs ?? []).map(({ name, number }) => [name, number]))

/** For a Runtime that is not connected with Studio, or not yet: the signed file of a version. */
function Bring({ area, known }: Pick<DesignsPart, 'area' | 'known'>) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<Sent>('idle')
  const id = useId()
  const file = useRef<HTMLInputElement>(null)
  const lost = typeof state === 'object' && 'lost' in state ? state : null
  const isKnown = lost !== null && isHeard(known.at, lost.lost.since)
  // the answer got lost, and what is here now says that it was done
  const taken = typeof state === 'object' && 'taken' in state ? state.taken : isKnown && versionsOf(known.data) !== lost.before ? t('outside.design.bring.done') : null
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const chosen = file.current?.files?.[0]
    if (!chosen || chosen.size === 0) {
      setState(chosen ? 'empty' : 'missing')
      file.current?.focus()
      return
    }
    setState('sends')
    const before = versionsOf(known.data)
    try {
      const after = await client('mail_designs.take', { params: { area }, body: new Blob([chosen], { type: 'application/json' }) })
      setState({ taken: t(versionsOf(after) === before ? 'outside.design.bring.same' : 'outside.design.bring.done') })
    } catch (error) {
      setState(error instanceof ApiError ? error : { lost: new Lost(), before })
    }
    void known.refresh()
  }
  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-2 border-t border-subtle px-4 py-4">
      <h3 id={`${id}-title`} className="font-medium">
        {t('outside.design.bring')}
      </h3>
      <p className="max-w-3xl text-label text-secondary">{t('outside.design.bring.more')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 text-label">
          <span className="mb-1 block text-secondary">{t('outside.design.bring.file')}</span>
          <input ref={file} type="file" accept=".json,application/json" aria-invalid={state === 'missing' || state === 'empty'} aria-describedby={`${id}-said`} className="max-w-full text-label file:me-3 file:rounded-md file:border file:border-control file:bg-paper file:px-3 file:py-1.5 file:font-medium" />
        </label>
        <Button type="submit" disabled={state === 'sends'}>
          {t('outside.design.bring.now')}
        </Button>
      </div>
      <Said when={`${state === 'sends'}/${taken}`} className="empty:hidden">
        {taken !== null && <Notice kind="good">{taken}</Notice>}
      </Said>
      <div id={`${id}-said`} role="alert" className="empty:hidden">
        {(state === 'missing' || state === 'empty') && <p className="text-label font-medium text-destructive">{t(state === 'empty' ? 'outside.design.bring.empty' : 'outside.design.bring.missing')}</p>}
        {state instanceof ApiError && <NotTaken error={state} />}
        {lost !== null && taken === null && <Notice kind="bad">{t(isKnown ? 'shell.notDone' : 'box.unsure')}</Notice>}
      </div>
    </form>
  )
}

const SAID = ['not_design', 'unknown_key', 'key_revoked', 'key_expired', 'bad_signature', 'format_too_new', 'not_clean', 'other_organization', 'older_number'] as const
function NotTaken({ error }: { error: ApiError }): ReactNode {
  const { t } = useTexts()
  const reason = SAID.find((one) => one === error.reason)
  return reason === undefined ? <ErrorNotice error={error} /> : <Notice kind="bad" title={t('outside.design.bring.refused')}>{t(`outside.design.not.${reason}`)}</Notice>
}
