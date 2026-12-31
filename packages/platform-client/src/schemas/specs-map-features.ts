/**
 * The features on the map of a project's system (DGN-4, docs/specs/design-documents.md#the-features-on-the-map).
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/design-map/features              specs.mapFeatures.get     specs.document.read
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/design-map/about?box=|feature=   specs.mapFeatures.about   specs.document.read
 * PUT /api/v1/orgs/:orgId/documents/:documentId/map-places                          specs.mapFeatures.place   specs.document.edit
 *
 * - **`get`** answers every live feature that the caller may read, with the boxes on which it lives and what says so (`by`): a person who put it
 *   there, its lines of code, its design or a page that it links. Its flags, its work and its tests are those of `specs.features.numbers`,
 *   from the same count. A feature without `boxes` stands nowhere yet; one whose sub-features stand somewhere needs no place of its own.
 * - Somebody who has a role on a part of the project only gets the same for the features of their part, and `part`: the map as far as they may know it.
 *   The parts that their features live on have a name; of the others there is a box and no word, and an id that means nothing elsewhere.
 * - **`about`** is what stands behind one box (with its pieces) or one feature (with everything below it): the open flags, the open work, the
 *   tests with their last result, the lines of code and the designs; of a feature also the way of a request, where its design writes one.
 * - **`place`** is a person's word about where a feature lives: boxes to `add` and to `remove`. It stays when the code moves and when a run writes the map
 *   again. `version` is the one that was seen: 409 `conflict` (`changed_meanwhile`) when somebody else said something since.
 *
 * Switch `specs.full_depth`: while off each answers 403 `feature_disabled`, and the map is as before.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { DESIGN_MAP_LIMITS, SPEC_FEATURE_LIMITS } from './limits-and-names.ts'
import { FINDING_KINDS } from './specs-comments.ts'
import { DESIGN_MAP_KINDS, DesignMapArrow, DesignMapDocument, DesignMapPlace, DesignMapWork } from './specs-design-map.ts'
import { FEATURE_WORK_STATES } from './specs-page-depth.ts'

const Count = z.number().int().min(0)
const BoxId = z.string().min(1).max(DESIGN_MAP_LIMITS.levelChars)

export const MAP_FEATURE_LIMITS = {
  /** Boxes that one request adds or takes away. */
  places: 100,
  /** Flags, items, tests, places in the code and designs that `about` names, each; `count` says how many there are. */
  about: 200,
  /** Characters of a flag, and of a step of a request. */
  wordChars: 300,
  steps: 40,
} as const

/** What says that a feature lives on a box: the word of a person goes before the other two. */
export const MAP_FEATURE_BY = ['person', 'code', 'design'] as const
export type MapFeatureBy = (typeof MAP_FEATURE_BY)[number]

export const MapFeatureBox = z.strictObject({
  box: BoxId,
  by: z.array(z.enum(MAP_FEATURE_BY)).min(1).max(MAP_FEATURE_BY.length),
  /** Files of this box that the feature names. */
  files: Count,
})
export type MapFeatureBox = z.infer<typeof MapFeatureBox>

export const MapFeature = z.strictObject({
  id: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  parentId: Id.nullable(),
  /** Open comments on its page that say what is wrong. */
  flags: Count,
  work: z.enum(FEATURE_WORK_STATES),
  /** Null for somebody who may not read the tests. */
  hasTests: z.boolean().nullable(),
  /** Places in the code that are named for it. */
  code: Count,
  /** Those with a person's word first, then those with the most files. */
  boxes: z.array(MapFeatureBox).max(DESIGN_MAP_LIMITS.boxes),
  /** The last word of a person about where it lives; null when nobody said anything that holds now. */
  said: z.strictObject({ by: z.string().max(200).nullable(), at: Timestamp }).nullable(),
  /** Where a person put it and what the map has no more, by the names that it had. */
  lost: z.array(z.string().max(200)).max(MAP_FEATURE_LIMITS.places),
  /** What `place` asks for: 0 while nobody said anything. */
  version: Count,
})
export type MapFeature = z.infer<typeof MapFeature>

/** Where one feature lives, after a person said something about it. */
export const MapFeaturePlaces = MapFeature.pick({ id: true, boxes: true, said: true, lost: true, version: true })
export type MapFeaturePlaces = z.infer<typeof MapFeaturePlaces>

/** A box for somebody who sees a part of the project: without a name, a kind and an own id where nothing of theirs lives. */
export const MapPartBox = z.strictObject({ id: BoxId, name: z.string().max(200).nullable(), kind: z.enum(DESIGN_MAP_KINDS).nullable(), place: DesignMapPlace })
export type MapPartBox = z.infer<typeof MapPartBox>

