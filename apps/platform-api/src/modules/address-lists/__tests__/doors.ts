/**
 * CTL-4 (#2384): each way into the platform that `authorize()` does not guard by itself, and what it does about the list of addresses of an
 * organisation. A route of an organisation is in no need of a line here: `doors.integration.ts` calls each one from another address. A new route, socket
 * or direct decision without a line makes `doors.test.ts` fail: read docs/cloud/allowed-addresses.md, then add it with the reason, or ask
 * `deps.addressLists` in it.
 */

/** Asks the list itself; the tests are in `person-pages.integration.ts`, `previews.integration.ts` and `address-lists.integration.ts`. */
const ASKS = 'asks the list itself'
/** Goes through `authorize()` with the caller of the request. */
const AUTHORIZED = 'goes through authorize() for the organisation it finds'

const ACCOUNT = 'the account of the person, which is no organisation\'s: names of organisations at most'
const JOINING = 'joining or making an organisation: its name and whom it is from, to somebody who has the link or the address'
const OPERATOR = 'the people who run the product, for all organisations'
const SIGN_IN = 'signing in to the account; what the organisation has opens only after its own routes let the person in'
const BEGUN = 'ends what the same person began, which was refused from another address; it answers whether it worked, and nothing of the organisation'
const PUBLIC = 'for everybody, without a sign-in'
const SIGNED = 'a program that proves itself with a signature or a secret of its own'
const MACHINE = 'a machine of ours, or one of the organisation that is paired, with a key of its own'
const APPS = 'the sign-in of an app; what it then asks for is refused as everybody\'s requests are'

