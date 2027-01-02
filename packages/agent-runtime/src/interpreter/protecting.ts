/**
 * The step `protect` (STP-1, docs/agents/protect.md): it encrypts, decrypts, signs or checks a signature, with a key that the area keeps. No key and no
 * opened value is in the record, in the log or in a span: the record says what was done, in which way, with which key, and how many values or which file.
 * What was opened goes on as a sign, such as `[opened 1 kfzqt]`, and only the steps of the workflow know what it stands for.
 */
import { isLocking, type KeyPurpose, purposeOf } from '@nexgile/agent-spec/protect'
import { howHidden, isFileType } from '@nexgile/agent-spec/places'
import { fitAnswer, type ProtectStep } from '@nexgile/agent-spec/schema'
import { type Checked, checkText, type KeyRing, kidOf, type Locking, once, ProtectProblem, readSignedLetter, readSignedText, type Signing, signText, utf8 } from '@nexgile/protect'
import { notPutBack } from '../content-checks/signs.ts'
import { type Json, type JsonObject, KINDS_FOR_WORK } from '../contracts/index.ts'
import { checkedFile } from '../gateway/in-files.ts'
import { changeFields, checkItems, lockedText, madeUpRing, namesOf, type NotProtected, openedText, onlyFields, type ProtectedFiles, signaturesOf, textOfFields, textOfValue, withSignatures } from '../protect/index.ts'
import type { FileRow } from '../store/index.ts'
import { signOpened } from './hidden.ts'
import { placeOf, StepProblem } from './problems.ts'
import { type Done, OVERDUE, type Read, together, type Work } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

/** A file of 50 MB from a slow store, or a list of 10,000 items that are signed one by one. */
const ATTEMPT_MS = 600_000

/** What the step takes from the run, with the signs of what is hidden. */
interface Given {
  value: Json
  signature: Json
  boundTo: string | null
  fileName: string | null
}
/** What the step gives, and what the record says beside it. `count`: of values, `file`: which one it was about. */
interface Did {
  output: JsonObject
  keys: string[]
  /** Whose signature is inside what was encrypted or opened. */
  signers?: readonly string[]
  count: number | null
  file: string | null
  checked?: Pick<Checked, 'valid' | 'problem'>
}

export async function protect(run: WorkflowRun, work: Work<ProtectStep>): Promise<Done> {
  const { step, name } = work
  const read = givenTo(run, work)
  const type = run.checked.partOf('expression', step, 'value')!.checked.type
  const done = await run.first(work, 'problem' in read ? read : { value: said(step, read.value, isFileType(type)), rests: read.rests }, async signal => {
    const { value: given, rests } = read as Extract<typeof read, { value: Given }>
    if (given.value === null) throw new StepProblem('nothing_there', `There is nothing that could be ${WORDS[step.do]}: the value is missing in this case.`)
    const how = isFileType(type) ? withFile : withValue
    const did = await how(new Doing(run, work, given, signal)).catch(asProblem)
    const { keys, signers = [], count, file, checked } = did
    await run.services.record.append({
      scope: run.scope, eventKey: `protect.used:${name.key}:${name.retries}`, actor: run.actor,
      event: { type: 'protect.used', v: 1, step: name.key, does: step.do, way: step.way, keys: few(keys), ...(signers.length > 0 && { signers: few(signers) }), count, file, valid: checked?.valid ?? null, why: checked?.problem ?? null },
    })
    return run.writeDone(work, did.output, rests)
  }, { timeoutMs: ATTEMPT_MS })
  return done === null ? OVERDUE : { kind: 'done', ...done.value }
}
const WORDS: Readonly<Record<ProtectStep['do'], string>> = { encrypt: 'encrypted', decrypt: 'decrypted', sign: 'signed', check: 'checked' }
/** A list can have come from many who each had their own key, and the record names a few. */
const MOST_KEYS = 20
const few = (keys: readonly string[]): string[] => [...new Set(keys)].slice(0, MOST_KEYS)

/** Why it did not work is written by us, for people, and holds nothing of the value or of the key. */
const asProblem = (error: unknown): never => {
  throw error instanceof ProtectProblem ? new StepProblem(error.code, error.message) : error
}

