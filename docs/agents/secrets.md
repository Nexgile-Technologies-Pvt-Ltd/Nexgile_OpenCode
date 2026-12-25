# Secrets of connections

A connection to a business system needs a password, a token or a key. This page says where such a secret can lie, how the Runtime reads it, and what happens when it cannot. The code is in `packages/agent-runtime/src/secrets`.

These rules do not depend on a model:

- Only the connector that makes a call gets the secret, for this one call. It is never in a prompt, an event, the output of a step, an error, a log or a trace.
- A package names a connection and never a secret. Texts of a business system that repeat the secret lose it before anything keeps them.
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
| `{ vault: secret/data/finance/ledger#key }` | HashiCorp Vault or OpenBao: the path and the field. With version 2 of the engine, `data/` stands behind the name of the engine | once a minute |
| `{ aws: finance/ledger }` | AWS Secrets Manager. `finance/ledger#key` is one field of a secret with JSON | once a minute |
| `{ azure: finance-ledger }` | Azure Key Vault | once a minute |
| `stored` | The Runtime's database, encrypted with a key of `encryptionKeys`. An administrator of the area gives the value to the Runtime | at each call |

- A changed secret works without a restart and without a new release.
- A line break at the end of a value is a common mistake with files. It is cut, and the operators of the area are told.
- A stored secret opens only under its name and in its area. Somebody who copies its bytes to another row of the database gets nothing. When a key of `encryptionKeys` is replaced, the older one has to stay in the settings until each secret is stored again.

The secrets with which other systems sign their events lie in the same places, but not in the database ([starts.md](starts.md#with-a-signature)).

## How the Runtime gets into a key service

| Service | `access` |
| --- | --- |
| `secrets.vault` | `{ kubernetesRole: … }` for the account of the pod, `{ roleId: …, secretId: { env: … } }` for AppRole, or `{ token: { file: … } }`. `mount` when the method is mounted under another name. `namespace` stands beside `access` |
| `secrets.aws` | `machine` for the role of the container, the pod or the machine, or `{ accessKeyId: { env: … }, secretAccessKey: { env: … } }`. `region` stands beside it, and `address` for a private endpoint |
| `secrets.azure` | `machine` for the managed identity, `{ tenant: …, clientId: …, tokenFile: … }` for the identity of the pod, or `{ tenant: …, clientId: …, secret: { env: … } }`. `address` is the one of the vault. `signInAddress` and `audience` only for another cloud of Azure |

- Give the Runtime the right to read, and only the paths that its connections need. It never writes there.
- What it signs in with is read again when it is needed, so a changed one works without a restart.
- The calls go through the proxy and with the certificates of [`network`](models.md#proxy-and-certificates). Only the machine is asked directly for its own identity.

## When a secret cannot be read

The call does not leave, and the operators of the area get an entry that says why. It holds no value and no text of the key service. They hear of the same thing once in ten minutes.

| | What happens |
| --- | --- |
| The key service is away | The value that was read last holds until it is 15 minutes old. After that, or when the Runtime was started meanwhile, calls do not leave. When the service is back, everything goes on by itself |
| The service says that the secret is not there, or not allowed | It holds at the next question, at the latest after a minute. The old value is forgotten |
| The secret was changed in the service | The new one is used after a minute at the latest |

## For developers

- `runtime.secrets.read(areaId, name)` is the only way to a secret of an area in the program. `look` does the same and tells nobody.
- `localSecrets` reads what the installation itself needs, such as the key of a model: `{ env: NAME }` or `{ file: /path }`.
- `packages/agent-runtime/src/testing/key-services.ts` holds a made-up Vault, AWS Secrets Manager and Azure Key Vault that answer as their documentation says.
- Tests: `bun test ./packages/agent-runtime/src/secrets` and `bun run test:platform agent-runtime/src/secrets`.
