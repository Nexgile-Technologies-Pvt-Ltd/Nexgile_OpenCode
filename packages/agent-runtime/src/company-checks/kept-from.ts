/** A server that checks texts is a system too: it gets no text of a class such as PROTECTED that may not go there (GRD-3). For that text it counts as one that will never answer, and the area says what follows. */
import type { OutsideCheck } from '../content-checks/index.ts'
import type { WhyNotTo } from '../contracts/index.ts'

export const keptFrom = (check: OutsideCheck, id: string, whyNotTo: WhyNotTo | undefined): OutsideCheck =>
  whyNotTo === undefined ? check : {
    ...check,
    async check(request) {
      const why = await whyNotTo(request.areaId, request.of ?? {}, id)
      return why === null ? check.check(request) : { isPartial: true, notDone: { reason: why, isForGood: true } }
    },
  }
