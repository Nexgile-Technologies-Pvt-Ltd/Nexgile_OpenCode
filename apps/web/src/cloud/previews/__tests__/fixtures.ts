import type { Preview, PreviewApp } from '@nexgile/platform-client'

export const preview = (over: Partial<Preview> = {}): Preview => ({
  id: '01a2c96f-0000-7000-8000-000000000001', workspaceId: '01a2c96f-0000-7000-8000-0000000000aa', name: 'brave-otter-41', url: 'https://brave-otter-41.previews.test/', port: 5173,
  sessionId: 'chat-a', title: 'Voucher in the basket', branch: 'voucher', audience: 'org', people: [], namesVisitors: false, inPullRequest: false, createdBy: { userId: '01a2c96f-0000-7000-8000-0000000000b1', displayName: 'Mia Member' },
  createdAt: '2026-12-30T10:00:00.000Z', expiresAt: '2027-01-06T10:00:00.000Z', endedAt: null, endReason: null, revision: 1, ...over,
})
export const app = (port: number, sessionId: string | null = null, title: string | null = null): PreviewApp => ({ port, sessionId, title, command: 'bun run dev' })
