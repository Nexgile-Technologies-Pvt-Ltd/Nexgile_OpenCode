/**
 * The services of other companies that can read everything on a page for an area (BLD-4). A new one: a file of its own that makes a `ServicePage` out of its
 * answers, an entry here, and a made-up one in `testing/made-up-page-services.ts`, with which `__tests__/services.test.ts` passes.
 */
import type { PieceKind } from '@nexgile/text-recognition/pieces/piece'
import type { ServiceAnswer, ServiceRequest } from '../../../agent-memory/service/http.ts'
import type { ServiceIdentities, SignIn, SignInWay } from '../../../agent-memory/service/identities.ts'
import { readAtAmazon } from './amazon.ts'
import { readAtAzure } from './azure.ts'
import { readAtGoogle } from './google.ts'
import type { ServicePage } from './page.ts'
import type { PageServiceSettings } from './settings.ts'

export interface PageAsked {
  jpeg: Uint8Array
  /** Of the picture, in dots. */
  width: number
  height: number
}
/** One request, signed in. `isBusy`: an answer that asks for patience, for a service that does not say so by its status. */
export type AskPage = (request: ServiceRequest, isBusy?: (answer: ServiceAnswer) => boolean) => Promise<ServiceAnswer>

/** What an administrator says about the place in the service, beside its address. */
export interface PageServiceField {
  name: 'region' | 'project' | 'processor' | 'version' | 'client'
  form: RegExp
  /** What is wrong with one that has another form. */
  message: string
  example: string
  /** Those that the vendor names today. Another one is taken too: they become more. */
  choices?: readonly string[]
  isOptional?: boolean
  /** It is asked for with these ways of signing in alone. */
  onlyWith?: readonly SignInWay[]
}

/** What the service finds beside the rest, when an administrator wants it. The vendor takes more money for it, or can do one of them at a time. */
export const PAGE_EXTRAS = ['formulas', 'ticks'] as const
export type PageExtra = (typeof PAGE_EXTRAS)[number]

export interface PageServiceKind {
  title: string
  /** The company behind it. */
  vendor: string
  addressExample: string
  /** Everybody has another address, so an administrator writes it. */
  needsAddress: boolean
  fields: readonly PageServiceField[]
  /** The ways to sign in, the usual one first. */
  signIn: readonly SignInWay[]
  /** Where people find the key. */
  keyAt: string
  /** How the key looks, when it is more than one word. */
  keyForm?: 'aws' | 'service_account'
  /** Where the vendor says what a page costs. */
  pricesAt: string
  /** What it finds always, and what with an extra. */
  finds: readonly PieceKind[]
  extras: readonly PageExtra[]
  usualExtras: readonly PageExtra[]
  /** So many extras at the most. */
  mostExtras: number
  addressOf(settings: PageServiceSettings): string
  signInWith(options: { settings: PageServiceSettings; key(): Promise<string>; identities: ServiceIdentities }): SignIn
  /** Rejects with `PageNotRead` or `ServiceProblem`. */
  read(ask: AskPage, settings: PageServiceSettings, page: PageAsked, wait: (ms: number) => Promise<void>): Promise<ServicePage>
}

const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/
const chinese = (region: string | undefined): string => (region?.startsWith('cn-') ? '.cn' : '')
/** The clouds of Azure for one country have their own sign-in and their own name for this service. https://learn.microsoft.com/azure/ai-services/cognitive-services-virtual-networks */
const AUDIENCES = [{ hosts: /\.azure\.us$/, audience: 'https://cognitiveservices.azure.us' }, { hosts: /\.azure\.cn$/, audience: 'https://cognitiveservices.azure.cn' }]

const ofGoogle = ({ address, place = {} }: PageServiceSettings): string => address ?? `https://${place.region}-documentai.googleapis.com`
const ofAmazon = ({ address, place = {} }: PageServiceSettings): string => address ?? `https://textract.${place.region}.amazonaws.com${chinese(place.region)}`

