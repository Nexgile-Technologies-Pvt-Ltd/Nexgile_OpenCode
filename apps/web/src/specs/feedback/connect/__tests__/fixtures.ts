/** Senders and tests of the page Connect (BTN-3), as the server answers them, and its refusals. */
import { FeedbackSender, FeedbackTest, PLAIN_LOOK, PlatformApiError, type PlatformErrorCode } from '@nexgile/platform-client'
import { PROJECT_ID } from '../../../__tests__/fixtures'
import { uuid } from '../../__tests__/fixtures'

export const NOW = Date.parse('2027-01-14T12:00:00.000Z')
export const KEY = `nfb_${'k'.repeat(54)}`
export const ORIGIN = 'https://app.nexgile.example'
export const SENDER_ID = uuid('a5e4', 1)

export const sender = (o: Partial<FeedbackSender> = {}): FeedbackSender =>
  FeedbackSender.parse({
    id: SENDER_ID,
    projectId: PROJECT_ID,
    name: 'Storefront checkout',
    key: KEY,
    keyMadeAt: '2027-01-14T09:00:00.000Z',
    addresses: ['https://shop.example'],
    enabled: true,
    secretMadeAt: null,
    look: PLAIN_LOOK,
    firstHeardAt: null,
    lastHeardAt: null,
    lastHeardFrom: null,
    refusedFrom: null,
    refusedAt: null,
    workItem: null,
    createdBy: uuid('a501', 1),
    createdAt: '2027-01-14T09:00:00.000Z',
    updatedAt: '2027-01-14T09:00:00.000Z',
    ...o,
  })

export const sentTest = (o: Partial<FeedbackTest> = {}): FeedbackTest =>
  FeedbackTest.parse({
    id: uuid('a7e5', 1),
    senderId: SENDER_ID,
    words: 'This is a test message.',
    kind: null,
    metadata: {},
    errors: [],
    from: null,
    createdAt: '2027-01-14T11:00:00.000Z',
    goesAt: '2027-01-15T11:00:00.000Z',
    ...o,
  })

export const refused = (code: PlatformErrorCode, details?: unknown): PlatformApiError => new PlatformApiError({ code, status: 400, message: code, requestId: 'r', ...(details ? { details } : {}) })