function givenTo(run: WorkflowRun, { step, frame }: Work<ProtectStep>): Read<Given> {
  const none: Read<null> = { value: null, rests: [] }
  const value = run.expression(step, frame, 'value')
  const signature: Read<Json> = step.signature === undefined ? none : run.expression(step, frame, 'signature')
  const boundTo: Read<string | null> = step.bound_to === undefined ? none : run.words(step, frame, 'bound_to')
  const fileName: Read<string | null> = step.file_name === undefined ? none : run.words(step, frame, 'file_name')
  for (const one of [value, signature, boundTo, fileName]) if ('problem' in one) return one
  const [v, s, b, f] = [value, signature, boundTo, fileName] as [Extract<Read<Json>, { value: Json }>, Extract<Read<Json>, { value: Json }>, Extract<Read<string | null>, { value: unknown }>, Extract<Read<string | null>, { value: unknown }>]
  // without it the text would open anywhere, and nobody would hear of it
  if (step.bound_to !== undefined && (b.value === null || b.value.trim() === '')) return { problem: new StepProblem('nothing_there', 'What the text belongs to ("bound_to") is missing in this case.') }
  return { value: { value: v.value, signature: s.value, boundTo: b.value, fileName: f.value }, rests: together(v.rests, s.rests, b.rests, f.rests) }
}

/** For the record: what the step was given, without the value. */
const said = ({ do: does, way, key, more_keys, sign_with, signed_by, fields }: ProtectStep, { value, boundTo }: Given, isFile: boolean): JsonObject => ({
  do: does, way, key, ...(more_keys && { more_keys }), ...(sign_with !== undefined && { sign_with }), ...(signed_by !== undefined && { signed_by }), ...(fields && { fields }), ...(boundTo !== null && { bound_to: boundTo }),
  ...(isFile ? { file: value } : Array.isArray(value) && fields && { items: value.length }),
})

/** One step at its work: its keys, and the true values of what it was given. */
class Doing {
  readonly step: ProtectStep
  constructor(readonly run: WorkflowRun, readonly work: Work<ProtectStep>, readonly given: Given, readonly signal: AbortSignal) {
    this.step = work.step
  }

  get by() {
    const { run: { scope, start }, work: { name } } = this
    return { scope, by: { kind: 'workflow', id: start.workflow }, step: name.key } as const
  }

  /** With what the area hides and what other steps have opened. A key or a token stays a sign, and a sign would be encrypted in its place. */
  async known(value: Json): Promise<Json> {
    const { areaId, caseId } = this.run.scope
    const { value: known, unknown } = await this.run.services.content.reveal({ areaId, caseId, value, kinds: KINDS_FOR_WORK })
    if (unknown[0]) throw new StepProblem('content_refused', notPutBack(unknown[0].sign))
    return known
  }

  /** What agents may read of what is opened. */
  get opened() {
    return { agents: this.step.agents_may_read ?? false }
  }

  private async ring(name: string, purpose: KeyPurpose): Promise<KeyRing> {
    const { start, scope, services: { protectKeys } } = this.run
    // whoever tries a draft would open what partners have sent, and sign for the company
    if (start.trial) return madeUpRing(name, this.step.way)
    if (!protectKeys) throw new StepProblem('no_key', 'No keys for encrypting and signing are kept on this server.')
    return protectKeys.read(scope.areaId, name, purpose, this.step.way)
  }

  private rings(): Promise<KeyRing[]> {
    const { do: does, key, more_keys = [] } = this.step
    return Promise.all([key, ...more_keys].map(name => this.ring(name, purposeOf(does))))
  }

  async locking(): Promise<Locking> {
    const { way, layout, sign_with, signed_by } = this.step
    const signer = sign_with ?? signed_by
    return {
      way: way as Locking['way'], rings: await this.rings(), signer: signer === undefined ? null : await this.ring(signer, 'sign'),
      layout: layout ? { as: (layout.as ?? 'base64') as Exclude<typeof layout.as, 'jws' | undefined>, ...(layout.order && { order: layout.order }) } : null,
      boundTo: this.given.boundTo === null ? null : String(await this.known(this.given.boundTo)), now: this.run.services.clock.now(),
    }
  }

  async signing(): Promise<Signing> {
    const { way, layout } = this.step
    return { way: way as Signing['way'], rings: await this.rings(), as: layout?.as ?? 'base64', now: this.run.services.clock.now() }
  }
}

