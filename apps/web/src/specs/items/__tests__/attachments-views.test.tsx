/**
 * SPC-17: a comment's attachments and the reply box's Attach (`comments/CommentAttachments.tsx`, `attach-files.ts`),
 * and a work item's Attachments section (`items/ItemAttachments.tsx`), rendered with `react-dom/server` and the real
 * English strings, and the attaching of files to a posted reply with a stand-in upload.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AttachmentSummary, SpecCommentThread } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { attachFilesToComment, ownLastComment, withAttachments } from '../../comments/attach-files'
import { AttachPicker, CommentAttachmentList, FILE_ACCEPT } from '../../comments/CommentAttachments'
import { ThreadView } from '../../comments/ThreadView'
import { ANA, BEN, comment, memoryDrafts, thread } from '../../comments/__tests__/fixtures'
import { DeleteFile, ItemAttachmentsView, type ItemAttachmentsViewProps } from '../../items/ItemAttachments'
import { AttachmentUploadError, type AttachmentUploadDeps } from '../../editor/attachments/upload'

const ORG = '11111111-1111-4111-8111-111111111111'
const noop = () => undefined

function attachment(id: string, name: string, contentType: string, extra: Partial<AttachmentSummary> = {}): AttachmentSummary {
  return {
    id,
    projectId: '22222222-2222-4222-8222-222222222222',
    targetType: 'comment',
    targetId: '33333333-3333-4333-8333-333333333333',
    documentId: '44444444-4444-4444-8444-444444444444',
    name,
    contentType,
    sizeBytes: 2048,
    status: 'ready',
    width: contentType.startsWith('image/') ? 640 : null,
    height: contentType.startsWith('image/') ? 480 : null,
    url: `/api/v1/orgs/${ORG}/attachments/${id}`,
    createdBy: ANA,
    createdByName: 'Ana Author',
    createdAt: '2026-12-03T10:00:00.000Z',
    ...extra,
  }
}

const shot = attachment('a1111111-1111-4111-8111-111111111111', 'login.png', 'image/png')
const second = attachment('a2222222-2222-4222-8222-222222222222', 'error.png', 'image/png')
const log = attachment('a3333333-3333-4333-8333-333333333333', 'server.log', 'text/plain', { sizeBytes: 5000 })

describe('a comment with attachments', () => {
  test('AC4: images as thumbnails with their names as alt text, files as download links with their size', () => {
    const html = render(createElement(CommentAttachmentList, { attachments: [shot, second, log] }))
    expect(html.match(/<img /g)).toHaveLength(2)
    expect(html).toContain(`src="${shot.url}"`)
    expect(html).toContain('alt="login.png"')
    expect(html).toContain('loading="lazy"')
    // the address of an attachment is a download: a link on an image would save it and leave an empty tab
    expect(html).not.toContain(`href="${shot.url}"`)
    expect(html).toMatch(/<button type="button"[^>]*aria-label="Open login.png"/)
    expect(html).toContain(`href="${log.url}"`)
    expect(html).toContain('aria-label="Download server.log"')
    expect(textOf(html)).toContain('5 KB')
    expect(render(createElement(CommentAttachmentList, { attachments: [] }))).toBe('')
  })

  test('the thread shows each comment’s attachments and the reply box has Attach', () => {
    const t1 = thread({ comments: [comment({ id: 'c1', authorUserId: BEN, attachments: [shot, log] })] } as Partial<SpecCommentThread>)
    const html = render(
      createElement(ThreadView, {
        thread: t1,
        userId: ANA,
        now: Date.parse('2026-12-03T12:00:00.000Z'),
        canComment: true,
        canModerate: false,
        placed: true,
        people: [],
        drafts: memoryDrafts(),
        busy: false,
        error: null,
        copied: false,
        onReply: async () => true,
        onEdit: async () => true,
        onDelete: noop,
        onResolve: noop,
        onReopen: noop,
        onCopyLink: noop,
        onShow: noop,
        onClose: noop,
        onRetry: noop,
      }),
    )
    expect(html).toContain('data-comment-attachments')
    expect(html).toContain(`src="${shot.url}"`)
    expect(html).toContain('data-comment-attach-button')
    expect(html).toContain(`accept="${FILE_ACCEPT}"`)
  })

  test('the picker names each picked file with Remove, and stops at 5', () => {
    const files = ['a.png', 'b.log'].map((name) => new File(['x'], name))
    const html = render(createElement(AttachPicker, { files, onChange: noop }))
    expect(html).toContain('aria-label="Remove a.png"')
    expect(html).toContain('aria-label="Remove b.log"')
    const full = render(createElement(AttachPicker, { files: Array.from({ length: 5 }, (_, i) => new File(['x'], `${i}.png`)), onChange: noop }))
    expect(full).toMatch(/<button[^>]*disabled=""[^>]*data-comment-attach-button/)
    expect(textOf(full)).toContain('A comment can have at most 5 files')
  })
})

describe('attaching files to a posted reply', () => {
  test('one after the other to the comment; the ones that fail are returned with their reason', async () => {
    const targets: string[] = []
    const upload = (async (_deps: AttachmentUploadDeps, target: { targetType: string; targetId: string }, file: { name: string }) => {
      targets.push(`${target.targetType}:${target.targetId}:${file.name}`)
      if (file.name === 'big.png') throw new AttachmentUploadError('tooLarge')
      return file.name === 'login.png' ? shot : second
    }) as unknown as Parameters<typeof attachFilesToComment>[3]
    const files = ['login.png', 'big.png', 'error.png'].map((name) => new File(['x'], name, { type: 'image/png' }))
    const result = await attachFilesToComment({ client: { call: (async () => undefined) as never } }, { orgId: ORG, projectId: 'p', commentId: 'c9' }, files, upload)
    expect(targets).toEqual(['comment:c9:login.png', 'comment:c9:big.png', 'comment:c9:error.png'])
    expect(result.ready.map((a) => a.name)).toEqual(['login.png', 'error.png'])
    expect(result.failed.map((f) => [f.file.name, f.error.reason])).toEqual([['big.png', 'tooLarge']])
  })

  test('the reply is the person’s last comment; its attachments are added once', () => {
    const t1 = thread({ comments: [comment({ id: 'c1', authorUserId: ANA }), comment({ id: 'c2', authorUserId: BEN }), comment({ id: 'c3', authorUserId: ANA })] } as Partial<SpecCommentThread>)
    expect(ownLastComment(t1, ANA)).toBe('c3')
    expect(ownLastComment(t1, 'nobody')).toBeNull()
    const once = withAttachments(t1, 'c3', [shot])
    const twice = withAttachments(once, 'c3', [shot, second])
    expect(twice.comments.find((c) => c.id === 'c3')!.attachments.map((a) => a.id)).toEqual([shot.id, second.id])
    expect(twice.comments.find((c) => c.id === 'c1')!.attachments).toEqual([])
  })
})

function itemSection(extra: Partial<ItemAttachmentsViewProps> = {}): string {
  return render(
    createElement(ItemAttachmentsView, {
      items: [log],
      loadFailed: false,
      uploads: [],
      canWrite: true,
      busy: false,
      problem: null,
      onPick: noop,
      onRetryUpload: noop,
      onRemoveUpload: noop,
      onDelete: noop,
      onReload: noop,
      ...extra,
    }),
  )
}

describe("a work item's Attachments", () => {
  test('AC5: each file downloads from its link, with its size and who attached it; Attach file and Delete for writers', () => {
    const html = itemSection()
    const text = textOf(html)
    expect(text).toContain('Attachments')
    expect(html).toContain(`href="${log.url}"`)
    expect(text).toContain('server.log')
    expect(text).toContain('5 KB')
    expect(text).toContain('Ana Author')
    expect(html).toContain('aria-label="Delete server.log"')
    expect(html).toContain('data-item-attach=""')
  })

  test('Delete asks first and says that the file cannot be brought back (#1865)', () => {
    const ask = render(<DeleteFile name="server.log" busy={false} onDelete={() => {}} asks />)
    expect(textOf(ask)).toBe('Delete server.log? This cannot be undone. Cancel Delete it')
    expect(ask).toContain('role="group" aria-label="Delete server.log? This cannot be undone."')
    expect(render(<DeleteFile name="server.log" busy={false} onDelete={() => {}} />)).not.toContain('data-item-attachment-delete-confirm')
  })

  test('a reader sees the files without Attach file or Delete', () => {
    const html = itemSection({ canWrite: false })
    expect(html).not.toContain('data-item-attach=""')
    expect(html).not.toContain('data-item-attachment-delete')
    expect(html).toContain(`href="${log.url}"`)
  })

  test('uploads show their progress, then their failure with Retry and Remove', () => {
    const html = itemSection({
      items: [],
      uploads: [
        { id: 'u1', name: 'trace.log', state: { phase: 'uploading', percent: 40 } },
        { id: 'u2', name: 'big.pdf', state: { phase: 'failed', reason: 'tooLarge', retryable: false } },
        { id: 'u3', name: 'net.log', state: { phase: 'failed', reason: 'uploadFailed', retryable: true } },
        { id: 'u4', name: 'checked.log', state: { phase: 'checking' } },
      ],
    })
    const text = textOf(html)
    expect(text).toContain('40%')
    expect(text).toContain('This file is larger than 10 MB.')
    expect(text).toContain('Upload failed')
    expect(text).toContain('Checking')
    expect(html.match(/data-item-upload-retry/g)).toHaveLength(1)
    expect(html.match(/data-item-upload-remove/g)).toHaveLength(2)
  })

  test('empty, loading and a failed load', () => {
    expect(textOf(itemSection({ items: [] }))).toContain('None')
    expect(textOf(itemSection({ items: null }))).toContain('Loading attachments')
    expect(textOf(itemSection({ loadFailed: true }))).toContain('Attachments could not be loaded.')
  })
})
