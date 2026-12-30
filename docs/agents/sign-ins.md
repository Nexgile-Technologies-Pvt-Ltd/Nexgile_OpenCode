# Ways to sign in over HTTP

[Systems with an HTTP service](http.md) have simple ways to sign in: a token, a key in a header, a name with a password, OAuth, or the account of each person. This page is about the others: a certificate on the line, a token that the Runtime signs itself, the signature of AWS, a signature over what is sent, and a name with a password inside of a SOAP message. It is for whoever writes the settings of the Runtime, and for administrators who [connect a service on a page](#connect-a-service-on-a-page).

- They are off until the area has the part `connections`, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or with `features: [connections]` in its settings ([runtime.md](runtime.md#new-parts-of-an-area)). A settings file that names one of them needs the second. Without it, the settings are refused with the line and the way to repair it. The simple ways need no switch.
- What is signed is made anew for each request, with its own time and its own number. So a request that somebody has written down is worth nothing a moment later. The clock of the machine has to be right: when it is not, the message of the refused call says by how much.
- The secret never leaves in any of these ways, except a password that `password_as: text` sends. It stands in no message, no record and no log.
- Each way was tried with [Yardly](local-stack.md#yardly-the-system-of-a-freight-company), a made-up system that refuses a wrong clock, a wrong audience and a number that was used before, and with the test values of the documents that are linked here. **No real service was asked so far.** What only a real account can show is collected in [issue #1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

The code is in `packages/agent-runtime/src/connectors/http/sign-ins`.

## Which way

| What the system wants | `sign_in` |
| --- | --- |
| A certificate of the caller (mutual TLS), and maybe one of the others beside it | [`client_certificate: true`](#a-certificate-on-the-line) beside `sign_in` |
| "Authorization: Bearer" with a JSON Web Token that we sign with our key | [`{ signed_token: … }`](#a-token-that-the-runtime-signs) |
| An access token of OAuth, and a signed token or a certificate in place of the client's secret. Microsoft Entra calls it a certificate credential, others `private_key_jwt` or a service account | [`{ oauth: { …, signed: … } }`](#oauth-with-a-key-or-a-certificate) |
| The signature of AWS: API Gateway with IAM, Lambda, S3 | [`{ aws: … }`](#the-signature-of-aws) |
| An HMAC of the request in a header of its own | [`{ signed_body: … }`](#a-signature-over-what-is-sent) |
| WS-Security: a `UsernameToken` in the header of a SOAP message | [`{ soap_header: … }`](#a-name-and-a-password-inside-of-a-soap-message) |

## Connect a service on a page

With `features: [connections, settings]` in the area, administrators connect a service over HTTP themselves, without a change of the settings file and without a restart: **Connections**, **Add a connection**, then **Service over HTTP** (`areas/<area>/connections/new-http`).

1. Give it a name. Agents and workflows know the connection by it, and it stays. Then the address, and what stands behind "Its own authority, a description and limits" when the system needs it.
2. Choose how it signs in: each way of the table above, and the [simple ones](http.md#connect-a-system). The page shows the fields of this way and the parts of its secret. A certificate and a key can be pasted or chosen as files. **Microsoft Entra** asks for the tenant and writes the addresses of OAuth from it.
3. Press **Connect it** and write a reason. The Runtime first holds the secret to the settings: a key that does not fit its algorithm, a certificate that has ended and a key of another certificate are refused with a sentence at their field, and nothing is saved. Then the connection and its secret hold together, in every running program within five seconds.

The [page of the connection](connections.md#the-page) (`…/connections/all/<name>`) shows the same fields, which packages work with it, and who has changed it. The secret is never shown again. **Replace** gives another one. With a certificate it says from whom it is and until when it holds, and in red from 14 days before the end.

- **Its address and its way to sign in need a second administrator** once the connection exists, and so does **Tests of packages and drafts may use it too**. When they agree, the old secret is deleted, because it was given for the other place, and somebody gives the new one. A name, a limit or a description needs nobody else.
- **It leads outside.** Only addresses with `https:` are taken, for the service, for the one that gives the tokens and for the description. An address inside of your network is refused until whoever runs the Runtime names its host in `connectionHosts` of the area ([runtime.md](runtime.md#settings)).
- A page cannot let the Runtime sign in to AWS as its own machine (`access: machine`), and it cannot name a file, a variable or a key service for the secret. Both stand in the settings file.
- A connection of the settings file is shown there and not changed. Operators and auditors see where a connection leads and how it signs in; builders see which there are.
- It is the setting `connections.<name>`: every change stands on the page [Changes](area-settings.md) and can be taken back. **Remove** deletes the secret with it, and says before which packages lose it.

Other programs do the same with [the routes of the connections](connections.md#for-other-programs).

## The secret

A way that needs one word has this word as its secret, as before. A way that needs several parts has JSON with one field for each part. Put it where every secret lies ([secrets.md](secrets.md)): in a file, a variable or a key service, or give it to the Runtime.

```json
{ "certificate": "-----BEGIN CERTIFICATE-----\n…", "certificate_key": "-----BEGIN PRIVATE KEY-----\n…" }
```

| Way | Parts that have to be there | Parts that can be there |
| --- | --- | --- |
| `client_certificate: true` | `certificate` | `certificate_key`, when the key does not stand behind the certificate; `certificate_password`, when the key is locked. The parts of `sign_in` stand beside them, such as `token`, `key` or `password` |
| `signed_token` | `key` | `key_password` |
| `signed_token` or `signed` with `certificate_as` | `certificate` | `key`, when it does not stand behind the certificate, and `key_password` |
| `oauth` with `signed` | `key` | `key_password`. `secret` only when `client_in` says that the client also has one |
| `aws` | `access_key_id`, `secret_access_key` | `session_token`. Nothing at all with `access: machine` |
| `signed_body` | `key` | |
| `soap_header` | `password` | |

- Where only one part has to be there, it can stand alone, without JSON.
- A certificate and a key are PEM. The certificates of the authorities between ours and the root stand behind ours, in this order. A key can also be a JSON Web Key, or the whole JSON file that a cloud gives for a service account.
- With Vault, `#*` behind the path gives all fields together: `{ vault: secret/data/freight/yardly#* }`. In AWS Secrets Manager it is the secret without a field.
- When a part is missing or cannot be used, the call ends before it leaves, and the message names the part and never its value.

## A certificate on the line

```yaml
areas:
  freight:
    features: [connections]
    connections:
      yardly:
        kind: http
        settings:
          url: https://yardly.example.com/api
          sign_in: none                       # or any other way, for a system that wants both
          client_certificate: true
          ca: |                               # only when the system has a certificate of its own authority
            -----BEGIN CERTIFICATE-----
            …
            -----END CERTIFICATE-----
        secret: { file: /run/secrets/yardly.json }
```

- The Runtime shows the certificate to the system, and to the service for access tokens when `sign_in` names one. It speaks TLS 1.2 and TLS 1.3.
- **`ca`** says which authority has to have signed the certificate of the system. Then no other one counts for this system. It says nothing about another host, such as the one that gives the tokens. For an authority that signs everything in your company, write it once under [`network`](models.md#proxy-and-certificates) in place of here. Behind a proxy that opens TLS, a certificate of ours cannot reach the system: let the proxy leave this address alone.
- **Before a write goes over a new line, the Runtime asks a `HEAD` without any meaning.** With TLS 1.3 a system refuses a certificate only after the first request has left. So a write that a system would not take has surely not left, and nobody has to find out what became of it.
- **Before it ends**, the area reads it: as an [entry for its operators](runtime.md#what-an-operator-has-to-repair) and in the page Runtimes of Studio, 14 days before the last day, or when a third of a shorter life is left, and once more when it is over. After that day the calls end before they leave, and the message names the day. A new certificate counts from the next call on: put it into the secret, and nothing has to be started again. The certificates of [databases](databases.md) are watched in the same way.

## A token that the Runtime signs

```yaml
sign_in:
  signed_token:
    algorithm: ES256                          # RS256, ES256 or PS256
    key_id: agents-2027                       # the name that the system has for our key
    issuer: nexgile-agents                    # "iss"
    audience: https://yardly.example.com      # "aud": what the system calls itself
```

| Field | What stands in the token ([RFC 7519](https://www.rfc-editor.org/rfc/rfc7519), [RFC 7518](https://www.rfc-editor.org/rfc/rfc7518)) |
| --- | --- |
| `algorithm` | RS256 and PS256 need an RSA key with 2048 bits or more, ES256 a key of the curve P-256 |
| `key_id` | `kid`. Without it, the name that stands in the key itself, if one does |
| `issuer`, `subject`, `audience` | `iss`, `sub` and `aud`. Without `issuer`, the owner that stands in the key file of a cloud |
| `seconds` | How long it holds: 30 to 3600, without it 300. It begins 30 seconds in the past, for a system whose clock is behind |
| `claims` | More that the system wants to read, such as `{ scope: "orders.read" }`. The names of the standard have their own fields |
| `certificate_as` | For a system that knows our key by its certificate: `x5t`, `x5t#S256` or `x5c` in the head of the token |

Every request gets a new token with a new number (`jti`), also when a read is asked again.

## OAuth with a key or a certificate

```yaml
sign_in:                                      # Microsoft Entra, with a certificate in place of a secret
  oauth:
    token_url: https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/token
    client_id: <id of the application>
    scope: https://service.example.com/.default
    signed: { as: client, algorithm: PS256, certificate_as: "x5t#S256" }
```

| `signed.as` | When | What is sent |
| --- | --- | --- |
| `client` | The service knows our key in place of a secret ([RFC 7523, 2.2](https://www.rfc-editor.org/rfc/rfc7523#section-2.2)) | `client_assertion`, beside the client credentials |
| `grant` | The token stands for an account that it names, such as a service account ([RFC 7523, 2.1](https://www.rfc-editor.org/rfc/rfc7523#section-2.1)) | `assertion` with the grant `jwt-bearer`. Write the account into `subject` when it is another one than the client |

- Without other words, `issuer` is the client, `subject` with `as: client` too, and `audience` is `token_url`. Services differ in the last one: write what yours wants to read.
- `client_in: certificate` is for a service that knows the client by the certificate on the line ([RFC 8705](https://www.rfc-editor.org/rfc/rfc8705)). The connection needs `client_certificate: true` then.
- The access token is kept and renewed as with a secret ([http.md](http.md#connect-a-system)).

## The signature of AWS

```yaml
sign_in:
  aws:
    service: execute-api                      # as AWS signs with it: execute-api, lambda, s3
    region: eu-central-1
    access: machine                           # without it, an access key is the secret of the connection
    role: arn:aws:iam::123456789012:role/agents   # only to take another role first
    external_id: from-the-owner-of-the-role       # only when its owner gave you one
```

- It is [version 4 of the signature](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv.html), over the method, the address, the headers and what is sent.
- `access: machine` signs as the role of the pod, the container or the machine. Then the connection has no `secret`. This stands in the settings file alone, because whoever writes it decides who the machine is.
- A role holds for an hour and is taken anew five minutes before. `sts_url` is only for an address of its own, such as a private endpoint.

## A signature over what is sent

Every system builds this text in another way, so the settings write it down. This one signs the time, the method, the path and the body:

```yaml
sign_in:
  signed_body:
    header: X-Signature
    value: "sha256={signature}"
    over: "{time}.{method}.{path}.{body}"
    headers: { X-Time: "{time}", X-Client: "{key_id}" }
    key_id: nexgile
```

| Field | Values |
| --- | --- |
| `over` | The text that is signed. `{method}`, `{path}`, `{query}`, `{path_and_query}`, `{url}`, `{time}`, `{number}`, `{key_id}`, and `{body}`, `{body_sha256}` or `{body_sha256_base64}`. What is sent has to be a part of it. A line break is written `"\n"` |
| `value`, `headers` | `{signature}`, `{time}`, `{number}`, `{key_id}`, `{body_sha256}`, `{body_sha256_base64}`. A time or a number that is signed has to stand in a header too, so that the system can check it |
| `digest`, `written` | `sha256` (or `sha512`), in `hex` (or `base64`) |
| `key_is` | `text` when the letters of the secret are the key, else `hex` or `base64` |
| `time_as` | `seconds` since 1970, `milliseconds`, or `iso` for `2027-03-01T10:00:00Z` |

`{number}` is another one for each request.

## A name and a password inside of a SOAP message

```yaml
sign_in:
  soap_header: { user: nexgile-agents, seconds: 60 }
```

- The Runtime writes the header `Security` with a `UsernameToken` ([WS-Security 1.1.1](https://docs.oasis-open.org/wss-m/wss/v1.1.1/os/wss-UsernameTokenProfile-v1.1.1-os.html)) in front of what the package has written into `soap.header`.
- `password_as: digest` is the usual way: a digest of the password, a number that is used once and the time. `text` sends the password itself, for a system that takes nothing else.
- `seconds` also says until when the message holds (`Timestamp`), for a system that asks for it.
- A call without `soap` has no place for this sign-in and does not leave. So the connection can have no `openapi` behind its own address.

## When it does not work

| Message | What helps |
| --- | --- |
| "… is a new part of connections over HTTP, which is off in this area" | `features: [connections]` in the area |
| "The clock of the Runtime is about 5 minutes ahead" | Set the clock of the machine, best with NTP |
| "The secret of the connection to … has to be JSON with …" | The parts [above](#the-secret) |
| "The certificate … ended on …" or "holds from …" | A new certificate into the secret |
| "The line to … broke while the certificate was shown" | The system does not know our certificate or its authority, or it wants the certificates between ours and the root too |
| "The certificate of the system … is not trusted" | `ca` of the connection, or `network.certificates` |
| HTTP 401 or 403, and the clock is right | The words of the system stand in the message. Look first at `audience` and `key_id`, then whether the system has our newest key |

To try a connection without the Runtime, write it into a file and use [`try-read`](http.md#try-a-connection-and-a-read).