export const PAGE_SERVICES = {
  'azure-document-intelligence': {
    title: 'Azure Document Intelligence', vendor: 'Microsoft', addressExample: 'https://acme.cognitiveservices.azure.com', needsAddress: true,
    fields: [{ name: 'client', form: /^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/, message: 'use the client id, such as 00000000-0000-0000-0000-000000000000', example: '00000000-0000-0000-0000-000000000000', isOptional: true, onlyWith: ['machine', 'workload'] }],
    signIn: ['key', 'machine', 'workload'], keyAt: 'https://portal.azure.com/', pricesAt: 'https://azure.microsoft.com/pricing/details/document-intelligence/',
    finds: ['handwriting', 'table', 'tick'], extras: ['formulas'], usualExtras: ['formulas'], mostExtras: 1,
    addressOf: ({ address }) => address!,
    signInWith({ settings: { address, place = {}, signIn }, key, identities }) {
      if (signIn === 'key') return async () => ({ 'ocp-apim-subscription-key': await key() })
      const { hostname } = new URL(address!)
      return identities.microsoft({ host: hostname, way: signIn, ...(place.client !== undefined && { client: place.client }), key, audience: AUDIENCES.find(({ hosts }) => hosts.test(hostname))?.audience ?? 'https://cognitiveservices.azure.com' })
    },
    read: (ask, { address, extras }, page, wait) => readAtAzure(ask, { address: address!, extras }, page, wait),
  },
  'google-document-ai': {
    title: 'Google Document AI', vendor: 'Google', addressExample: 'https://eu-documentai.googleapis.com', needsAddress: false,
    fields: [
      { name: 'project', form: /^([a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{1,20})$/, message: 'use the id of a Google Cloud project, such as acme-agents', example: 'acme-agents' },
      { name: 'region', form: /^[a-z]+(-[a-z]+)*\d*$/, message: 'use the place of the processor, such as eu', example: 'eu', choices: ['eu', 'us'] },
      { name: 'processor', form: /^[a-z0-9][a-z0-9-]{0,62}$/, message: 'use the id of the processor, such as 1a2b3c4d5e6f7a8b', example: '1a2b3c4d5e6f7a8b' },
      { name: 'version', form: /^[a-z0-9][a-z0-9._-]{0,99}$/, message: 'use the id of a version of the processor, or leave it empty for its usual one', example: 'pretrained-ocr-v2.1-2024-08-07', isOptional: true },
    ],
    signIn: ['key', 'machine'], keyAt: 'https://console.cloud.google.com/iam-admin/serviceaccounts', keyForm: 'service_account', pricesAt: 'https://cloud.google.com/document-ai/pricing',
    // it reads the formulas of a page or its boxes to tick, and not both at once
    finds: ['handwriting', 'table'], extras: ['formulas', 'ticks'], usualExtras: ['formulas'], mostExtras: 1,
    addressOf: ofGoogle,
    signInWith: ({ settings: { signIn }, key, identities }) => identities.ofGoogle({ key: signIn === 'key' ? key : null }),
    read: (ask, settings, page) => readAtGoogle(ask, { address: ofGoogle(settings), place: settings.place ?? {}, extras: settings.extras }, page),
  },
  'amazon-textract': {
    title: 'Amazon Textract', vendor: 'Amazon', addressExample: 'https://textract.eu-central-1.amazonaws.com', needsAddress: false,
    // https://docs.aws.amazon.com/general/latest/gr/textract.html on 31 December 2026
    fields: [{ name: 'region', form: REGION, message: 'use the name of an AWS region, such as eu-central-1', example: 'eu-central-1', choices: ['eu-central-1', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'ap-south-1', 'ap-northeast-2', 'ap-southeast-1', 'ap-southeast-2'] }],
    signIn: ['key', 'machine'], keyAt: 'https://console.aws.amazon.com/iam/', keyForm: 'aws', pricesAt: 'https://aws.amazon.com/textract/pricing/',
    finds: ['handwriting', 'table', 'signature'], extras: ['ticks'], usualExtras: ['ticks'], mostExtras: 1,
    addressOf: ofAmazon,
    signInWith: ({ settings: { place = {}, signIn }, key, identities }) => identities.amazon({ service: 'textract', region: place.region!, key: signIn === 'key' ? key : null }),
    read: (ask, settings, page) => readAtAmazon(ask, { address: ofAmazon(settings), extras: settings.extras }, page),
  },
} as const satisfies Record<string, PageServiceKind>
export type PageServiceName = keyof typeof PAGE_SERVICES
export const PAGE_SERVICE_NAMES = Object.keys(PAGE_SERVICES) as [PageServiceName, ...PageServiceName[]]

export const pageServiceKind = (name: string): PageServiceKind | null => (Object.hasOwn(PAGE_SERVICES, name) ? PAGE_SERVICES[name as PageServiceName] : null)

const FOUND_WITH: Readonly<Record<PageExtra, PieceKind>> = { formulas: 'formula', ticks: 'tick' }
/** What the service finds on a page with these settings. */
export const findsOf = ({ finds }: Pick<PageServiceKind, 'finds'>, extras: readonly PageExtra[]): PieceKind[] => [...new Set([...finds, ...extras.map((extra) => FOUND_WITH[extra])])]
