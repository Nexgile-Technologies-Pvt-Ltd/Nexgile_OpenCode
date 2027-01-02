/**
 * DOC-3: a project's own design categories, on top of the fixed scopes (Overview, Service, Module, Decision). A
 * category has a name (unique in the project in any case) and a starting text, the Markdown a new system design
 * document of the category starts with after its title (`newDesignDocMarkdown`). A document of a category has scope
 * `category` and the category's id; deleting a category keeps its documents (scope `category`, no category: the
 * Design page lists them under "Without a category").
 *
 * Anyone who reads the project's documents lists the categories (the new document dialog offers them); only the
 * project's admins (`specs.project.manage`) add, change and delete them. At most `DESIGN_REGISTRY_LIMITS.categoriesPerProject`
 * per project (422 `limit_reached`). The audit entries hold ids and counts, never a name or a text.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { DESIGN_REGISTRY_LIMITS, type CreateDesignCategoryBody, type DesignCategory, type UpdateDesignCategoryBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { refuseChangedSince } from '../changed-since.ts'
import { getProject, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface CategoryRow {
  id: string
  projectId: string
  name: string
  startingText: string
  documents: number
  createdAt: Date
  updatedAt: Date
}

const json = (r: CategoryRow): DesignCategory => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() })

const nameTaken = () => new ApiError('name_taken', 'The project already has a category of this name.')

/** The Markdown line endings a starting text is stored with (`\n`), its edges trimmed of blank lines. */
const textOf = (text: string) => text.replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').trimEnd()

/** A category of the organisation's project and its live documents, or null. */
export async function readCategory(tx: OrgTx, categoryId: string, opts: { forUpdate?: boolean } = {}): Promise<CategoryRow | null> {
  if (!UUID.test(categoryId)) return null
  const lock = opts.forUpdate ? tx.fragment`for update of c` : tx.fragment``
  const [row] = await tx.named('specs.design_categories.read')<CategoryRow>`
    select c.id, c.project_id as "projectId", c.name, c.starting_text as "startingText", c.created_at as "createdAt", c.updated_at as "updatedAt",
           (select count(*)::int from spec_documents d where d.org_id = c.org_id and d.design_category_id = c.id and d.deleted_at is null) as documents
    from spec_design_categories c
    where c.org_id = ${tx.orgId} and c.id = ${categoryId}
    ${lock}`
  return row ?? null
}

/** The project's categories by name, each with its count of live documents. */
export async function listCategories(tx: OrgTx, projectId: string): Promise<DesignCategory[]> {
  const rows = await tx.named('specs.design_categories.list')<CategoryRow>`
    select c.id, c.project_id as "projectId", c.name, c.starting_text as "startingText", c.created_at as "createdAt", c.updated_at as "updatedAt",
           (select count(*)::int from spec_documents d where d.org_id = c.org_id and d.design_category_id = c.id and d.deleted_at is null) as documents
    from spec_design_categories c
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
    order by ${nameOrder(tx, tx.fragment`c.name`)}, c.id
    limit ${DESIGN_REGISTRY_LIMITS.categoriesPerProject}`
  return rows.map(json)
}

/** The id of the project's category of this name (in any case), or null: an imported category document's (repo-sync). */
export async function categoryIdByName(tx: OrgTx, projectId: string, name: string): Promise<string | null> {
  const [row] = await tx.named('specs.design_categories.by_name')<{ id: string }>`
    select id from spec_design_categories where org_id = ${tx.orgId} and project_id = ${projectId} and lower(name) = lower(${name.normalize('NFC')})`
  return row?.id ?? null
}

/** A category of the project for a new or changed document: 404 when the project has none of this id. */
export async function categoryForDocument(tx: OrgTx, projectId: string, categoryId: string): Promise<{ id: string; name: string; startingText: string }> {
  const row = await readCategory(tx, categoryId)
  if (!row || row.projectId !== projectId) throw new ApiError('not_found', 'The project has no such design category.')
  return { id: row.id, name: row.name, startingText: row.startingText }
}