const NO_FILES = 'Files cannot be encrypted, opened or signed on this server.'
/** The key that holds now, when nothing was there that needed one. */
const firstKey = ({ rings: [ring] }: Pick<Locking, 'rings'>): string => kidOf(ring!, ring!.keys[0]!)

/** Everybody for whom it is encrypted: OpenPGP takes several, and each one opens it alone. */
const allKeys = ({ rings }: Locking): string[] => rings.map(ring => kidOf(ring, ring.keys[0]!))
const ownSigner = ({ signer }: Locking): string[] => (signer ? [kidOf(signer, signer.keys[0]!)] : [])

// --- Values ---------------------------------------------------------------------------------------------------------------------------------

function withValue(doing: Doing): Promise<Did> {
  switch (doing.step.do) {
    case 'encrypt': return encrypt(doing)
    case 'decrypt': return decrypt(doing)
    case 'sign': return sign(doing)
    case 'check': return check(doing)
  }
}

/** What is encrypted leaves the company in the end, where nobody can look into it any more. So the checks of the content see it here. */
async function encrypt(doing: Doing): Promise<Did> {
  const { run, work, step: { fields }, given: { value }, signal } = doing
  const locking = await doing.locking()
  const goes = await doing.known(await run.looked(work, 'to_system', fields ? onlyFields(value, fields) : value, signal))
  if (!fields) {
    const { text, key } = await lockedText(goes, locking)
    return { output: { value: text, key }, keys: allKeys(locking), signers: ownSigner(locking), count: 1, file: null }
  }
  const known: Json[] = []
  await changeFields(goes, fields, async is => (known.push(is), is), signal)
  const keys: string[] = []
  let next = 0
  // everything beside these fields stays as the run has it, with its signs
  const { value: made, count } = await changeFields(value, fields, async () => {
    const { text, key } = await lockedText(known[next++]!, locking)
    keys.push(key)
    return text
  }, signal)
  if (count !== known.length) throw new StepProblem('content_refused', 'The checks of the content have taken a field away that this step encrypts.')
  return { output: { value: made, key: keys[0] ?? firstKey(locking) }, keys: count === 0 ? [] : allKeys(locking), signers: count === 0 ? [] : ownSigner(locking), count, file: null }
}

async function decrypt(doing: Doing): Promise<Did> {
  const { run, work, step, given, signal } = doing
  const { fields, output, signed_by } = step
  const locking = await doing.locking()
  const value = await doing.known(given.value)
  const keys: string[] = []
  const [names, signers] = [new Set<string>(), new Set<string>()]
  const open = async (text: Json): Promise<string> => {
    const { text: opened, key, signedBy, signers: whose } = await openedText(text, locking)
    keys.push(key)
    for (const one of signedBy) names.add(one)
    for (const one of whose) signers.add(one)
    return opened
  }
  const how = howHidden(step)
  const { services: { content }, scope } = run
  const done = (made: Json, count: number): Did => ({
    output: { value: made, key: keys[0] ?? firstKey(locking), ...(signed_by !== undefined && { signedBy: [...names].sort() }) }, keys, signers: [...signers].sort(), count, file: null,
  })
  if (!fields) {
    const text = await open(value)
    const clear = output ? shaped(text, output) : text
    // somebody outside has written it, and nobody could look at it before now
    const looked = await run.looked(work, 'from_outside', clear, signal)
    return done(await signOpened(content, scope, clear, how, looked), 1)
  }
  const { value: clear } = await changeFields(value, fields, open, signal)
  await run.looked(work, 'from_outside', onlyFields(clear, fields), signal)
  // beside the opened fields, everything stays as the run has it
  let next = 0
  const texts: Json[] = []
  await changeFields(clear, fields, async is => (texts.push(is), is), signal)
  const { value: opened, count } = await changeFields(given.value, fields, async () => texts[next++]!, signal)
  return done(await signOpened(content, scope, opened, path => (fields.includes(path.join('.')) ? how(path) : null)), count)
}

