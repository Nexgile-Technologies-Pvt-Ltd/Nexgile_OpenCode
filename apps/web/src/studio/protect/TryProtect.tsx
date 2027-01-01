/** "Try it" of a step that encrypts or signs (STP-1): there and back with a made-up key, and what a partner needs to try it with their own program. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Download, FileUp, KeyRound, Play } from 'lucide-react'
import type { ProtectHere } from '@nexgile/agent-spec/forms'
import { STUDIO_PROTECT_LIMITS, type StudioProtectTried, type StudioProtectTry } from '@nexgile/platform-client'
import { formatBytes } from '../../format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { FOCUS, Problem, SaidHere } from '../changes/parts'
import { PANEL_BUTTON, PANEL_LABEL } from '../edit/panel'
import type { Editing } from '../edit/use-editing'
import { CONTROL } from '../form/inputs'
import { OFF } from '../not-now'
import { type Copied, CopiedLine, CopyButton } from '../programs/parts'
import { saveAs } from '../save-as'
import { beginningOf, boundSample, type Fields, isInside, nameOfLocked, NEW_DRAFT, SAMPLE_FILE, textOf, type TryDraft, tryOf } from './protect'

export interface TryProtectProps {
  editing: Pick<Editing, 'client' | 'project'>
  step: Fields
  here: ProtectHere
}

const AREA = `${CONTROL} resize-y py-1.5 font-mono`
const SUMMARY = `w-fit cursor-pointer rounded-sm text-label-sm font-medium text-accent ${FOCUS}`
const WHOLE = 'min-w-0 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere'

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
async function contentOf(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let text = ''
  for (let at = 0; at < bytes.length; at += 8_192) text += String.fromCharCode(...bytes.subarray(at, at + 8_192))
  return btoa(text)
}

export function TryProtect({ editing: { client, project }, step, here }: TryProtectProps) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const [draft, setDraft] = useState<TryDraft>(NEW_DRAFT)
  const [came, setCame] = useState<{ sent: StudioProtectTry; is: string; answer: StudioProtectTried } | null>(null)
  /** The made-up keys come out of what the step says, whatever was tried with it. */
  const [known, setKnown] = useState<{ of: string; keys: StudioProtectTried['keys'] } | null>(null)
  const [state, setState] = useState<{ error: unknown } | 'waiting' | null>(null)
  const [tooLarge, setTooLarge] = useState<string | null>(null)
  /** Why the keys for a partner did not come, and how often somebody has asked for them again. */
  const [noKeys, setNoKeys] = useState<unknown>(null)
  const [asks, setAsks] = useState(0)
  const last = useRef(0)

  const { do: does, isFile } = here
  const body = tryOf(step, here, draft)
  const is = JSON.stringify(body)
  const canCome = does === 'decrypt' || does === 'check'
  const isTheirs = canCome && draft.isTheirs
  const inside = isInside(step, here)
  /** A file or a text that nobody has given yet. */
  const lacks = isTheirs && body?.theirs === ''
  const first = tryOf(step, here, NEW_DRAFT)
  const [sample, stepNow] = [JSON.stringify(first), JSON.stringify(first?.step ?? null)]
  const hasKeys = known?.of === stepNow
  useEffect(() => {
    // The program of a partner needs the key before there is anything to try
    if (!isTheirs || hasKeys) return
    let isGone = false
    const ask = async () => {
      try {
        const { keys } = await client.call('studio.protect.try', { params: { orgId, projectId: project.id }, body: JSON.parse(sample) as StudioProtectTry })
        if (!isGone && keys.length > 0) setKnown({ of: stepNow, keys })
      } catch (error) {
        // "Try it" does nothing before there is something of the partner, and that needs the key
        if (!isGone) setNoKeys(error)
      }
    }
    void ask()
    return () => { isGone = true }
  }, [isTheirs, hasKeys, sample, stepNow, client, orgId, project.id, asks])
  const change = (more: Partial<TryDraft>) => {
    setTooLarge(null)
    setDraft((now) => ({ ...now, ...more }))
  }
  const go = async () => {
    if (body === null || lacks || state === 'waiting') return
    const mine = ++last.current
    setState('waiting')
    try {
      const answer = await client.call('studio.protect.try', { params: { orgId, projectId: project.id }, body })
      if (mine !== last.current) return
      setCame({ sent: body, is, answer })
      if (answer.keys.length > 0) setKnown({ of: JSON.stringify(body.step), keys: answer.keys })
      setState(null)
    } catch (error) {
      if (mine === last.current) setState({ error })
    }
  }
  const take = async (name: 'file' | 'theirFile', files: FileList | null) => {
    const [file] = files ?? []
    if (!file) return
    if (file.size > STUDIO_PROTECT_LIMITS.bytes) return setTooLarge(file.name)
    change({ [name]: { name: file.name, content: await contentOf(file) } })
  }
  const fileField = (name: 'file' | 'theirFile', label: string, shown: string | null) => (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className={PANEL_LABEL}>{label}</span>
      {shown !== null && <span dir="auto" className="min-w-0 text-label-sm wrap-anywhere" data-try-file={name}>{shown}</span>}
      <label className={`${PANEL_BUTTON} cursor-pointer focus-within:ring-2 focus-within:ring-accent`}>
        <FileUp aria-hidden="true" className="size-4 shrink-0" />{t('studio.protect.try.chooseFile')}
        <input type="file" className="sr-only" aria-label={`${t('studio.protect.try.chooseFile')}: ${label}`} onChange={({ target }) => { void take(name, target.files); target.value = '' }} data-try-choose={name} />
      </label>
    </div>
  )
  // about 34 letters stand on a line of the side page
  const area = (name: 'text' | 'theirs', label: string, value: string, rows = Math.min(6, Math.max(2, Math.ceil(value.length / 34)))) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className={PANEL_LABEL}>{label}</label>
      <textarea id={`${id}-${name}`} rows={rows} value={value} spellCheck={false} dir="auto" onChange={({ target }) => change({ [name]: target.value })} className={AREA} data-try-field={name} />
    </div>
  )
  const isOwnFile = draft.file !== null
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-sunken p-3" data-try-protect={body === null ? 'not-ready' : 'ready'}>
      <p className="text-label-sm"><strong className="font-semibold">{t('studio.protect.try.title')}</strong> {t('studio.protect.try.about')}</p>
      {body === null ? <p className="text-label-sm text-secondary">{t('studio.protect.try.notReady')}</p> : (
        <form noValidate className="flex min-w-0 flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void go() }}>
          {canCome && (
            <fieldset className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
              <legend className="sr-only">{t('studio.protect.try.from')}</legend>
              {([[false, 'studio.protect.try.fromHere'], [true, 'studio.protect.try.fromThere']] as const).map(([value, key]) => (
                <label key={key} className="inline-flex min-h-7 items-center gap-1.5 text-label-sm">
                  <input type="radio" name={`${id}-from`} checked={isTheirs === value} onChange={() => change({ isTheirs: value })} className="accent-[color:var(--accent)]" data-try-from={value ? 'there' : 'here'} />{t(key)}
                </label>
              ))}
            </fieldset>
          )}
          {!(isTheirs && (does === 'decrypt' || inside)) && (isFile
            ? fileField('file', t(does === 'decrypt' ? 'studio.protect.try.inFile' : 'studio.protect.try.file'), isOwnFile ? draft.file!.name : t('studio.protect.try.madeUpFile', { name: SAMPLE_FILE.name }))
            : area('text', t(does === 'decrypt' ? 'studio.protect.try.inText' : does === 'encrypt' || step.fields === undefined ? 'studio.protect.try.text' : 'studio.protect.try.object'), textOf(step, draft, here)))}
          {isTheirs && (isFile && (does === 'decrypt' || inside)
            ? fileField('theirFile', t('studio.protect.try.theirFile'), draft.theirFile?.name ?? null)
            : area('theirs', t(does === 'check' && !inside ? 'studio.protect.try.theirSignature' : 'studio.protect.try.theirText'), draft.theirs ?? '', 3))}
          {boundSample(step.bound_to) !== null && (does === 'encrypt' || does === 'decrypt') && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-bound`} className={PANEL_LABEL}>{t('studio.form.label.protect_bound_to')}</label>
              <input id={`${id}-bound`} type="text" value={draft.boundTo ?? boundSample(step.bound_to)!} dir="auto" autoComplete="off" onChange={({ target: { value } }) => change({ boundTo: value })} className={`${CONTROL} h-9`} data-try-field="boundTo" />
            </div>
          )}
          <button type="submit" aria-disabled={lacks || state === 'waiting' || undefined} className={`${PANEL_BUTTON} ${OFF} self-start`} data-try-go="">
            <Play aria-hidden="true" className="size-4 shrink-0" />{t(state === 'waiting' ? 'studio.protect.try.waiting' : 'studio.protect.try.go')}
          </button>
        </form>
      )}
      <SaidHere isResult>
        {tooLarge !== null && <p className="text-label-sm text-destructive wrap-anywhere">{t('studio.protect.try.tooLarge', { name: tooLarge, size: formatBytes(STUDIO_PROTECT_LIMITS.bytes) })}</p>}
        {came?.is === is && state === null && <Came answer={came.answer} sent={came.sent} />}
      </SaidHere>
      {typeof state === 'object' && state !== null && <Problem error={state.error} onRetry={() => void go()} />}
      {noKeys !== null && isTheirs && !hasKeys && state === null && <Problem error={noKeys} onRetry={() => setAsks(asks + 1)} />}
      {came?.is === is && state === null && <More answer={came.answer} sent={came.sent} />}
      {hasKeys && (isTheirs || (came?.is === is && state === null)) && <KeysForPartner keys={known.keys} />}
    </div>
  )
}

const Arrow = () => <span aria-hidden="true" className="inline-block text-secondary rtl:rotate-180">→</span>
const Good = ({ children }: { children: ReactNode }) => <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-label-sm font-medium text-[color:var(--success-text)]"><Check aria-hidden="true" className="size-3.5 shrink-0" />{children}</span>

/** "hQEMA5x… → contract.pdf opened" */
function Came({ answer: { problem, made, clear, signature }, sent }: { answer: StudioProtectTried; sent: StudioProtectTry }) {
  const { t } = useTranslation()
  if (problem !== null) return <p className="text-label-sm text-destructive wrap-anywhere" data-try-came="problem" data-problem={problem.code}>{problem.message}</p>
  const { step: { do: does }, file } = sent
  const first = made === null ? '' : beginningOf(made)
  const inside = clear === null ? null : file ?? beginningOf(clear, 40)
  const locked = <code className="font-mono wrap-anywhere">{first}</code>
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-label-sm" data-try-came={signature && !signature.valid ? 'not-right' : 'good'}>
      {does === 'encrypt' || does === 'sign' ? <><span dir="auto" className="wrap-anywhere">{file ?? beginningOf(sent.clear, 40)}</span><Arrow />{locked}<Arrow /></> : <>{locked}<Arrow /></>}
      {does === 'decrypt' && inside !== null && <span dir="auto" className="wrap-anywhere">{inside}</span>}
      {signature === null ? <Good>{t(does === 'encrypt' ? 'studio.protect.try.openedAgain' : 'studio.protect.try.opened')}</Good>
        : signature.valid ? <Good>{t('studio.protect.try.right')}</Good>
        : <span className="text-destructive">{t('studio.protect.try.notRight')} {t(`studio.protect.why.${signature.problem ?? 'changed'}`)}</span>}
    </p>
  )
}

/** A long text that scrolls in its own frame, also with the keyboard alone. */
const Whole = ({ name, className, children }: { name: string; className: string; children: string }) => (
  <p dir="ltr" tabIndex={0} role="region" aria-label={name} className={`${WHOLE} ${FOCUS} ${className}`}>{children}</p>
)

/** The whole text for the other side. */
function More({ answer: { problem, made, signed, signature }, sent: { step: { way }, file, theirs, isInside: inside } }: { answer: StudioProtectTried; sent: StudioProtectTry }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<Copied>(null)
  const isBytes = file !== null && signature === null
  const name = file === null ? '' : nameOfLocked(file, way)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {signed !== null && (
        <details className="min-w-0" data-try-signed="">
          <summary className={SUMMARY}>{t('studio.protect.try.signedText')}</summary>
          <Whole name={t('studio.protect.try.signedText')} className="mt-2 max-h-48">{signed}</Whole>
        </details>
      )}
      {problem === null && made !== null && theirs === null && (isBytes
        ? <button type="button" onClick={() => saveAs(new Blob([bytesOf(made)]), name)} className={`${PANEL_BUTTON} self-start`} data-try-download=""><Download aria-hidden="true" className="size-4 shrink-0" />{t('studio.protect.try.download', { name })}</button>
        : (
          <details className="min-w-0" data-try-made="">
            <summary className={SUMMARY}>{t(signature !== null && !inside ? 'studio.protect.try.wholeSignature' : 'studio.protect.try.wholeText')}</summary>
            <div className="mt-2 flex min-w-0 flex-col items-start gap-2">
              <Whole name={t(signature !== null && !inside ? 'studio.protect.try.wholeSignature' : 'studio.protect.try.wholeText')} className="max-h-48 w-full">{made}</Whole>
              <CopyButton text={made} name="made" label={t('studio.protect.try.copyText')} copied={copied} onCopied={setCopied} />
            </div>
          </details>
        ))}
      <CopiedLine copied={copied} />
    </div>
  )
}

/** The keys with which the program of a partner can try it. */
function KeysForPartner({ keys }: { keys: StudioProtectTried['keys'] }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<Copied>(null)
  return (
    <div className="min-w-0">
      <details className="min-w-0" data-try-keys="">
        <summary className={SUMMARY}>{t('studio.protect.try.keys')}</summary>
        <div className="mt-2 flex min-w-0 flex-col gap-3">
          <p className="text-label-sm text-secondary">{t('studio.protect.try.keysAbout')}</p>
          {keys.map(({ name: key, half, text }) => (
            <div key={key} className="flex min-w-0 flex-col items-start gap-1.5" data-try-key={key}>
              <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-label-sm"><KeyRound aria-hidden="true" className="size-3.5 shrink-0" /><span className="font-medium wrap-anywhere">{key}</span> <span className="text-secondary">{t(`studio.protect.half.${half}`)}</span></p>
              <Whole name={key} className="max-h-28 w-full">{text}</Whole>
              <CopyButton text={text} name={key} label={t('studio.protect.try.copyKey', { name: key })} copied={copied} onCopied={setCopied} />
            </div>
          ))}
        </div>
      </details>
      <CopiedLine copied={copied} />
    </div>
  )
}
