/**
 * MCH-9 (#2334): from which machine a request of a runner came. A request that came through a machine's connection (./inward.ts) is marked here, in this process
 * and never by a header, which anybody could write.
 *
 * The runner's authenticator asks it (runners/control.ts): the credential of a workspace on a customer's machine opens the platform only through the
 * connection of that machine, and what comes through it opens nothing else. So a token that was taken off a machine is worth nothing anywhere else, and a machine
 * cannot use the token of another one's workspace.
 */
const from = new WeakMap<Request, string>()

export const markFromMachine = (request: Request, machineId: string): void => void from.set(request, machineId)

/** The machine through whose connection this request came; null: it came another way. */
export const machineOfRequest = (request: Request): string | null => from.get(request) ?? null