/** The words of the check name the value itself, and this one is hidden. */
const NOT_THERE: Readonly<Record<string, string>> = { missing: 'It is missing.', wrong_type: 'It is of another kind.', wrong_value: 'What stands there is not possible.' }
/** The opened text in the shape that the package says. What does not fit is named without the value. */
function shaped(text: string, output: NonNullable<ProtectStep['output']>): Json {
  let value: Json
  try {
    value = JSON.parse(text) as Json
  } catch {
    throw new StepProblem('output', 'It was opened, and what is in it is no JSON. Take "output" out of the step, when it is a text.')
  }
  const fitted = fitAnswer(output, value)
  if (!fitted.ok) throw new StepProblem('output', `It was opened, and what is in it has not the shape that the step says${placeOf({ path: fitted.problems[0]!.path, message: NOT_THERE[fitted.problems[0]!.code] ?? 'It does not fit.' })}`)
  return fitted.value
}

/**
 * The partner gets the true values, so the signature is over these: as the gateway would send them, which writes an account number without its spaces.
 * Nothing leaves here, so nobody is asked about it: that happens when the value and its signature go to a system.
 */
async function sign(doing: Doing): Promise<Did> {
  const { run: { scope: { areaId, caseId }, services: { content } }, step: { fields }, given: { value }, signal } = doing
  const signing = await doing.signing()
  const known = await doing.known((await content.check({ areaId, caseId, place: 'to_system', value, onlyHere: true }, signal)).value)
  if (fields && Array.isArray(known)) {
    const { signatures, key } = await signaturesOf(known, fields, signing, signal)
    return { output: { value: withSignatures(value as Json[], signatures), key: key ?? firstKey(signing) }, keys: [key ?? firstKey(signing)], count: known.length, file: null }
  }
  const { signature, key } = await signText(once(utf8(fields ? textOfFields(known, fields) : textOfValue(known))), signing)
  return { output: { signature, key }, keys: [key], count: 1, file: null }
}

/** A signature that is not right is an answer, and no failure: the workflow says what happens then. */
async function check(doing: Doing): Promise<Did> {
  const { run, work, step: { fields }, given, signal } = doing
  const signing = await doing.signing()
  const value = await doing.known(given.value)
  if (fields) {
    const { wrong, first, signedBy, keys, count } = await checkItems(value, fields, signing, signal)
    const checked = { valid: wrong.length === 0, problem: first?.problem ?? null }
    return { output: { ...answerOf(checked, signedBy), ...(Array.isArray(value) && { wrong }) }, keys, count, file: null, checked }
  }
  if (doing.step.signature === undefined) {
    const { text, checked } = await readMessage(textOfValue(value), signing)
    // in a message that was packed, nobody could look at it before now
    const shown = checked.valid && text !== null ? await run.looked(work, 'from_outside', text, signal) : null
    return { output: { ...answerOf(checked, namesOf(checked.signatures)), ...(shown !== null && { value: shown }) }, keys: keysOf(checked), count: 1, file: null, checked }
  }
  const signature = await signatureOf(doing)
  let checked: Checked
  if ('text' in signature) checked = await checkText(once(utf8(textOfValue(value))), signature.text, signing)
  else {
    const found = await filesOf(doing).check(run.scope, { text: utf8(textOfValue(value)) }, signature, signing, signal)
    if (found.kind === 'refused') throw notDone(found)
    checked = found.checked
  }
  return { output: answerOf(checked, namesOf(checked.signatures)), keys: keysOf(checked), count: 1, file: null, checked }
}

const answerOf = ({ valid, problem }: Pick<Checked, 'valid' | 'problem'>, signedBy: string[]): JsonObject => ({ valid, ...(problem !== null && { problem }), signedBy: [...signedBy].sort() })
const keysOf = ({ signatures }: Checked): string[] => signatures.flatMap(({ key }) => key ?? [])

/** A signature that is missing is one that is not right. */
async function signatureOf({ run, step, given }: Doing): Promise<{ text: string } | { file: string }> {
  const { type } = run.checked.partOf('expression', step, 'signature')!.checked
  if (typeof given.signature !== 'string') return { text: '' }
  return isFileType(type) ? { file: given.signature } : { text: given.signature }
}

/** The signature stands around the text: as a letter that people can read, or as a message. */
async function readMessage(text: string, signing: Signing): Promise<{ text: string | null; checked: Checked }> {
  const letter = await readSignedLetter(text, signing)
  if (letter) return letter
  let checked: Checked | null = null
  const pieces: Uint8Array[] = []
  for await (const piece of readSignedText(once(utf8(text)), signing, found => { checked = found })) pieces.push(piece)
  return { text: new TextDecoder().decode(Buffer.concat(pieces)), checked: checked! }
}

