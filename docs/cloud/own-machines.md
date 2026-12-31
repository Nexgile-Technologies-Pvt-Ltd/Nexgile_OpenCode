# Machines of your own

Some code may not leave the network of a company, and some builds need a machine that only the company has. With the switch
`cloud.own_machines` an organisation connects machines of its own, on which its workspaces run. It is off by default, and off
everywhere until the steps that need a real machine and a real key for releases are done
([#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294)).

> **In building (MCH-9, [#2334](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2334)).** What stands below is
> there and tested. The program that runs the workspaces on a real machine, its updates and the page follow, and with them the parts of this
> guide about sizing, the network and removal.

## The connection

A program on the machine, `nexgile-machine`, opens one connection to our platform, over HTTPS and from inside. No port has to be
opened, and nothing reaches the machine from outside. Everything goes through this connection.

- **Pairing.** An Owner or Admin makes a key under **Settings**. It works once, for an hour. The program makes a key of its own, whose
  private half never leaves the machine, and shows the one-time key for a certificate.
- **The certificate** lasts 30 days. A connected program renews it by itself in the last ten days, for a new key. A machine that was
  away until its certificate ended needs a new one-time key, and keeps its name and its workspaces.
- **Two programs with one certificate.** The first one keeps the connection. The second one, for instance on a copy of the machine's disk,
  is refused, and the page says that there is a copy.
- **After a cut** the program connects again within two seconds of the network being back.
- **A removed machine** is refused at once, and so is every program that shows its certificate.

Every key, pairing, refusal, change and removal is in the [audit log](audit-log.md).

## Workspaces on a machine

Whoever makes a workspace chooses between our cloud and the machines of the organisation, never one of the machines: the one with the most
room gets it, and it stays there with its disk. Where an installation has no cloud, every workspace runs on the organisation's machines. A
person's own workspace of Cowork and the workspaces of agents of a project always run in our cloud.

- **The machine is away.** A running workspace goes on there and is reached again when the machine is back. One that starts waits
  for the machine, up to the time that every start has, and then says why it did not start. Stopping and deleting do not wait: what
  is left on the machine goes as soon as it is back.
- **The machine was removed.** Its workspaces cannot start any more and can only be deleted. We ask nothing of a removed machine: what is
  on its disk is its owner's.
- **The organisation is deleted.** Its workspaces and their disks are deleted on its machines too. The end of the organisation waits up to a
  week for a machine that is away; what is still on one after that, its owner removes there.
- **Backups.** The disks on a machine are not in our backups.

Over the API, `runsOn` of `POST /api/v1/orgs/{orgId}/workspaces` is `cloud` or `own_machines`, and `runsOn` of a workspace says whether its
machine `works`, is `away` or was `removed`; only owners and admins see which machine it is.
`GET /api/v1/orgs/{orgId}/workspace-places` says where a new workspace can run now, and why not.

## Who may do what

Owners and Admins see the machines, pair them, pause them and remove them. Everybody else sees only that a workspace runs on a machine of
the organisation, and whether it can be reached. A machine can be for **trusted people only**: then only the people that an Admin names, and
the Owners and Admins, have workspaces on it.

## Through a proxy

The program uses the proxy that its settings or the machine's environment name (`HTTPS_PROXY`), also one that asks for a name and a password,
and trusts the certificates of the company when its settings name a file with them.
