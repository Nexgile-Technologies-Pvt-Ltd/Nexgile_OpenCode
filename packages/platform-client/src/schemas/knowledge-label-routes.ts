/** The routes of the confidentiality labels (SRC-15); what they mean is in `knowledge-labels.ts`. */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { KnowledgeFileLabelBody, KnowledgeLabel, KnowledgeLabelCreateBody, KnowledgeLabelList, KnowledgeLabelSettingsBody, KnowledgeLabelUpdateBody } from './knowledge-labels.ts'
import { KnowledgeFileResult } from './specs-knowledge.ts'

const OrgParams = z.strictObject({ orgId: Id })
const LabelParams = z.strictObject({ orgId: Id, labelId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const KNOWLEDGE_LABEL_ROUTES = {
  'specs.knowledgeLabels.list': defineRoute({
    id: 'specs.knowledgeLabels.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-labels',
    params: OrgParams,
    response: KnowledgeLabelList,
    ...session,
  }),
  'specs.knowledgeLabels.create': defineRoute({
    id: 'specs.knowledgeLabels.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge-labels',
    params: OrgParams,
    body: KnowledgeLabelCreateBody,
    response: z.strictObject({ label: KnowledgeLabel }),
    status: 201,
    idempotency: 'supported',
    ...session,
  }),
  'specs.knowledgeLabels.update': defineRoute({
    id: 'specs.knowledgeLabels.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/knowledge-labels/:labelId',
    params: LabelParams,
    body: KnowledgeLabelUpdateBody,
    response: z.strictObject({ label: KnowledgeLabel }),
    ...session,
  }),
  'specs.knowledgeLabels.delete': defineRoute({
    id: 'specs.knowledgeLabels.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/knowledge-labels/:labelId',
    params: LabelParams,
    response: z.undefined(),
    status: 204,
    ...session,
  }),
  'specs.knowledgeLabels.settings': defineRoute({
    id: 'specs.knowledgeLabels.settings',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge-label-settings',
    params: OrgParams,
    body: KnowledgeLabelSettingsBody,
    response: KnowledgeLabelList,
    ...session,
  }),
  'specs.knowledgeLabels.setOnFile': defineRoute({
    id: 'specs.knowledgeLabels.setOnFile',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/label',
    params: z.strictObject({ orgId: Id, fileId: Id }),
    body: KnowledgeFileLabelBody,
    response: KnowledgeFileResult,
    ...session,
  }),
} as const