// --- Files ----------------------------------------------------------------------------------------------------------------------------------

const filesOf = ({ run: { services: { protectedFiles } } }: Doing): ProtectedFiles => {
  if (!protectedFiles) throw new StepProblem('files_not_here', NO_FILES)
  return protectedFiles
}
const notDone = ({ code, message }: NotProtected): StepProblem => new StepProblem(code, message)

async function withFile(doing: Doing): Promise<Did> {
  const { run, step, given: { value, fileName }, signal } = doing
  if (typeof value !== 'string') throw new StepProblem('file_not_there', 'There is no file.')
  const files = filesOf(doing)
  const what = { file: value, name: fileName }
  const made = async (file: FileRow, isNew: boolean): Promise<{ file: string; name: string }> => {
    const { id, name, type: mediaType, size, digest, lookedBy, version } = file
    await run.services.record.append({
      scope: run.scope, eventKey: `file.written:${doing.work.name.key}:${id}`, actor: run.actor,
      event: { type: 'file.written', v: 2, step: doing.work.name.key, file: id, name, mediaType, size, digest: digest!, lookedBy, version: version!, isNew, template: null, madeFrom: null, drawn: null },
    })
    return { file: id, name }
  }
  if (isLocking(step.do)) {
    if (step.do === 'encrypt') await looksInto(doing, value)
    const locking = await doing.locking()
    const done = step.do === 'encrypt' ? await files.lock(doing.by, what, locking, signal) : await files.open(doing.by, { ...what, opened: doing.opened }, locking, signal)
    if (done.kind === 'refused') throw notDone(done)
    return { output: { ...(await made(done.file, done.isNew)), key: done.key, ...(step.signed_by !== undefined && { signedBy: done.signedBy }) }, keys: step.do === 'encrypt' ? allKeys(locking) : [done.key], signers: done.signers, count: null, file: value }
  }
  const signing = await doing.signing()
  if (step.do === 'sign') {
    const done = await files.sign(run.scope, value, signing, signal)
    if (done.kind === 'refused') throw notDone(done)
    return { output: { signature: done.signature, key: done.key }, keys: [done.key], count: null, file: value }
  }
  if (step.signature !== undefined) {
    const done = await files.check(run.scope, { file: value }, await signatureOf(doing), signing, signal)
    if (done.kind === 'refused') throw notDone(done)
    const { checked } = done
    return { output: answerOf(checked, namesOf(checked.signatures)), keys: keysOf(checked), count: null, file: value, checked }
  }
  const done = await files.readSigned(doing.by, what, signing, signal)
  if (done.kind === 'refused') throw notDone(done)
  const { checked, file, isNew } = done
  return { output: { ...answerOf(checked, namesOf(checked.signatures)), ...(file && (await made(file, isNew))) }, keys: keysOf(checked), count: null, file: value, checked }
}

/** What the checks of the area say to a file before nobody can look into it any more. In a file nothing can be hidden, so one that holds such a thing does not go. */
async function looksInto({ run, work, signal }: Doing, id: string): Promise<void> {
  const { scope, start, services: { content, filesToSend } } = run
  if (!filesToSend) throw new StepProblem('files_not_here', NO_FILES)
  const file = (await filesToSend.of(scope, [id])).get(id)
  if (!file) throw new StepProblem('file_not_there', (await filesToSend.elsewhere?.(scope, [id])) ?? 'The file is not one of this case, or nobody gets it because the look into it has refused it.')
  const { value, ...note } = await checkedFile({ content, filesToSend }, scope, { field: 'file', file, isOpened: true, rules: await filesToSend.rulesFor(scope) }, { run: scope.runId, workflow: start.workflow }, signal)
  if (note.verdict !== 'ask') return void (await run.noted(work, 'to_system', value, note))
  await run.noted(work, 'to_system', value, note).catch((error: unknown) => {
    if (!(error instanceof StepProblem)) throw error
    throw new StepProblem('content_refused', note.gaps.some(({ kind }) => kind === 'file')
      ? `Nobody can read the file "${file.name}", so nobody knows what would be encrypted in it, and the rules of this area do not let it go.`
      : `The file "${file.name}" holds something that the rules of this area hide or ask about, and in a file nothing can be hidden. It was not encrypted.`)
  })
}
