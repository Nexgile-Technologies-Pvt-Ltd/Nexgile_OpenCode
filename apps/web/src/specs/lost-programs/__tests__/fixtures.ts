/** A program whose source is lost, as the server answers it. */
import { AttachmentSummary, LostProgram, LostProgramHead, ProgramNote, ProgramScreenJson, ProgramSession, ProgramTryJson, WantedThingJson } from '@nexgile/platform-client'
import { ORG_ID, PROJECT_ID } from '../../__tests__/fixtures'

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const T0 = '2026-12-23T09:00:00.000Z'
export const EDDIE = { id: id(1), name: 'Eddie Editor' }

export const picture = (over: Partial<AttachmentSummary> = {}): AttachmentSummary =>
  AttachmentSummary.parse({ id: id(900), projectId: PROJECT_ID, targetType: 'program_screen', targetId: id(100), documentId: null, name: 'invoice.png', contentType: 'image/png', sizeBytes: 9_000, status: 'ready', width: 800, height: 600, url: `/api/v1/orgs/${ORG_ID}/attachments/${id(900)}`, createdBy: null, createdByName: null, createdAt: T0, ...over })

export const tried = (over: Partial<ProgramTryJson> = {}): ProgramTryJson =>
  ProgramTryJson.parse({ id: id(300), field: 'Amount', value: '1000000', taken: false, answer: 'The amount is too large.', waits: false, missing: false, byAgent: false, pictureId: null, by: EDDIE, at: T0, ...over })

export const screen = (over: Partial<ProgramScreenJson> = {}): ProgramScreenJson =>
  ProgramScreenJson.parse({
    id: id(100),
    number: 1,
    version: 3,
    name: 'New invoice',
    place: 'https://invoices.test/new',
    fields: [
      { name: 'Amount', kind: 'number', maxLength: 6, options: [] },
      { name: 'Currency', kind: 'choice', maxLength: null, options: ['EUR', 'USD'] },
    ],
    buttons: [{ name: 'Save', leadsTo: 'Invoice saved' }],
    messages: [{ text: 'Enter an amount.', when: 'Save without an amount' }],
    missing: [],
    waits: false,
    checking: false,
    added: [],
    byAgent: false,
    by: EDDIE,
    createdAt: T0,
    updatedAt: T0,
    acceptedAt: T0,
    acceptedBy: EDDIE,
    pictures: [],
    tries: [],
    ...over,
  })

export const session = (over: Partial<ProgramSession> = {}): ProgramSession =>
  ProgramSession.parse({ id: id(500), status: 'done', error: null, startedBy: EDDIE, stoppedBy: null, createdAt: T0, startedAt: T0, finishedAt: T0, screens: 6, tries: 14, costUsd: 0.42, maxCostUsd: 5, ...over })

export const note = (over: Partial<ProgramNote> = {}): ProgramNote =>
  ProgramNote.parse({ id: id(700), kind: 'question', key: null, text: 'Who may cancel an invoice?', answer: null, byAgent: false, by: EDDIE, createdAt: T0, doneAt: null, doneBy: null, ...over })

export const want = (over: Partial<WantedThingJson> = {}): WantedThingJson => WantedThingJson.parse({ key: 'limit:1', kind: 'limit', screenId: id(100), name: 'Amount', button: null, missing: 'taken', ...over })

const BASE = { id: id(10), version: 2, name: 'Invoices 98', about: 'Prints the invoices.', kind: 'web', testAddress: 'https://invoices.test/', test: { at: T0, by: EDDIE }, production: ['https://invoices.example.com/'], createdBy: EDDIE, createdAt: T0, updatedAt: T0 }
export const program = (over: Partial<LostProgram> = {}): LostProgram =>
  LostProgram.parse({ ...BASE, enabled: true, mayEdit: true, mayStart: true, onProduction: false, screens: [], wanted: [], wantedInAll: 0, notes: [], session: null, document: null, rules: 0, ...over })
export const head = (over: Partial<LostProgramHead> = {}): LostProgramHead => LostProgramHead.parse({ ...BASE, screens: 6, waiting: 2, questions: 1, running: false, documentId: null, ...over })
