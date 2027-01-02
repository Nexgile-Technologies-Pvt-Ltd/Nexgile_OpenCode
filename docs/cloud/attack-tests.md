# Attack tests on a running app

A weakness that a search or a review finds in the code is only a *possible* way in. An **attack test** tries it against a
running system, as an attacker would, to show whether it can really be used. Because that is dangerous, an attack test
never touches a system that is not yours: the target is an address in a test environment, you prove that you own it, and
an owner accepts an agreement before anything runs.

Attack tests are part of Cowork's security work, beside the [list of findings](security-findings.md) and the
[searches of repositories](code-searches.md). They are behind the switch `cloud.attack_tests`, off until the owner turns
it on (together with `cloud.findings`); see [the list of switches](../runbooks/kill-switches.md#cloudattack_tests) and
the [feature-flags guide](feature-flags.md).

## In short

You open the page **Attack tests** from **Security**, or from the card on **Searches**, which shows the run at work with
**Stop now**.

1. **Add a target** — an address in a test environment, whose name ends in `.test` or in a domain that [this installation allows](#which-names-may-be-a-target). Cowork gives you a token.
2. **Prove you own it** — put the token where Cowork says (a file, or a DNS entry) and press **Verify**. Cowork looks
   again before every run, so a target that stops proving it is owned cannot be run against.
3. **Accept the agreement** — which addresses may be reached, on which days and hours, how many requests a second, which
   test accounts to sign in with, and whom to call. An owner accepts it with a **fresh sign-in**.
4. **Run** — pick which kinds of check to try and the money limit, and start. The run goes through a gateway of its own
   that lets only the agreed addresses through and holds the pace. **Stop now** closes it at once.
5. **Read the result** — each hole with the request that shows it, as a finding in the list when the target has a
   repository, a report for the people who decide, and every request the run made.

## Who may do what

| | Owner | Admin | Editor | Viewer |
|---|---|---|---|---|
| See targets, runs and reports | ✓ | ✓ | ✓ | ✓ |
| Stop a run | ✓ | ✓ | ✓ | |
| Add, verify and remove a target, choose its repository, start a run | ✓ | ✓ | | |
| Accept or change the agreement, with a fresh sign-in | ✓ | | | |

An API token can read and can stop a run. What lets an attack begin is done by a person who is signed in.

## The target and the proof

A target is an **address in a test environment**, such as `shop.acme.test`. Cowork refuses, and says why:

- a name with an ending that is [not allowed here](#which-names-may-be-a-target) (when it is added; `not_test_tld` where the ending was allowed once);
- a cloud's own metadata service (`cloud_metadata`), or any inner address — loopback, a private range, link-local
  (`internal_address`) — so a test can never reach into the platform or the cloud it runs on;
- an address whose proof is gone (`not_owned`) or now carries a different owner's token (`another_owner`).

Write the name of the host alone, without `https://`, a port or a path. An organisation has one target for each address.
With more than eight targets a field above the list finds one by its name.

**Remove the target** on its card takes away the target, its proof and its agreement after a question, and with them its runs, their
reports and the lists of their requests: download first what you want to keep. A run that is at work ends. What stands in the list of
findings stays there.

### Which names may be a target

A name under `.test` may always be one. `.test` is reserved for tests, and no public DNS knows such a name: it works only where the DNS
that the platform asks gives it an address, and not an inner one.

For a test system with a name of the internet, **whoever runs the installation** allows its domain in the setting
[`PLATFORM_ATTACK_TEST_DOMAINS`](platform-api.md), for example `staging.example.org`: then that name and every name below it may be a
target, for every organisation of the installation. It is empty until somebody sets it. Allow the domain of a test environment, not
the one that the real system has: what is allowed can be attacked as soon as somebody proves it and an owner agrees.

- **An allowed name proves nothing.** It needs the same proof, looked at again before each run, the same agreement with a fresh
  sign-in, the same time window, and it may not lead to an inner address or to a cloud's own services.
- platform-api does not start with a value that is no domain, that many people have names under (`org`, `co.uk`), or that is a domain
  of the installation or of its previews. It does not know every such place: never allow the domain of a hosting service, such as
  `github.io`.
- Nobody reads the list in the app, since a domain in it may be another organisation's. A name with another ending is refused, and the
  page says who can allow it.
- A domain that is taken out of the setting ends it for its names: no run begins any more.
- The accounts of an agreement end in the same way as the targets, so none is the address of a real person.

**The repository** that the app at this address is built from can be chosen when the target is added, or later on its
card. Each way in that a run finds then becomes a finding of that repository. Without one, the holes stand on the page of the run
alone. Somebody who may not open the repository is told that there is one, without its name.

You prove ownership one of two ways, chosen when you add the target:

- **A file.** Put the token in a file at `https://<address>/.well-known/nexgile-attack-test.txt`.
- **A DNS entry.** Put the token in a TXT record at `_nexgile-attack-test.<address>`.

The token is shown once, when the target is added, and stored only encrypted. When it is lost, remove the target and add it again: it gets a new one.

Cowork looks at the proof again when a run is asked for, and once more when it begins. If a proof is gone, nothing starts, and
the card of the target says so.

## The agreement

Nothing runs until an owner accepts an agreement for the target, and **signing in again** is asked for right then, so
that a stolen session cannot start an attack. The agreement says:

- **which addresses** the run may reach. The target's own address is always one of them. Each other one needs a proof of its
  own: add it as a target and verify it first;
- **the window** — the days of the week and the hours of the day, in a time zone you choose;
- **the pace** — how many requests a second the run may make;
- **which accounts** to sign in with (addresses that end as a target may). The agent is told their names, so its requests fit the accounts the people of the app expect in their logs; it is given no password, and signs in or makes a session the way a new user of the app would;
- **whom to call** if something goes wrong.

The card of the target shows who agreed and when. When two people change the agreement at the same time, the second one is told,
and what they typed stays: they can look at the other one's first, or save theirs in its place.

One address has one run at a time, so the agreed pace is never doubled: while a run is waiting or at work, another one that
may reach the same address is refused.

A run takes a **copy** of the agreement when it begins, so changing the agreement later never widens a run that is
already going. When the window closes, when the switch goes off, or when the person who started it may not start one any
more, the run ends.

## What a run does, and does not

A run tries small, harmless steps against the agreed addresses only: rights between two accounts and two customers,
sign-in, injection, addresses, files, and limits. It proves a hole with the **smallest harmless step** — its own row,
its own file. It can send no `DELETE`. It is told **never** to delete or change other people's data, test for overload, or send messages — and beyond the telling, the
run itself refuses any request whose address names an action that destroys, sends, stops or costs something (delete, wipe, reset, shut down, charge, refund,
send, cancel, broadcast, pull everything down, a load test). It reads the address in every way it can be written (`deleteAll`, `delete-all`, `deleteuser`, `%64elete`,
`POST /refunds`), what the query orders (`?action=remove`, `?_method=DELETE`, a GraphQL mutation), the same in the body (`{"intent": "delete"}`) or in a header
(`X-HTTP-Method-Override`), SQL that destroys, changes rows or rights, or writes a file (`DROP/**/TABLE`, `DELETE FROM`, `INSERT INTO`, `INTO OUTFILE`), a command of
a shell that does (`; rm -rf /`, `$(reboot)`), and inner addresses inside a request in any notation (`http://2130706433/`), also in a header such as `X-Callback-Url`.
Such a request is
written down as refused and never leaves, whatever the model asked for, so the made-up shop's traps are never touched. What only reads goes through: a quote, a tautology,
`UNION SELECT`, `; id`.

Every request the run makes is written down with its time and its purpose, allowed or refused and why, and you can
download the whole list as a table (CSV) with one line for each: when, what it tried, the method and the address, why, whether it
was sent or why not, and the status of the answer. A request to an address that is not in the agreement — including one reached through a redirect
or a changed DNS entry — is refused by the gateway and shown in the list. A redirect is never followed.

**When a name leads to another machine in the middle of a run**, the proof is looked at once more before anything goes there. Your own
second machine serves it too, and the run goes on. When it is not there, or is somebody else's, nothing is sent, the run ends and says
why, and the card of the target says it as well. A request goes only to a machine that was looked at, not to what the name says a
moment later.

When the app becomes slow (an answer takes two seconds), says that it is asked too often (`429`, `503`) or does not answer, the
run asks half as often from then on, and waits as long as the app says itself (`Retry-After`), up to 30 seconds. When it answers in good time again,
the agreed pace comes back step by step. After five requests in a row without an answer, or ten in a row that end in an
error of the app, the run ends and says so. So does a run that never got anything but errors: it does not say "nothing was
found" about an app that did not work.

**When it is interrupted**, by a restart of the platform for example, the run goes on by itself, within a few minutes. Every
request is written down before it leaves, so nothing is lost and no hole is found twice. The text of earlier answers is not
kept, and the agent is told so. After five attempts that each broke off, the run ends with what it has. **When the AI model does
not answer** for a while, the run waits and goes on; when there is none, or its money is used up, the run ends and says why.

**Stop now** holds at once: a request that is not on its way when somebody presses it does not leave, however fast the run is. When
the switch goes off or the person who started the run may not start one any more, that holds within about a second. What was
found so far stays, and goes into the list of findings too.

## The result

- **How it got in**: each hole with how bad it is, what it proves, and the request that shows it.
- **A finding** in the [list of findings](security-findings.md) for each hole, when the target has a repository. It is taken in
  when the run ends, however it ends. The same weakness at the same place of the app is one finding, in one run and from one
  run to the next: `/orders/2` and `/orders/3` are one place. An ordinary run never closes a finding. That an agent found no way
  in does not show that there is none, so somebody says it, the repair of the code does, or a re-check that tried the very same.
- **A report** for the people who decide: what was tried, what held, and what could not be looked at.
- **Every request**, with its time, its purpose and the status of the answer, to download.

**Repair, and re-check.** When the target has a repository, each hole is a finding in the list, and the **Repair** button opens a thread that offers a fix — with a
test that fails until the hole is gone — as a pull request into the branch the finding is on (see the [list of findings](security-findings.md)). After a repair,
press **Try again after the repair** at the hole, or **Try all again** below them (up to 50 at once, the worst first): Cowork starts a short run against the same target, limited to the kinds of check those holes need, and the agent is asked to send the very same requests again first. The finding of a
hole is closed as repaired only when the same request (method, host and path) was sent again, the app answered it, and somebody looked at
the answer and found nothing. One that it still gets in by stays open, and so does one that was not tried again, because the run was
stopped, the app did not answer or answered with an error of its own. The report says of each hole which of the three it is, under
**Tried again after a repair**. This is "run only that test again" — a run never closes a finding unless it was asked to re-check it.

## What never happens

- No request leaves without proof of ownership, an accepted agreement, and an open window.
- No address outside the agreement is reached, whatever a redirect or a changed DNS entry says.
- Everything goes through the same sign-in, rights, permission modes, approvals, limits and audit log as the rest of
  Cowork. A run has the rights of the person who started it, and no more.
- No secret, key, or chat text stands in a finding, the report, the request log, or the audit log.

## For the person who runs the platform

See [docs/security/attack-tests.md](../security/attack-tests.md) for how to turn the switch on for an organisation, what
to watch, and how to stop everything at once.
