/** What is wrong with the settings of the network, or with a call that they do not allow. */
export class NetworkProblem extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message)
    this.name = 'NetworkProblem'
  }
}

/** The settings name the only hosts that may be called (`network.only`), and this is none of them. Nothing was sent. */
export class HostNotNamed extends NetworkProblem {
  /** As the code of a line that broke: whoever only names that one says this. */
  readonly code = 'host_refused'
  constructor(readonly host: string) {
    super('network.only', `${host} is no host that this Runtime may call`)
  }
}

/** The proxy itself said no, or nobody answers at its address. Nothing reached the system. */
export class ProxyProblem extends Error {
  /** As Bun calls a tunnel that the proxy does not open. */
  readonly code = 'ERR_PROXY_TUNNEL'
  constructor(
    /** `away`: there is no proxy at its address. Else what it answered. */
    readonly said: 'away' | number,
    readonly headers: Headers = new Headers(),
  ) {
    super(said === 'away' ? 'The proxy does not answer' : `The proxy answered in place of the system: ${said}`)
    this.name = 'ProxyProblem'
  }
}

/** For whoever reads why a call did not work. `system`: in the middle of a sentence, such as `the system "ledger"`. */
export const whyNotNamed = (system: string, host: string): string =>
  `${system} was not called, because ${host} is no host that this Runtime may call. Whoever looks after the Runtime can add it to "network.only" in its settings.`
