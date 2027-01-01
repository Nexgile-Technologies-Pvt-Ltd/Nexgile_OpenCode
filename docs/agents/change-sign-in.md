# Another sign-in service

Your company takes another sign-in service: two companies become one, a contract ends, or the same service gets another address. A person is who the sign-in service says, by its own number for them, and another service gives everybody another number. So the Runtime has to hear whether the people who come now are the ones of before.

Without that, each of them would be somebody new: without the roles that were given by hand, without their [conversations](conversations.md), their [access](person-access.md) to business systems and what waits for them. And whoever asked for something the day before could approve it themselves, because it looks like somebody else's. What one sign-in makes of a person cannot be taken back. So a program whose settings name another service than before **does not start before the settings say it**, and nothing is changed until then.

- [What you write](#what-you-write)
- [In which order](#in-which-order)
- [Who is not found again](#who-is-not-found-again)
- [What else knows the service](#what-else-knows-the-service)
- [What it does not do](#what-it-does-not-do)

## What you write

Under `signIn`, beside the new service, the one of before and how its people are found again:

```yaml
signIn:
  issuer: https://login.example.com
  clientId: nexgile-agents
  clientSecret: { env: SIGN_IN_SECRET }
  formerly:
    - issuer: https://login.before.example.com
      people: address
      until: 2027-06-30
```

| `people` | Who is the same person | When |
| --- | --- | --- |
| `number` | Who has the same number (`sub`) as at the service of before | The service is the same one and only its address is new, such as Keycloak with another host name or Okta with a domain of your own. Ask its administrator, and try it with one account |
| `address` | Who has the same email address. Both services have to say that it is verified, or the settings have [`trustAddresses`](runtime.md#settings). `until` is the last day on which this counts | Another service, which gives everybody a number of its own |

In a [Runtime that Nexgile hosts](hosted-runtime.md#sign-in) you write nothing of this: the page asks whether they are the same people.

`formerly` is a list, the newest service first. Leave it there: whoever was on leave for half a year comes then. With `address`, take a day on which almost everybody has been here once, some three months from now. An address goes to a new colleague when somebody leaves, and the longer it counts, the sooner it finds the wrong person.

Write `formerly: []` when they are other people, such as in a [copy](copies.md) for a trial with a sign-in service for tests.

**With Microsoft Entra ID** everybody has one number in the directory beside the one for each application (`oid` beside `sub`). The Runtime knows both. So another application in the same directory (another `clientId`) changes nobody, and nothing has to be written. When `issuer` changes too, such as from `https://sts.windows.net/<tenant>/` to `https://login.microsoftonline.com/<tenant>/v2.0`, name the one of before with `people: address`: whoever has the same number in the directory is found by that, before anybody looks at the address.

## In which order

1. **At the new service:** register the Runtime as in [step 4 of the installation](install.md#4-register-the-runtime-at-your-sign-in-service), and make the groups. People keep their addresses there.
2. **In `areas.<area>.roles`:** write the groups of the new service beside those of before. A role takes several. Whoever comes through the new one otherwise loses the roles of their groups with the first sign-in.
3. **Change `signIn`** with `formerly`, look at the file with `nexgile-agent-runtime check`, and start each program again. Everybody has to sign in once more: the sessions of before end within half a minute, because nobody can ask the service of before any more who still works there. Runs, schedules and programs with an access key go on. So do emails about what waits.
4. **Sign in yourself,** and look at the page [People and keys](console.md#people-and-keys): your roles are there, and you stand in the list once.
5. **Only then close the accounts at the service of before.** Whose account it has closed while the Runtime still asked it counts as somebody who has left, and is not found by their address any more.
6. After some weeks, take the groups of before out of `roles`.

To go back before everybody has moved, change `issuer` back and write the new service under `formerly`, in the same way.

The record of each area in which somebody has a role gets an entry `person.moved` with who it was, by what they were found (`directory`, `number` or `address`), and the two services. The log says `person_moved`.

## Who is not found again

Where an address could be somebody else's by now, the Runtime takes nobody for the one of before. They are a new person then, and the log says `person_not_moved` with the `reason` and the ids of those who have the address:

| `reason` | What it means | What to do |
| --- | --- | --- |
| `left` | The one of before has left: their account was closed there, or an administrator has pressed **Has left** in the areas where they had a role | Nothing, when it is a new colleague. When it is the same person, give them their roles by hand |
| `long_ago` | The one of before was here for the last time more than 180 days ago | The same |
| `several` | Several people of before have this address, such as two accounts with one mailbox | The same |

Nobody is looked for when the new service does not say that the address is verified, after the day in `until`, and for whoever came through the new service before the settings had `formerly`. They were a new person then, and stay one.

## What else knows the service

| What | What to do |
| --- | --- |
| [Programs of your sign-in service](asked-by-others.md), which come with a token | With `number`, they go on. With `address`, the new service knows them by other names: an administrator adds each of them once more on the page **People and keys**, and `signIn.programs.audience` is the one of the new service. The same holds for [gRPC](grpc.md#who-calls), where `programs` names them |
| A person in whose name such a program comes | With `number`, known at once. Otherwise they sign in once in a browser |
| [Microsoft Teams that says by itself who somebody is](teams-channel.md) | It needs the sign-in through the same Microsoft Entra. When that is not your service any more, take `knowsPeople` away: the program does not start with it, and says so. Who had no link then makes one. Links that are there stay |
| [Databases](databases.md) and systems to which the Runtime goes with a token of your sign-in service (`token_url`), or as the person | The address and the client of the new one in the connection |
| [Indexes of your company](company-index.md) with the rights of people | The names or numbers of the groups, as the new service writes them |
| Access keys, [workers](workers.md), links in Slack, Teams and Telegram, [accounts of people at business systems](person-access.md) | Nothing. They belong to the person here, and the person stays |

Another address of the Runtime itself is something else: [copies.md](copies.md#the-runtime-has-another-address-now).

## What it does not do

- **It joins no two people who are both here.** Who came through the new service first, and only then got the line in the settings, has two accounts: the one of before with everything, and a new one. Give the new one the roles by hand.
- **It asks nobody.** A person does not see that they were found again, and cannot say that they are not the one of before. Who can sign in at your service with a verified address is known by that address, here as everywhere else.
- **A name is no proof.** Two services can give the same name to two people, so the Runtime never looks at it.
