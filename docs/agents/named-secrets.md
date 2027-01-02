# One page for all secrets

A company has one key for its shop, and five connections that sign in with it. Without this page, somebody types the key five times when it is renewed, and finds out which place they forgot when a run fails. A secret with a name of its own is given once. Every place that uses it signs in with the new value from the same moment.

An administrator does that on the page **Secrets** in the Console, or a pipeline does it with the [routes](#for-programs). It comes with the switch [`connections`](connections.md). To make, change or delete one also needs the switch `settings`, because what a secret is stands in the [settings of the area](area-settings.md). A new value needs only `connections`.

Nobody reads a value here, and no route, log, record or backup in plain text has one. [Where a secret can lie](secrets.md) says how the Runtime keeps it.

## Make one

1. Open **Secrets** and press **+ New secret**.
2. Say what people call it, and in one sentence what it is for. The short name comes out of it: "Supplier key" becomes `supplier-key`. It stays, also when the title changes later.
3. Choose who looks after it. That is a role, so somebody who leaves does not take it with them.
4. Say where it lies. **Typed here** keeps it in the Runtime, encrypted. The other places are there when [the settings file has opened them](#where-a-secret-can-lie) for this area.
5. Type the value, or paste a text with several lines, such as a certificate. It can have 64 KB. You can leave it out and give it later.
6. Give the day by which it should be renewed. The operators and whoever looks after it [hear of it](#before-the-day) in time.

An area has at most 1,000 of them.

## A key for steps that encrypt and sign

A step of a workflow can [encrypt, decrypt, sign and check](protect.md). Its key is a named secret with a purpose, and **Who uses it** says which one: **Key: steps encrypt and open with it**, or **Key: steps sign and check with it**. It needs the switch `flows` too.

- The Runtime can **make it here**. Then nobody has ever seen the private half, and the page shows the public one, for the other side. Or you **give one that you have**.
- **It stays a key.** No place can sign in with it, so nobody reads it by a connection to a system of their own. A secret that a place uses cannot become one.
- **A new key does not end the one before.** What was encrypted with it still has to be opened, so the page keeps the keys of before until you delete them. [Renew it](protect.md#renew-it) says how.

## A password with which files open

Another purpose is **Password: files that need it are opened with it**. Such a secret needs the switch `files` or `knowledge`, has at most 500 letters, and no place has to choose it: each locked file that comes into the area [is tried with it](locked-files.md#write-down-one-that-stays-the-same). No connection can sign in with it, and it is no key for steps.

## Let a place use it

These places can sign in with a named secret, and its page shows each of them with a link:

| Place | Which of its secrets |
| --- | --- |
| A [connection](connections.md) to a business system, a database, a search index or a source of documents | The one with which it signs in, and the one with which its system signs events |
| The [web](web.md) | The key of its search, and the account of each site |
| A [worker](workers.md#secrets-for-a-function) | The secret of each of its functions |
| An [MCP server](mcp.md) and an [agent of another platform](other-agents.md) | The one with which the Runtime signs in there |
| A [connection to models](models.md#providers-on-the-page) | Its key, or each of its two keys |
| A [chat program](channels.md) | Each secret of its bot |
| An [address for events](event-addresses.md#the-secret) and a [start by an event](starts.md#with-a-signature) of the settings file | The one with which the other system signs |
| A [memory service](memory.md#a-memory-service-of-another-company) | Its key |
| A [check of your company](company-checks.md) or [of your cloud](cloud-checks.md) of the settings file | Its key |

On the page of such a place, choose **Use a secret of the area** in place of typing one. **Give it its own** goes back.

**Make a named secret out of it** moves the one that a place has already. Nobody types it again, the place goes on without a break, and who gave the value stays as it was. Then other places can use it too.

Before a place uses a secret, the Runtime looks whether the value fits, and asks the system behind the place with it. A text with too few parts, a certificate that has ended, or a value that the system refuses changes nothing, and the page says why. A database and a memory service have to take it. Any other system that gives no answer now does not stand in the way.

### When another administrator agrees first

A secret goes to the systems of the places that use it. If one person could let a place of their own choice use it, they could read every secret of the area: a connection to their own server would receive it. So a second administrator agrees when a place takes the value to a system to which it does not go yet. Whoever gave the value themselves knows it already, and needs nobody. While the value before it still goes on, they have to have given that one too, because a system that refuses the new one is asked with it. To say that a new value holds from now on is not to give it.

- Until the second one agrees, the system is not asked with this value either.
- A value that lies outside, or that a program gave with an access key, was given by nobody on this page. Then a second administrator always agrees, also after somebody has renewed it here: the Runtime cannot say who has put the value there that lies there now.

## Renew one

Its page has the card **Renew**. The new value stands beside the old one, and no call signs in with it yet.

1. Type **the new value**. Where a place signs in with several parts, such as a key and its certificate, there is a field for each.
2. Choose how long **the old one stays** after that: from not at all, which is right after a leak, to 90 days. It is one day without a choice.
3. **Test the new value** asks every place that uses the secret, at the same time. Each says **works**, **refused** with the reason, **no answer**, or that nothing can ask it, such as an address for events that waits for its sender. Nothing is changed in any system, and it takes 40 seconds at most.
4. **Take the new one** becomes possible when no place refuses it and each gave an answer. From then on every new call signs in with the new value.

- **While a call is open, it goes on.** A connection takes the new value first. When its system does not know it yet, the same call goes out once more with the old one, as long as that one stays. An event is taken when either of them has signed it.
- **Some places take only the new one** from that moment, and the page names them: the password of an account, because [too many wrong ones lock it](connections.md#a-new-one-while-the-one-before-goes-on), and models, chat programs, memory services, checks and functions of a worker. That is why the test comes first.
- **A place that does not take the new value is named**, and the old one goes on for all of them. Often such a place belongs to another account and needs a secret of its own.
- You can take the new one although a place refuses it, with a reason for the record. That place fails until somebody repairs it.
- **Forget the new one** leaves everything as it was. **End the old one now** asks once more, and then does not wait for its time.
- A place that began to use the secret after the test has to be tested too. So the button asks for another test.
- When two people renew the same secret at once, the second one reads that another new value waits, and who put it there. Nothing is written over.

An account often has one password alone. Put the new password here first, change it in the system, and then press **Test again** and **Take the new one** at once: only in between are its calls refused.

### Before the day

30, 7 and 1 days before the day by which a secret should be renewed, and when that day is over, it stands on the page **Problems**, and in its history. An [alert](alerts.md) of the kind `ends_soon` tells it 30, 7 and 1 days before too, whatever `days` it has. With `owner: true` its email goes to the role that looks after the secret. The day is only for people: the secret works on after it.

## Find what nobody uses

The page has four lists: all, those to be renewed within 30 days, those that nobody uses, and those whose value is older than a year. **Last changed** is the day on which somebody gave the value. **Last used** is written down once a minute at most.

A secret that something uses cannot be deleted. The page lists who needs it. When you delete one, its value goes, and its history stays with the record of the area.

A value can be left behind when somebody takes the name of its secret out of the settings file. The page lists it below the others, and an administrator deletes it.

## Its history

The page of a secret shows who made it, gave its value, tested it, renewed it, moved it, and when. Auditors and administrators see it. No line has a value. It is a part of the [record of the area](record.md), so it stays when the secret is gone.

## Who may do what

| | Builder, operator | Auditor | Administrator | An access key with the role `administrator` |
| --- | --- | --- | --- | --- |
| Names, titles, who uses one, its day | yes | yes | yes | yes |
| Where it lies, the new value that waits, the history | no | yes | yes | yes |
| Make, change, renew, test, delete | no | no | yes | yes |
| Let a place use one, or move the one of a place | no | no | yes, signed in as a person | no |

## Where a secret can lie

What the Runtime may read in the key service of your company is a right of the whole installation. An administrator of one area could else name the secret of another one. So a page offers only **Typed here** until whoever runs the Runtime opens other places for an area:

```yaml
secrets:                                   # the key services of the company
  google:
    project: acme-agents
    access: machine
  vault:
    address: https://vault.example.com:8200
    access: { kubernetesRole: nexgile-agents }

areas:
  finance:
    features: [connections, settings]
    secretPlaces:
      google: ["finance-*"]                # everything that begins so
      vault: [secret/data/finance/*]
      env: [SHOP_KEY]
```

`secretPlaces` has `vault`, `aws`, `azure`, `google`, `env` and `file`, each with up to 100 names, or with the beginning of names and one `*` at its end.

- **The Runtime reads the place when you save it.** A secret that is not there yet, or that it may not read, is refused with a sentence.
- **Renewing one in a key service writes the new value there** when you take it, as a new version. For that the Runtime needs the right to write: `update` in Vault, `secretsmanager:PutSecretValue` in AWS, `Set` in Azure, the role "Secret Manager Secret Version Adder" in Google. Without it, the page says so, and the old value goes on. Until then the new value waits in the Runtime, encrypted.
- **When the service renews by itself**, or somebody does it there, the Runtime reads the new value within a minute, and there is nothing to do here.
- **When the service does not answer**, the value that was read last goes on until it is 15 minutes old, and the page of the secret says until when that is. After that, calls that need it do not leave, the page says so, and it stands on the page **Problems**. When the service answers again, everything goes on by itself.
- A variable and a file can only be read. Whoever runs the machine renews them.
- **The four key services were tried with made-up ones** that follow the documents of their makers and refuse what these refuse, and not yet with real accounts. The steps for whoever has one stand in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).
- A secret that is used moves from the Runtime to a place outside only when the same value lies there. The other way, it has to be made anew.

## In the settings file

The file can name a secret too, and then its page shows it as **fixed**:

```yaml
secrets:
  azure:
    address: https://acme-agents.vault.azure.net
    access: machine

areas:
  finance:
    features: [connections, flows]
    secrets:
      shop-key:
        title: Shop key
        about: Orders of the web shop
        owner: operator
        renewBy: 2027-06-03
        place: { azure: shop-key }         # "stored" without it: an administrator gives the value on the page
      north-pgp:
        title: Key for the files of North
        owner: operator
        purposes: [lock]                   # a key for steps: "lock" to encrypt and open, "sign" to sign and check
      bank-statements:
        title: Password of the bank statements
        owner: operator
        purposes: [files]                  # a password with which files open, in an area with the switch "files"
    connections:
      shop:
        kind: http
        settings: { url: https://shop.example.com/api, sign_in: bearer }
        secret: { named: shop-key }
```

`{ named: … }` stands wherever the file has [a place for a secret](secrets.md#where-a-secret-can-lie) of an area. The Runtime does not start when the area has no secret with this name.

## For programs

A pipeline renews a secret with an [access key](runtime.md#access-keys) of the role `administrator`. Every answer names the secret and never a value.

```sh
KEY="Authorization: Bearer $NEXGILE_KEY"
AREA=https://agents.example.com/api/v1/areas/finance

# the new value stands beside the old one
ID=$(jq -n --rawfile value new-key.txt '{ value: $value, keepHours: 24 }' | curl -sf -H "$KEY" -H 'content-type: application/json' -d @- $AREA/secrets/shop-key/value | jq -r .id)
# every place tries it
curl -sf -X POST -H "$KEY" $AREA/secrets/shop-key/test | jq .places
# from now on it holds. While a place has not taken it, this is refused with 409 and names the place
curl -sf -H "$KEY" -H 'content-type: application/json' -d "{\"id\": \"$ID\", \"renewBy\": \"2027-12-31\"}" $AREA/secrets/shop-key/take
```

| Request | Does |
| --- | --- |
| `GET …/secrets` | All of them. `only=soon`, `unused` or `old`, `search`, and `after` with `limit` for the next ones |
| `POST …/secrets` | Makes one, with `title` or `name`, `about`, `owner`, `place`, `renewBy`, `value` and a `reason` |
| `GET …/secrets/<name>` and `…/history` | One of them with who uses it, and what was done with it |
| `PUT …/secrets/<name>` | Changes everything but the value. `replaces` is the `change` that you have seen, so nobody writes over somebody else |
| `POST …/secrets/<name>/value`, `/test`, `/take`, `/drop`, `/end-old` | Renews it, step by step |
| `DELETE …/secrets/<name>` | Deletes it. 409 while something uses it |
| `POST …/secrets/<name>/use`, `POST …/secrets/move` | For people alone: lets a place use it, or makes one out of the one that a place has |

The same request can come twice, for example because the answer got lost: a value that waits already and one that was taken already give the same answer again. All routes are in [the description of the API](runtime-openapi.json).

## What does not use one

- **The keys of `hashKeys`**, with which steps [sign a text for a partner](reshape-data.md#sign-a-text-for-a-partner). What was signed with one is found again only with the same key, so it must not be renewed by the way.
- **The secrets of an alert and of a program that is called back.** The Runtime makes them itself, and the other side takes them over from its page.
- **What the Runtime needs before it has an area:** the password of the database, `encryptionKeys`, the sign-in of people. They stay in the settings file ([how to change them](change-secrets.md)).

## After a restore

The named secrets lie in the database, encrypted with a key of `encryptionKeys`. A backup needs these keys to be of use ([restore.md](restore.md)). A backup from before a renewal brings the value of that day back. When the system does not take it any more, the connection says so on **Problems**, and you renew the secret once more.

## For whoever works on this

- What one is: `packages/agent-runtime/src/secrets/named.ts` (its values), `apps/agent-runtime/src/area-settings/secrets.ts` (its setting), `renew.ts` (its day). Why it is so: [ADR 0044](../adr/0044-a-secret-is-lent-by-its-name.md).
- Who uses one: `apps/agent-runtime/src/area-settings/secret-uses.ts`. **A new kind of place that signs in needs an entry there**, one in `apps/agent-runtime/src/secrets/tests.ts` to try a value, and its line in the test `secret-uses.test.ts`. That test compares its list with the source files that read a place, and fails when one is missing.
- The rows: `named:<name>` and `next:<name>` in [`secrets`](database.md), and `named_secrets`.
