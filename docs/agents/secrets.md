# Secrets of connections

A connection to a business system needs a password, a token or a key. A secret that several of them share has [a page of its own](named-secrets.md). This page says where such a secret can lie, how the Runtime reads it, and what happens when it cannot. The code is in `packages/agent-runtime/src/secrets`.

These rules do not depend on a model:

- Only the connector that makes a call gets the secret, for this one call. It is never in a prompt, an event, the output of a step, an error, a log or a trace.
- A package names a connection and never a secret. Texts of a business system that repeat the secret lose it before anything keeps them, also when it stands there as in an address, in JSON, in a web page, in base64 (with line breaks too), in hexadecimal digits or as a number.
- The settings name the place of a secret. A value in the settings is refused.

## Where a secret can lie

The settings say it for each connection ([runtime.md](runtime.md#settings)):

```yaml
secrets:                                   # the key services of the company, when you use one
  vault:
    address: https://vault.example.com:8200
    access: { kubernetesRole: nexgile-agents }

areas:
  finance:
    connections:
      ledger:
        kind: http
        settings: { url: https://ledger.example.com/api, sign_in: bearer }
        secret: { vault: secret/data/finance/ledger#key }
```

| `secret` | Where it lies | Read |
| --- | --- | --- |
| `{ file: /run/secrets/ledger }` | A file. A path without `/` in front begins beside the settings | at each call |
| `{ env: LEDGER_KEY }` | A variable of the environment. It changes with a restart | at each call |
| `{ vault: secret/data/finance/ledger#key }` | HashiCorp Vault or OpenBao: the path and the field. With version 2 of the engine, `data/` stands behind the name of the engine. `#*` gives all fields together, for a [sign-in with several parts](sign-ins.md#the-secret) such as a key and its certificate | once a minute |
| `{ aws: finance/ledger }` | AWS Secrets Manager. `finance/ledger#key` is one field of a secret with JSON | once a minute |
| `{ azure: finance-ledger }` | Azure Key Vault | once a minute |
| `{ google: finance-ledger }` | Google Secret Manager: the newest version. `finance-ledger#key` is one field of a secret with JSON | once a minute |
| `{ named: shop-key }` | [A secret of the area with a name of its own](named-secrets.md), which several places share. With the switch `connections` | as where that one lies |
| `stored` | The Runtime's database, encrypted with a key of `encryptionKeys`. An administrator of the area [gives the value to the Runtime](#give-a-secret-to-the-runtime) | at each call |

- A changed secret works without a restart and without a new release.
- A line break at the end of a value is a common mistake with files. It is cut, and the operators of the area are told.
- A stored secret opens only under its name and in its area. Somebody who copies its bytes to another row of the database gets nothing. When a key of `encryptionKeys` is changed, [`keys renew`](change-secrets.md#the-encryption-key) encrypts it anew.
- When [a connection that a page saved](connections.md#the-secret) leads elsewhere or is taken away, its stored secret is deleted. The same holds for the key of a [provider of models](models.md#providers-on-the-page), which lies in the same table as `model:<name>`.
- Only the settings say where a secret lies and to which address it goes. The database repeats both, so that people can see it. Somebody who changes a row there does not change what the Runtime does, and the log says which row it is (`connection_is_not_as_set`).

The secrets that [your own functions](workers.md#secrets-for-a-function) get lie in the same places, each one for itself, and so do their rows in the database.

The secret with which the system of a [ready connection](starts.md#let-the-system-send-its-events) signs its events can lie in the database too, as `events:<name of the connection>`. The secrets of all other events lie in the same places, but not in the database ([starts.md](starts.md#with-a-signature)). So do the [hash keys](reshape-data.md#sign-a-text-for-a-partner) with which steps sign a text for a partner.

## Give a secret to the Runtime

For a connection with `secret: stored`, the settings name no place. An administrator of the area gives the value, signed in as a person:

```sh
PUT /api/v1/areas/finance/connections/ledger/secret
{ "value": "…" }
```

| Request | Does | Who |
| --- | --- | --- |
| `GET /api/v1/areas/<area>/connections` | The connections of the area and where the secret of each lies. For a stored one: who gave it and when, or `"kept": null` while it still waits for its value | Builder, operator, auditor, administrator |
| `PUT …/connections/<connection>/secret` | Keeps the value, or another one in its place. The next call signs in with it. `"wasCut": true`: it ended with a line break, which was cut | Administrator, signed in as a person |
| `DELETE …/connections/<connection>/secret` | The Runtime forgets the value. Calls that need it do not leave until there is another one | Administrator, signed in as a person |

- **Nobody reads it back.** No answer, no line of the log and no entry of the record holds the value or a part of it. The record of the area says who gave or deleted one.
- **An administrator gives a value and never a place.** For a connection whose settings name a file, a variable or a key service, the request is refused. So nobody can point a connection to a file of the server through the API.
- `"hasOldKey": true` says that a value is encrypted with an older one of the `encryptionKeys`. [`keys renew`](change-secrets.md#the-encryption-key) encrypts it with the first one, before that key goes out of the settings.
- With the switch `connections`, a value can say when it ends, and the one before can go on beside it for a while: [how that works](connections.md#when-it-ends).
- `unused` lists values that no connection needs any more, because the settings do not name it now. Delete them. When the settings name a connection with this name again, it uses the value that is still there.

## How the Runtime gets into a key service

| Service | `access` |
| --- | --- |
| `secrets.vault` | `{ kubernetesRole: … }` for the account of the pod, `{ roleId: …, secretId: { env: … } }` for AppRole, or `{ token: { file: … } }`. `mount` when the method is mounted under another name. `namespace` stands beside `access` |
| `secrets.aws` | `machine` for the role of the container, the pod or the machine, or `{ accessKeyId: { env: … }, secretAccessKey: { env: … } }`. `region` stands beside it, and `address` for a private endpoint |
| `secrets.azure` | `machine` for the managed identity, `{ tenant: …, clientId: …, tokenFile: … }` for the identity of the pod, or `{ tenant: …, clientId: …, secret: { env: … } }`. `address` is the one of the vault. `signInAddress` and `audience` only for another cloud of Azure |
| `secrets.google` | `machine` for the service account of the machine or the pod, or `{ serviceAccount: { file: … } }` for a key. `project` stands beside it, `location` for secrets that stay in one region, and `address` for a private endpoint |

- Give the Runtime the right to read, and only the paths that its connections need. It writes there only when somebody renews a [secret with a name of its own](named-secrets.md#where-a-secret-can-lie) that lies there, and needs the right for that.
- What it signs in with is read again when it is needed, so a changed one works without a restart.
- The calls go through the proxy and with the certificates of [`network`](models.md#proxy-and-certificates). Only the machine is asked directly for its own identity.

## When a secret cannot be read

The call does not leave, and the operators of the area get an entry that says why. It holds no value and no text of the key service. They hear of the same thing once in ten minutes.

| | What happens |
| --- | --- |
| The key service is away | The value that was read last holds until it is 15 minutes old. After that, or when the Runtime was started meanwhile, calls do not leave. When the service is back, everything goes on by itself |
| The service says that the secret is not there, or not allowed | It holds at the next question, at the latest after a minute. The old value is forgotten |
| The secret was changed in the service | The new one is used after a minute at the latest |

When the secret can be read and the business system does not take it, the operators get the entry `connection.refused`: [what to do](change-secrets.md#the-key-of-a-business-system).

## For developers

- `runtime.keptSecrets` takes the values that administrators give, and shows who gave them.
- `runtime.secrets.read(areaId, name)` is the only way to a secret of an area in the program. `look` does the same and tells nobody. A connector asks with `toTry`, which also gives the one before while that one goes on.
- `localSecrets` reads what the installation itself needs, such as the key of a model: `{ env: NAME }` or `{ file: /path }`.
- `withoutSecrets(text, secrets)` takes secrets out of a text that came from outside. Call it before a text is cut: nobody finds half of a secret.
- `apps/agent-runtime/security/secrets.integration.ts` lets ten runs fail in ten ways, and then searches for the secrets in everything that the Runtime wrote or sent. A new place where the Runtime writes something belongs into its list.
- `packages/agent-runtime/src/testing/key-services.ts` holds a made-up Vault, AWS Secrets Manager, Azure Key Vault and Google Secret Manager that answer as their documentation says.
- Tests: `bun test ./packages/agent-runtime/src/secrets` and `bun run test:platform agent-runtime/src/secrets`.
