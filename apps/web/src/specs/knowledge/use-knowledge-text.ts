/** TRC-6: a knowledge file and its text in one version, read part by part. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { KNOWLEDGE_TEXT_PARTS, type KnowledgeText } from '@nexgile/platform-client/schemas/knowledge-text'
import type { KnowledgeFileDetail, PlatformClient } from '@nexgile/platform-client'
import type { KnowledgePlace } from '../paths'

export type FileTextState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; detail: KnowledgeFileDetail; text: KnowledgeText }

export type TextLoading = 'earlier' | 'later' | 'jump' | null

/** `parts` with those of another answer, in the text's order. */
export function joinParts(a: KnowledgeText['parts'], b: KnowledgeText['parts']): KnowledgeText['parts'] {
  return [...new Map([...a, ...b].map((p) => [p.part, p])).values()].sort((x, y) => x.part - y.part)
}

/** `known`: the page has the file already, and only its text is read (KNW-1). */
export function useKnowledgeText(client: Pick<PlatformClient, 'call'>, orgId: string, fileId: string, { version, passage }: KnowledgePlace, known: KnowledgeFileDetail | null = null) {
  const [state, setState] = useState<FileTextState>({ status: 'loading' })
  const [loading, setLoading] = useState<TextLoading>(null)
  const [problem, setProblem] = useState<unknown>(null)
  const [target, setTarget] = useState<{ part: number; round: number } | null>(null)
  const round = useRef(0)
  const has = useRef(known)
  has.current = known

  const load = useCallback(async () => {
    const mine = ++round.current
    setState({ status: 'loading' })
    setLoading(null)
    setProblem(null)
    try {
      const params = { orgId, fileId }
      const query = { ...(version ? { version } : {}), ...(passage ? { passage } : {}) }
      const [detail, text] = await Promise.all([has.current ?? client.call('specs.knowledge.get', { params }), client.call('specs.knowledge.text', { params, query })])
      if (mine !== round.current) return
      setState({ status: 'ready', detail, text })
      setTarget(text.passage?.start ? { part: text.passage.start.part, round: 0 } : null)
    } catch (error) {
      if (mine === round.current) setState({ status: 'error', error })
    }
  }, [client, orgId, fileId, version, passage])
  useEffect(() => {
    void load()
  }, [load])

  const text = state.status === 'ready' ? state.text : null
  /** Reads the parts from `from` on; `isJump`: they take the place of those that are shown. */
  async function more(from: number, kind: Exclude<TextLoading, null>): Promise<void> {
    if (!text || loading) return
    const mine = round.current
    setLoading(kind)
    setProblem(null)
    try {
      const next = await client.call('specs.knowledge.text', { params: { orgId, fileId }, query: { version: text.version, from } })
      if (mine !== round.current) return
      // the file was read anew meanwhile: the parts of two texts are never mixed
      if (next.version !== text.version || next.total !== text.total) return void load()
      setState((s) => (s.status === 'ready' ? { ...s, text: { ...s.text, parts: kind === 'jump' ? next.parts : joinParts(s.text.parts, next.parts) } } : s))
      if (kind === 'jump') setTarget((was) => ({ part: from, round: (was?.round ?? 0) + 1 }))
    } catch (error) {
      if (mine === round.current) setProblem(error)
    } finally {
      if (mine === round.current) setLoading(null)
    }
  }
  const parts = text?.parts ?? []
  return {
    state,
    loading,
    /** Why more of the text could not be read. */
    problem,
    target,
    reload: load,
    earlier: () => more(Math.max(0, (parts[0]?.part ?? 0) - KNOWLEDGE_TEXT_PARTS), 'earlier'),
    later: () => more((parts.at(-1)?.part ?? -1) + 1, 'later'),
    jump: (part: number) => (parts.some((p) => p.part === part) ? setTarget((was) => ({ part, round: (was?.round ?? 0) + 1 })) : void more(part, 'jump')),
  }
}