export const OTHER_ROUTES: Record<string, string> = {
  // a person
  'guest.invitations.lookup': JOINING, 'guest.invitations.accept': JOINING, 'invitations.lookup': JOINING, 'invitations.accept': JOINING, 'invitations.sender': JOINING,
  'me.company.get': JOINING, 'me.company.join': JOINING, 'me.company.ask': JOINING, 'orgs.create': JOINING, 'me.personalSpace.create': JOINING,
  'setupHandovers.lookup': JOINING, 'setupHandovers.accept': JOINING, 'setupHandovers.mine': ACCOUNT, 'setupHandovers.finish': ASKS,
  'guest.orgs': ASKS, 'orgs.list': ACCOUNT,
  'auth.signOut': ACCOUNT, 'me.get': ACCOUNT, 'me.update': ACCOUNT, 'me.delete': ACCOUNT, 'me.broken_page': ACCOUNT, 'me.sessions.list': ACCOUNT, 'me.sessions.revoke': ACCOUNT, 'me.sessions.revokeOthers': ACCOUNT, 'me.currentOrg.set': ACCOUNT,
  'me.apiTokens.list': ACCOUNT, 'me.gitIdentities.link': ACCOUNT, 'me.gitIdentities.unlink': ACCOUNT, 'me.gitIdentities.list': ASKS, 'me.gitAccounts.link': ASKS, 'me.gitAccounts.unlink': ASKS, 'me.gitSigning.add': ASKS, 'me.gitSigning.update': ASKS, 'me.gitSigning.remove': ASKS,
  'git.callback': `${BEGUN}; an installation of the GitHub App ${AUTHORIZED}`, 'git.peopleCallback': BEGUN, 'sourceSignIns.callback': BEGUN, 'chatPrograms.installed': BEGUN, 'specs.systems.callback': BEGUN,
  'me.sourceSignIns.list': ASKS, 'me.sourceSignIns.begin': ASKS, 'me.sourceSignIns.end': ASKS,
  'me.objects.downloadUrl': ASKS, 'me.export.get': ASKS, 'me.export.create': ACCOUNT, 'me.export.list': ACCOUNT,
  'previews.open': AUTHORIZED, 'previews.unlock': ASKS, 'specs.cloudRuns.find': ASKS, 'me.tryPlace.find': ASKS,
  'me.notifications.list': ASKS, 'me.notifications.unreadCount': ASKS, 'me.notifications.read': ASKS, 'me.notifications.archive': ASKS, 'me.notifications.stream': ASKS,
  'me.notificationPreferences.get': ACCOUNT, 'me.notificationPreferences.put': ACCOUNT, 'me.notificationPreferences.reset': ACCOUNT, 'me.notificationPreferences.emailAgain': ACCOUNT,
  'me.push.get': ACCOUNT, 'me.push.settings.set': ACCOUNT, 'me.push.devices.add': ACCOUNT, 'me.push.devices.end': ACCOUNT, 'me.push.devices.try': ACCOUNT, 'push.arrived': SIGNED,
  'me.waysBack.send': ASKS, 'me.waysBack.use': ASKS,
  'flags.me': ACCOUNT, 'legal.required': ACCOUNT, 'legal.accept': ACCOUNT,
  'me.oauthGrants.list': ACCOUNT, 'me.oauthGrants.revoke': ACCOUNT, 'oauth.requests.get': APPS, 'oauth.requests.decide': APPS, 'oauth.device.open': APPS,
  // who runs the product
  'me.given.list': OPERATOR, 'me.given.get': OPERATOR, 'me.given.compare': OPERATOR, 'me.given.decide': OPERATOR, 'me.given.takeDown': OPERATOR, 'me.given.answer': OPERATOR,
  'me.hosted.list': OPERATOR, 'me.hosted.get': OPERATOR, 'me.hosted.explain': OPERATOR, 'me.hosted.announce': OPERATOR, 'me.hosted.withdraw': OPERATOR, 'me.hosted.doors': OPERATOR, 'me.hosted.look': OPERATOR,
  'me.trials.list': OPERATOR, 'me.trials.longer': OPERATOR, 'me.trials.stop': OPERATOR, 'ops.launchStatus': OPERATOR,
  'me.connectionTries.list': OPERATOR, 'me.connectionTries.get': OPERATOR, 'me.connectionTries.start': AUTHORIZED, 'me.connectionTries.check': AUTHORIZED, 'me.connectionTries.end': OPERATOR, 'me.connectionTries.switch': OPERATOR,
  // signing in
  'auth.signIn': SIGN_IN, 'auth.callback': SIGN_IN, 'auth.methods': SIGN_IN, 'auth.email.start': SIGN_IN, 'auth.email.verify': SIGN_IN, 'sso.auth.discover': SIGN_IN, 'sso.auth.start': SIGN_IN, 'sso.auth.samlMetadata': SIGN_IN,
  'sso.auth.oidcCallback': `${SIGN_IN}: from another address it ends on the organisation's page, which says so`, 'sso.auth.samlAcs': SIGN_IN, 'sso.auth.samlContinue': `${SIGN_IN}: as sso.auth.oidcCallback`,
  'oauth.serverMetadata': APPS, 'oauth.resourceMetadataMcp': APPS, 'oauth.resourceMetadataApi': APPS, 'oauth.resourceMetadataGateway': APPS, 'oauth.register': APPS, 'oauth.authorize': APPS, 'oauth.token': APPS, 'oauth.revoke': APPS, 'oauth.deviceAuthorization': APPS,
  // everybody
  'health.live': PUBLIC, 'health.ready': PUBLIC, 'openapi.get': PUBLIC, 'keys.jwks': PUBLIC, 'waitlist.join': PUBLIC,
  'legal.subprocessors.subscribe': PUBLIC, 'legal.subprocessors.confirm': PUBLIC, 'legal.subprocessors.unsubscribe': PUBLIC, 'notifications.unsubscribe': SIGNED, 'notifications.unsubscribe.describe': SIGNED,
  'machines.release': PUBLIC, 'machines.program': PUBLIC, 'machines.line': PUBLIC,
  // a published creation: for a person of the organisation the service asks as everywhere, and a stranger with the link is asked too (`requireStranger`)
  'publications.open': ASKS, 'publications.page': ASKS, 'publications.rows': ASKS, 'publications.write': ASKS, 'publications.ask': ASKS,
  'publications.linkOpen': ASKS, 'publications.linkPage': ASKS, 'publications.linkRows': ASKS, 'publications.linkWrite': ASKS,
  // what a customer's cloud reads to check a token of the platform: public keys and where they are
  'identity.configuration': PUBLIC, 'identity.keys': PUBLIC,
  // the feedback of the organisation's own customers, who are nowhere near it; the pictures of a film that a Git host shows in a pull request, by an address nobody can guess
  'specs.feedback.send': PUBLIC, 'specs.feedback.sendFile': PUBLIC, 'specs.feedback.alarm': SIGNED, 'specs.feedback.publicForm': PUBLIC, 'specs.feedback.publicSubmit': PUBLIC, 'specs.cloudRuns.publicPicture': SIGNED,
  // programs
  'specs.codeImports.git.refs': SIGNED, 'specs.codeImports.git.fetch': SIGNED, 'starts.receive': SIGNED, 'billing.webhook': SIGNED,
  'webhooks.github': SIGNED, 'webhooks.gitlab': SIGNED, 'webhooks.azure_devops': SIGNED, 'webhooks.bitbucket': SIGNED, 'webhooks.figma': SIGNED, 'webhooks.jira': SIGNED, 'webhooks.azure_boards': SIGNED, 'webhooks.github_issues': SIGNED,
  'webhooks.linear': SIGNED, 'chatPrograms.hear': SIGNED,
  'webhooks.gitlab_issues': SIGNED, 'webhooks.mail': SIGNED, 'webhooks.slack': SIGNED, 'webhooks.teams': SIGNED,
  // each tool asks for its organisation
  'mcp.post': ASKS, 'threads.places': ASKS, 'companyMap.places': ASKS,
  // machines
  'machines.pair': MACHINE, 'relay.pair': MACHINE, 'studioLink.pair': MACHINE,
}
/** Whole families, whose every route needs the machine's key. */
export const MACHINES = { auth: 'runner', prefixes: ['relay.', 'studioLink.'], why: MACHINE }

