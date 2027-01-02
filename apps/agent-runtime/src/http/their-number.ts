/**
 * The number that a request has had before it came here: from the program that asks, from Studio, or from what stands in front of the Runtime. The log
 * has it beside our own one, so that whoever finds the request over there finds it here too (docs/agents/log.md#from-a-number-to-the-line).
 *
 * Anybody can send such a header, and somebody can write a name or a secret into it. So only what is a number is taken: the digits 0 to 9 and a to f, and
 * nothing else beside dashes.
 */
const NUMBER = /^(?=.{16,64}$)[0-9a-f]+(?:-[0-9a-f]+)*$/i
const NUMBERS_OF_A_REQUEST = ['x-request-id', 'x-correlation-id', 'request-id'] as const
/** https://www.w3.org/TR/trace-context/#traceparent-header */
const TRACE = /^[0-9a-f]{2}-(?!0{32})([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}/
/** https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-request-tracing.html */
const AMAZON = /(?:^|;)\s*(?:Root|Self)=(1-[0-9a-f]{8}-[0-9a-f]{24})\b/g

/** `theirs`: the number of this request over there. `trace`: that of everything that happens for one press or one job, in all programs. */
export function theirNumbers(headers: Headers): { theirs?: string; trace?: string } {
  const given = NUMBERS_OF_A_REQUEST.map((name) => headers.get(name)).find((one): one is string => one !== null && NUMBER.test(one))
  // the load balancer adds its own one behind the one that came
  const theirs = given ?? [...(headers.get('x-amzn-trace-id') ?? '').matchAll(AMAZON)].at(-1)?.[1]
  const trace = TRACE.exec(headers.get('traceparent') ?? '')?.[1]
  return { ...(theirs !== undefined && { theirs }), ...(trace !== undefined && { trace }) }
}