/** Add a category. 409 `name_taken`; 422 `limit_reached` past 50 in the project; 404 for a project that is gone. */
export async function createCategory(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: CreateDesignCategoryBody): Promise<DesignCategory> {
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
  const [count] = await tx.named('specs.design_categories.count')<{ n: number }>`
    select count(*)::int as n from spec_design_categories where org_id = ${tx.orgId} and project_id = ${projectId}`
  const max = DESIGN_REGISTRY_LIMITS.categoriesPerProject
  if ((count?.n ?? 0) >= max) throw new ApiError('limit_reached', `The limit design_categories_per_project (${max}) is reached.`, { details: { limit: 'design_categories_per_project', max } })
  const at = new Date(ctx.now())
  const id = Bun.randomUUIDv7()
  const name = body.name.normalize('NFC')
  const startingText = textOf(body.startingText ?? '')
  const [row] = await tx.named('specs.design_categories.insert')<{ id: string }>`
    insert into spec_design_categories (id, org_id, project_id, name, starting_text, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${name}, ${startingText}, ${actor.userId}, ${at}, ${at})
    on conflict do nothing
    returning id`
  if (!row) throw nameTaken()
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.design_category.created',
    objectType: 'spec_design_category',
    objectId: id,
    ...eventActor(actor),
    data: { project_id: projectId, starting_text_chars: [...startingText].length },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
  return json({ id, projectId, name, startingText, documents: 0, createdAt: at, updatedAt: at })
}

/**
 * Change a category's name or starting text. Documents made from it keep their text (the starting text is only where
 * a new one starts). 409 `name_taken`; 404 for a category that is gone.
 */
export async function updateCategory(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, categoryId: string, body: UpdateDesignCategoryBody): Promise<DesignCategory> {
  const row = await readCategory(tx, categoryId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const name = body.name !== undefined ? body.name.normalize('NFC') : row.name
  const startingText = body.startingText !== undefined ? textOf(body.startingText) : row.startingText
  const fields: Array<'name' | 'starting_text'> = []
  if (name !== row.name) fields.push('name')
  if (startingText !== row.startingText) fields.push('starting_text')
  if (fields.length === 0) return json(row)
  refuseChangedSince(body.expectedUpdatedAt, row.updatedAt)
  const at = new Date(ctx.now())
  try {
    await tx.named('specs.design_categories.update')`
      update spec_design_categories set name = ${name}, starting_text = ${startingText}, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${categoryId}`
  } catch (err) {
    // 23505: another category of the project has the name (in any case)
    if (sqlState(err) === '23505') throw nameTaken()
    throw err
  }
  await recordSpecsEvent(tx, ctx, {
    projectId: row.projectId,
    verb: 'specs.design_category.updated',
    objectType: 'spec_design_category',
    objectId: categoryId,
    ...eventActor(actor),
    data: { project_id: row.projectId, fields },
    meta: actor.meta,
  })
  await touchProject(tx, row.projectId, at)
  return json({ ...row, name, startingText, updatedAt: at })
}

/** Delete a category: its documents stay, without a category (see the file comment). 404 for one that is gone. */
export async function deleteCategory(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, categoryId: string): Promise<void> {
  const row = await readCategory(tx, categoryId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  await tx.named('specs.design_categories.delete')`delete from spec_design_categories where org_id = ${tx.orgId} and id = ${categoryId}`
  const at = new Date(ctx.now())
  await recordSpecsEvent(tx, ctx, {
    projectId: row.projectId,
    verb: 'specs.design_category.deleted',
    objectType: 'spec_design_category',
    objectId: categoryId,
    ...eventActor(actor),
    data: { project_id: row.projectId, documents: row.documents },
    objectName: row.name,
    meta: actor.meta,
  })
  await touchProject(tx, row.projectId, at)
}