/** The socket of a document takes a ticket, which a route of the organisation gives, and looks at the address again itself. */
export const SOCKET_ROUTES: Record<string, string> = { 'specs.collab.socket': ASKS, 'workspaces.rpc': AUTHORIZED }

/** What a WebSocket is registered with (main.ts), and what it does. */
export const SOCKETS: Record<string, string> = {
  'gw.route': `${AUTHORIZED}, and looks again while it is open`,
  'previewSocketRoute(previews)': ASKS,
  'relayTunnelRoute(deps)': MACHINE,
  'runnerTunnelRoute(deps)': MACHINE,
  'deps.ownMachines.doors.route': MACHINE,
  'deps.computers.lines.route': `${ASKS} when a computer comes and every ten seconds (computers.integration.ts)`,
  'deps.tunnels.lines.route': `${ASKS} when a line is opened and every three seconds (tunnels.integration.ts)`,
}

/** Who asks `decide()` or its sisters without the authorizer of the service, which knows the lists. */
export const DECISIONS: Record<string, string> = {
  'src/authz/authorize.ts': 'the authorizer itself',
  'src/mcp/tools/lookup.ts': 'gives the lists to it',
  'src/mcp/company-map/access.ts': 'gives the lists to it',
  'src/mcp/cowork/access.ts': 'gives the lists to it',
  'src/cowork/threads/api/places.ts': 'gives the lists to it, for each organisation of the caller',
  'src/company-map/ask/places.ts': 'the same',
  'src/specs/authz.ts': 'for a person whom the platform asks about, or after the gate of the organisation let the caller in',
  'src/drift/differences/routes.ts': 'what the caller, whom the route let in, may do besides',
  'src/feedback/routes.ts': 'whether the caller, whom the route let in, may do one thing more',
}
