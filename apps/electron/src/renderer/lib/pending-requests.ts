/**
 * The cards a session waits on (permission and credential requests), queued per session.
 *
 * A card leaves its queue by its own id. Answering one used to drop the queue's FIRST card
 * instead, after the server's "answered" event had already dropped the answered one: with
 * three approvals queued (three files written at once), answering the first removed the
 * second too, and the run waited on a card nobody could see.
 */
export function withoutRequest<T extends { requestId: string }>(
  queues: Map<string, T[]>,
  sessionId: string,
  requestId: string,
): Map<string, T[]> {
  const queue = queues.get(sessionId)
  if (!queue?.some(request => request.requestId === requestId)) return queues
  const next = new Map(queues)
  const rest = queue.filter(request => request.requestId !== requestId)
  if (rest.length === 0) next.delete(sessionId)
  else next.set(sessionId, rest)
  return next
}
