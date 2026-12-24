/**
 * `propose_wireframe` (UX-1): the chat agent's clickable wireframe of a requirement. The agent writes one self-contained
 * HTML page; the server checks it as an HTML prototype's upload is checked (EDT-3: UTF-8 text, the secret scan) and
 * refuses a page that loads anything from the network or calls it (`htmlNetworkReaches`: the frame would block it, so
 * the agent is told to inline it), stores it as an attachment of the document (PLT-17's `putFromServer`, counted toward
 * the organisation's storage and the document's 200 files), and proposes an embed block after the quoted block as a
 * whole-block suggestion of the chat's agent (SPC-15's `createBlockSuggestion`, SPC-04's limits and record). The person
 * accepts it in the editor; until then the document does not change.
 *
 * A change asked in the same chat (`wireframe`: any version's attachment id) is the next version of the same wireframe:
 * a new attachment (the earlier ones are kept, `wireframe_id` and `wireframe_version`, migration 0142), and a suggestion
 * that replaces the wireframe's embed with the new one, so accepting it updates the embed. While the earlier version's
 * embed still waits to be accepted, the next one is refused (`needs_person`): the person decides on it first. An embed
 * no longer in the document is proposed again after `quote`.
 *
 * Only from an Ask the agent answer (chat-only), in the chat's project, with the token's `specs.document.suggest` (the
 * embed is a suggestion) and by a person whose role may edit the document (EDT-3: a prototype needs
 * `specs.document.edit`; the token itself never edits), within the turn's limits (AGT-2.3) and after the writing rules of the
 * document's kind were read (SSK-2.2). Kill switch `specs.agent_wireframes`. Nothing of the page goes into a log line.
 */
import { ATTACHMENT_HTML_TYPE, ATTACHMENT_LIMITS, attachmentUrl, parseAttachmentUrl, WIREFRAME_LIMITS } from '@nexgile/platform-client'
import { embedLine, findQuoteInDoc, N } from '@nexgile/spec-editor'
import { skillRuleActionOfKind } from '@nexgile/spec-model/skills'
import { ApiError } from '../../http/errors.ts'
import { htmlNetworkReaches, inspectAttachment } from '../../specs/attachment-inspect.ts'
import { SpecsForbidden } from '../../specs/authz.ts'
import { addServerWireframe, documentFileCount, wireframeOfAttachment, wireframeVersionsOf } from '../../specs/attachments.ts'
import { createBlockSuggestion, suggestionJson, type BlockSuggestionPlace } from '../../specs/suggestions.ts'
import { agentTurnOf, checkTurnWrite, withTurnWrite } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { checkTurnRules } from '../turn-rules.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, documentUrl, findOne, findVisibleDocument, inOrg, organisationsOf } from './lookup.ts'
import { quoteForms } from './quote-forms.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'

/** What the tool answers while `specs.agent_wireframes` is off. */
export const WIREFRAMES_OFF = 'Wireframes are turned off for now in this organisation: describe the screens and their states in your answer instead.'

/** The file name of a version: the label's letters (with their marks) and digits, joined by dashes, at most 150 of them. */
export function wireframeFileName(label: string, version: number): string {
  const base =
    Array.from(
      label
        .normalize('NFC')
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase(),
    )
      .slice(0, 150)
      .join('')
      .replace(/-+$/, '') || 'wireframe'
  return `${base}${version > 1 ? `-v${version}` : ''}.html`
}

/**
 * The checks of the page before anything is stored: at most `WIREFRAME_LIMITS.htmlBytes` of UTF-8, an HTML page, no
 * credential, nothing loaded from or sent to the network. Answers its bytes.
 */
