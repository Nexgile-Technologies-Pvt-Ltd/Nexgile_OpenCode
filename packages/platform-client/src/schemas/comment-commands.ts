/**
 * Commands in the comments of pull requests (DOR-9, docs/cloud/pull-request-commands.md): what is set for a repository.
 *
 * GET /api/v1/orgs/:orgId/comment-commands/repositories                commentCommands.repositories.list    repo.list
 * PUT /api/v1/orgs/:orgId/comment-commands/repositories/:repositoryId  commentCommands.repositories.update  git.installation.manage (owners, admins)
 *
 * The gate is the switch `cloud.comment_commands`. With it, people who may push to a repository on its code host give work to an agent with a comment, unless the
 * commands are off for the repository. Nothing here says who may push: only the code host does.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

const Org = z.strictObject({ orgId: Id })

const Person = z.strictObject({ userId: Id, name: z.string().max(200) })

export const CommentCommandRepository = z.strictObject({
  repositoryId: Id,
  isOn: z.boolean(),
  /** What one command may cost, in US dollars; null: what every thread from outside gets. */
  budgetUsd: z.number().positive().max(100_000).nullable(),
  /** The person for whom a command works whose writer has no account linked here; null: such a command starts nothing. */
  actsFor: Person.nullable(),
  version: z.number().int().min(0),
  changedAt: Timestamp.nullable(),
})
export type CommentCommandRepository = z.infer<typeof CommentCommandRepository>

/** What is missing stays as it is. `version`: of the setting that was read; 409 `changed_meanwhile` when somebody changed it since. */
export const CommentCommandRepositoryBody = z.strictObject({
  isOn: z.boolean().optional(),
  budgetUsd: z
    .number()
    .min(0.01)
    .max(100_000)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, { message: 'US dollars, with two places behind the point at most.' })
    .nullable()
    .optional(),
  /** Oneself, or somebody who may work here and does not manage the connections: 409 `person_not_possible` for anybody else. */
  actsFor: Id.nullable().optional(),
  version: z.number().int().min(0).max(2_147_483_647).optional(),
})
export type CommentCommandRepositoryBody = z.infer<typeof CommentCommandRepositoryBody>

export const COMMENT_COMMAND_ROUTES = {
  'commentCommands.repositories.list': defineRoute({
    id: 'commentCommands.repositories.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/comment-commands/repositories',
    params: Org,
    response: z.strictObject({
      /** What a command gets where no budget is set. */
      usualBudgetUsd: z.number().min(0),
      maxBudgetUsd: z.number().min(0),
      /** Whom the person who asks may choose as `actsFor`; empty for everybody who may not change anything here. */
      people: z.array(Person).max(1000),
      repositories: z.array(CommentCommandRepository).max(5000),
    }),
    auth: 'session_or_token',
    scopes: ['repos:read'],
    scope: 'org',
  }),
  'commentCommands.repositories.update': defineRoute({
    id: 'commentCommands.repositories.update',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/comment-commands/repositories/:repositoryId',
    params: z.strictObject({ orgId: Id, repositoryId: Id }),
    body: CommentCommandRepositoryBody,
    response: CommentCommandRepository,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