export const MapPart = z.strictObject({ boxes: z.array(MapPartBox).max(DESIGN_MAP_LIMITS.boxes), arrows: z.array(DesignMapArrow).max(DESIGN_MAP_LIMITS.arrows) })
export type MapPart = z.infer<typeof MapPart>

export const MapFeatures = z.strictObject({
  items: z.array(MapFeature).max(SPEC_FEATURE_LIMITS.perProject * 2),
  /** For somebody with a role on a part of the project: the map as far as they may know it. Null for everybody else. */
  part: MapPart.nullable(),
})
export type MapFeatures = z.infer<typeof MapFeatures>

export const MapAboutQuery = z
  .strictObject({ box: BoxId.optional(), feature: Id.optional() })
  .refine((q) => (q.box === undefined) !== (q.feature === undefined), { message: 'needs box or feature, one of them' })
export type MapAboutQuery = z.input<typeof MapAboutQuery>

const some = <T extends z.ZodType>(item: T) => z.strictObject({ count: Count, items: z.array(item).max(MAP_FEATURE_LIMITS.about) })

/** An open comment that says what is wrong, on the page of the feature `documentId`. */
export const MapFlag = z.strictObject({ threadId: Id, documentId: Id, kind: z.enum(FINDING_KINDS), words: z.string().max(MAP_FEATURE_LIMITS.wordChars), at: Timestamp })
export type MapFlag = z.infer<typeof MapFlag>

/** What a test case said the last time that it said something; null: it never ran. */
export const MAP_TEST_RESULTS = ['pass', 'fail', 'blocked'] as const
export const MapTest = z.strictObject({ id: Id, number: z.number().int().min(1), title: z.string().max(300), result: z.enum(MAP_TEST_RESULTS).nullable(), at: Timestamp.nullable() })
export type MapTest = z.infer<typeof MapTest>

/** Lines of code that a feature names, where they are now. `url`: where they are opened; null when the host is not known. */
export const MapCode = z.strictObject({
  repository: z.string().max(512).nullable(),
  path: z.string().max(1024),
  lineFrom: z.number().int().min(1).nullable(),
  lineTo: z.number().int().min(1).nullable(),
  url: z.string().max(4096).nullable(),
  /** The features that name them. */
  features: z.array(Id).min(1).max(MAP_FEATURE_LIMITS.about),
})
export type MapCode = z.infer<typeof MapCode>

/** One step of a request through the system, in the words of the design, at the boxes that it names; none where it names none. */
export const MapStep = z.strictObject({ boxes: z.array(BoxId).max(MAP_FEATURE_LIMITS.steps), words: z.string().max(MAP_FEATURE_LIMITS.wordChars) })
export type MapStep = z.infer<typeof MapStep>

export const MapAbout = z.strictObject({
  /** The features that it is about: of a box those that live on it or in it, of a feature itself and those below it. */
  features: z.array(Id).max(SPEC_FEATURE_LIMITS.perProject * 2),
  flags: some(MapFlag),
  work: some(DesignMapWork),
  /** Null for somebody who may not read the tests. */
  tests: some(MapTest).nullable(),
  /** `files`: how many files they are in. */
  code: some(MapCode).extend({ files: Count }),
  designs: z.array(DesignMapDocument).max(MAP_FEATURE_LIMITS.about),
  /** The way of a request, of a feature whose design writes one; else empty. */
  way: z.array(MapStep).max(MAP_FEATURE_LIMITS.steps),
})
export type MapAbout = z.infer<typeof MapAbout>

const Boxes = z.array(BoxId).max(MAP_FEATURE_LIMITS.places)
export const PlaceMapFeatureBody = z
  .strictObject({ add: Boxes.default([]), remove: Boxes.default([]), version: Count })
  .refine((b) => b.add.length + b.remove.length > 0, { message: 'needs a box to add or to remove' })
  .refine((b) => !b.add.some((id) => b.remove.includes(id)), { message: 'adds and removes the same box' })
export type PlaceMapFeatureBody = z.input<typeof PlaceMapFeatureBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_MAP_FEATURE_ROUTES = {
  'specs.mapFeatures.get': defineRoute({
    id: 'specs.mapFeatures.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-map/features',
    params: ProjectParams,
    response: MapFeatures,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.mapFeatures.about': defineRoute({
    id: 'specs.mapFeatures.about',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-map/about',
    params: ProjectParams,
    query: MapAboutQuery,
    response: MapAbout,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.mapFeatures.place': defineRoute({
    id: 'specs.mapFeatures.place',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/documents/:documentId/map-places',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    body: PlaceMapFeatureBody,
    response: MapFeaturePlaces,
    auth: 'session',
    scope: 'org',
  }),
} as const