export function checkWireframeHtml(html: string): Uint8Array {
  const bytes = new TextEncoder().encode(html)
  if (bytes.length > WIREFRAME_LIMITS.htmlBytes) {
    throw new McpToolFailure('too_large', `html: the page has ${Math.ceil(bytes.length / 1024).toLocaleString('en')} KB; a wireframe has at most ${WIREFRAME_LIMITS.htmlBytes / 1024 / 1024} MB. Draw fewer screens, or simpler ones.`)
  }
  if (!/<(?:!doctype|html|body|div|main|section|form|button)\b/i.test(html)) throw new McpToolFailure('invalid_input', 'html: is not an HTML page: write the whole page, with its markup, CSS and script.')
  const verdict = inspectAttachment(bytes, ATTACHMENT_HTML_TYPE)
  if (!verdict.ok) {
    if (verdict.reason === 'secret_in_attachment') throw new McpToolFailure('secret_found', 'html: the page looks like it holds a credential, so it was not stored: leave keys, tokens and passwords out of a wireframe.', { rule: verdict.rule })
    throw new McpToolFailure('invalid_input', 'html: is not a text page (UTF-8, without NUL characters).')
  }
  const reaches = htmlNetworkReaches(html)
  if (reaches.length > 0) {
    throw new McpToolFailure(
      'invalid_input',
      `html: the page loads from or calls the network (${reaches.join(', ')}), which the wireframe's frame blocks: put the CSS, the script and any picture inside the page (inline, or as data: addresses) and fake the answers it would ask for.`,
      { reaches },
    )
  }
  return bytes
}

/** Where the suggestion goes, or why it cannot: the reason is the caller's to answer. */
type Placement = { reason: null } | { reason: 'pending'; version: number } | { reason: 'no_embed' } | { reason: 'quote'; count: number }

export const proposeWireframeTool = defineSpecsTool('propose_wireframe', async (deps, input, ctx) => {
  const turn = agentTurnOf(ctx)
  if (!turn) throw new McpToolFailure('forbidden', 'Wireframes belong to an answer of Ask the agent: only the chat can propose them.')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'propose_wireframe', `The document ${input.document}`, (tx) => findVisibleDocument(deps, tx, ctx.actor, input.document))
  const org = found.org
  const doc = found.hit
  if (!deps.app.flags.isEnabled('specs.agent_wireframes', { orgId: org.id, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', WIREFRAMES_OFF, { flag: 'specs.agent_wireframes' })
  }
  const bytes = checkWireframeHtml(input.html)
  const where = await inOrg(deps, ctx, org, 'propose_wireframe', async (tx) => {
    // the token's own right: the embed is a suggestion (specs:write never edits a document)
    const target = { projectId: doc.projectId, documentId: doc.id }
    // EDT-3: and a prototype is added by people who may edit the document (their role; a Commenter's suggestions take none)
    const { scopes: _tokenScopes, ...person } = ctx.actor
    try {
      await authorizeAction(deps, tx, ctx.actor, 'document.suggest', target)
      await authorizeAction(deps, tx, person, 'document.edit', target)
    } catch (err) {
      if (err instanceof SpecsForbidden) {
        throw new McpToolFailure('forbidden', 'Only people who may edit this document add a wireframe to it: describe the screens and their states in your answer instead.')
      }
      throw err
    }
    const rows = await tx.named('mcp.wireframe.document')<{ projectKey: string; specSlug: string | null }>`
      select p.key as "projectKey", s.slug as "specSlug"
      from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.id = ${doc.id}`
    const link = rows[0]
    if (!link) return null
    if (input.wireframe === undefined) return { link, wireframe: null }
    const wf = await wireframeOfAttachment(tx, doc.id, input.wireframe)
    if (!wf) throw new McpToolFailure('not_found', `wireframe: ${input.wireframe} is not a wireframe of this document; leave it out to propose a new one.`)
    const versions = await wireframeVersionsOf(tx, doc.id, wf.wireframeId)
    return { link, wireframe: { ...wf, versions } }
  })
  if (!where) throw new McpToolFailure('not_found', `The document ${input.document} was not found, or you cannot open it.`)
  await checkTurnWrite(deps, ctx, { orgId: org.id, projectId: doc.projectId })
  // SSK-2.2: an embed is a suggestion on the document, after the writing rules of its kind were read
  await checkTurnRules(deps, ctx, { orgId: org.id, projectId: doc.projectId, action: skillRuleActionOfKind(doc.kind) })
  if (where.wireframe && where.wireframe.latest >= WIREFRAME_LIMITS.versions) {
    throw new McpToolFailure('limit_reached', `This wireframe has ${WIREFRAME_LIMITS.versions} versions, the most it may have: propose a new wireframe (leave wireframe out) to go on.`, { limit: 'wireframe_versions', max: WIREFRAME_LIMITS.versions })
  }

  const write = { kind: 'suggestion' as const, documentId: doc.id }
  const made = await withTurnWrite(deps, ctx, write, async () => {
    const id = Bun.randomUUIDv7()
    const wireframeId = where.wireframe?.wireframeId ?? id
    const version = (where.wireframe?.latest ?? 0) + 1
    const name = wireframeFileName(input.label, version)
    let object: { id: string; sizeBytes: number; sha256: string | null }
    try {
      object = await deps.app.objects.putFromServer({ orgId: org.id, class: 'spec_attachment', fileName: name, contentType: ATTACHMENT_HTML_TYPE, body: bytes, createdBy: ctx.actor.userId, ownerRef: `spec_attachment:${id}` })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'quota_exceeded') throw new McpToolFailure('limit_reached', "The organisation's storage is full, so the wireframe was not stored: say so, and describe the screens in your answer.", { limit: 'storage_quota' })
      throw err
    }
    const drop = () => deps.app.db.withOrg(org.id, (tx) => deps.app.objects.delete(tx, org.id, object.id), { name: 'mcp.wireframe.drop' })
    const stored = await deps.app.db
      .withOrg(
        org.id,
        async (tx) => {
          // the document locked, so parallel uploads and versions count one after another
          const locked = await tx.named('mcp.wireframe.lock_document')<{ id: string }>`
            select d.id from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
            where d.id = ${doc.id} and d.org_id = ${tx.orgId} and d.deleted_at is null and s.deleted_at is null for update of d`
          if (locked.length === 0) throw new McpToolFailure('not_found', `The document ${input.document} was not found, or you cannot open it.`)
          if ((await documentFileCount(tx, doc.id)) >= ATTACHMENT_LIMITS.imagesPerDocument) {
            throw new McpToolFailure('limit_reached', `The document holds ${ATTACHMENT_LIMITS.imagesPerDocument} images, prototypes and videos, the most it may: a person removes some before a wireframe is added.`, { limit: 'images_per_document', max: ATTACHMENT_LIMITS.imagesPerDocument })
          }
          if (where.wireframe) {
            const now = await wireframeOfAttachment(tx, doc.id, where.wireframe.wireframeId)
            if (!now || now.latest !== where.wireframe.latest) throw new McpToolFailure('version_conflict', 'Another version of this wireframe was proposed meanwhile: read the document again, then propose the change.')
          }
          return addServerWireframe(
            tx,
            deps.app.auditSink,
            { id, projectId: doc.projectId, documentId: doc.id, name, sizeBytes: object.sizeBytes, sha256: object.sha256 ?? new Bun.CryptoHasher('sha256').update(bytes).digest('hex'), objectId: object.id, wireframeId, wireframeVersion: version },
            { userId: ctx.actor.userId, source: ctx.actor.source },
          )
        },
        { userId: ctx.actor.userId, name: 'mcp.wireframe.store' },
      )
      .catch(async (err: unknown) => {
        await drop().catch(() => {})
        throw err
      })
    const url = attachmentUrl(org.id, stored.id)
    const markdown = embedLine({ href: url, label: input.label })
    const earlier = new Set((where.wireframe?.versions ?? []).map((v) => v.id))
    const forms = input.quote ? quoteForms(input.quote) : []
    let placement: Placement = { reason: null }
    const place: BlockSuggestionPlace = (live) => {
      placement = { reason: null }
      // a change: the embed of the wireframe in the document, whichever version it shows
      if (where.wireframe) {
        // every embed of the wireframe: a pending one (its first version's, or a version whose replacement waits) holds the change
        const versionOf = new Map((where.wireframe.versions ?? []).map((v) => [v.id, v.version]))
        const embeds: Array<{ pos: number; size: number; pending: boolean; version: number }> = []
        live.forEach((block, offset) => {
          if (earlier.size === 0 || block.type.name !== N.specEmbed) return
          const ref = parseAttachmentUrl(String(block.attrs.href ?? ''))
          if (ref && ref.orgId === org.id && earlier.has(ref.attachmentId)) embeds.push({ pos: offset, size: block.nodeSize, pending: Boolean(block.attrs.suggestion), version: versionOf.get(ref.attachmentId) ?? version - 1 })
        })
        const waiting = embeds.filter((e) => e.pending)
        if (waiting.length > 0) {
          placement = { reason: 'pending', version: Math.max(...waiting.map((e) => e.version)) }
          return null
        }
        const e = embeds[0]
        if (e) return { from: e.pos, to: e.pos + e.size, markdown }
        if (forms.length === 0) {
          placement = { reason: 'no_embed' }
          return null
        }
      }
      // a new embed: after the top-level block that holds the quote (the quote as written, or without its Markdown marks)
      let most = 0
      for (const form of forms) {
        const q = form.quote
        const hit = findQuoteInDoc(live, { exact: q.exact, prefix: q.prefix ?? '', suffix: q.suffix ?? '' })
        if (hit.count === 1 && hit.from !== undefined) {
          const $from = live.resolve(hit.from)
          return { from: $from.depth >= 1 ? $from.after(1) : hit.from, to: $from.depth >= 1 ? $from.after(1) : hit.from, markdown }
        }
        most = Math.max(most, hit.count)
      }
      placement = { reason: 'quote', count: most }
      return null
    }
    const out = await createBlockSuggestion(suggestionsEnvOf(deps), changeActorOf(ctx), org.id, doc.id, { place, note: input.note }).catch(async (err: unknown) => {
      await removeStored(deps, org.id, stored.id, object.id)
      throw err
    })
    if ('skipped' in out) {
      await removeStored(deps, org.id, stored.id, object.id)
      const p = placement as Placement
      if (p.reason === 'pending') {
        throw new McpToolFailure('needs_person', `Version ${p.version} of this wireframe still waits for the person to accept or reject its embed: ask them to decide on it, then propose the change.`)
      }
      if (p.reason === 'no_embed') throw new McpToolFailure('anchor_not_found', 'The embed of this wireframe is no longer in the document: give quote, the text of the block the new version goes after.')
      if (p.reason === 'quote') {
        if (p.count > 1) throw new McpToolFailure('anchor_ambiguous', `The quoted text occurs ${p.count} times in the document: add prefix or suffix so it is found once.`, { count: p.count })
        throw new McpToolFailure('anchor_not_found', 'The quoted text is not in the document: quote a block of it exactly, such as the last acceptance criterion of the requirement.')
      }
      throw new McpToolFailure('invalid_input', 'The embed cannot go there: quote a paragraph, a list or a heading at the top of the document, outside a table.')
    }
    return { stored, version, wireframeId, url, row: out.row }
  })
  const s = suggestionJson(made.row)
  const suggestionUrl = `${documentUrl(deps, org.slug, where.link.projectKey, where.link.specSlug, doc.kind, doc.id, where.link.name)}?suggestion=${s.id}`
  return {
    result: { wireframe: { id: made.wireframeId, version: made.version, attachment: { id: made.stored.id, url: made.url } }, suggestion: { id: s.id, status: s.status, url: suggestionUrl } },
    text: `Proposed version ${made.version} of the wireframe as an embed in the ${doc.kind} document; it waits for a person to accept it: ${suggestionUrl}`,
  }
})

/** A version whose suggestion was not written: its row and its file go (nothing points at it). */
async function removeStored(deps: Parameters<typeof suggestionsEnvOf>[0], orgId: string, attachmentId: string, objectId: string): Promise<void> {
  await deps.app.db
    .withOrg(
      orgId,
      async (tx) => {
        await tx.named('mcp.wireframe.unstore')`delete from spec_attachments where id = ${attachmentId} and org_id = ${tx.orgId}`
        await deps.app.objects.delete(tx, orgId, objectId)
      },
      { name: 'mcp.wireframe.unstore' },
    )
    .catch(() => {})
}
