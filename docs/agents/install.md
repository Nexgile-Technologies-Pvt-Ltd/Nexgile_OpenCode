# Install the Runtime

This guide is for administrators who install the Runtime in the cloud of their company and have not worked with it before. The Runtime runs agent packages and has a web page, the Console. Everything it stores stays in your database and your object store. It calls only what you name.

With the things of [What you need](#what-you-need) at hand, the ten steps take less than an hour.

- [Try it on one machine](#try-it-on-one-machine)
- [What you need](#what-you-need)
- [The ten steps](#the-ten-steps)
- [Let programs run](#let-programs-run)
- [When something does not work](#when-something-does-not-work)
- [Strict clusters](#strict-clusters)
- [When a machine fails](#when-a-machine-fails)
- [Updates](#updates)
- [Take it away](#take-it-away)

## Try it on one machine

Without any installation, where your Studio offers it: [Try it hosted by Nexgile](trial-runtime.md) makes a Runtime with made-up data for two weeks. A release that works there is installed here in the same way, from the same file. When nobody in your company can keep a Runtime going, Nexgile can do it, for real work and in a region that you choose: [Runtime hosted by Nexgile](hosted-runtime.md).

With Docker and a copy of this repository, one command starts the Runtime with a database and a made-up company around it: a sign-in service, a finance system and a model. It needs no key, no account and no settings.

```sh
docker compose -f infra/agent-runtime/compose.yaml up
```

The first start builds the image, which takes some minutes. Then the program `letters` installs the example "refund" and sends three letters of customers. One refund is booked, one waits for a person, and one is refused:

```
letters-1  | letter-1: booked. You get 480.00 euros back for the invoice inv-1001. …
letters-1  | letter-2: waits for the role finance-lead. Sign in as lena@acme.test to decide: …
letters-1  | letter-3: refused. You do not get the money back. Only invoices in euros are paid back this way. …
```

Open `http://127.0.0.1:4150` and pick a person. Ida started the letters, Lena decides, Hugo is the head of finance, Olga may only look, and Nils has no role. The page answers on this machine only. `docker compose -f infra/agent-runtime/compose.yaml down -v` takes everything away again.

This is for a look, not for work: the company is made up, and there is one replica.

## What you need

| What | For | Who has it |
| --- | --- | --- |
| Kubernetes 1.31 or later, with 1 processor and 2 GB of memory free on two machines ([how large](sizing.md) for more than 10,000 cases a day) | Two replicas of the Runtime | The people of your cluster |
| `kubectl`, `helm` (the newest of version 3 or 4), `docker` and [`cosign`](https://docs.sigstore.dev/cosign/system_config/installation/) on your machine | The steps below | You |
| PostgreSQL 16 or later: Amazon RDS, Azure Database for PostgreSQL, or your own | Runs, decisions, people. With [copies](restore.md#what-to-keep), as for every database that matters | The people of your databases |
| A bucket of S3, or a container of Azure Blob Storage | Large values and files | The people of your cloud |
| A sign-in service that speaks OpenID Connect, such as Microsoft Entra ID, Okta or Keycloak | People sign in with their account of the company | The people of your accounts |
| An address with a certificate, such as `https://agents.example.com`, and [something that leads into the cluster](#the-way-into-your-cluster): a gateway, an ingress controller or a load balancer | The way in | The people of your network |
| Access to a model: Amazon Bedrock, Azure OpenAI, Google Vertex, Anthropic, OpenAI, or one of your own | Agents ask it | Whoever has the contract |
| The addresses of all of these, as the network sees them | The rules of the network | The people of your network |

The chart brings no database and no object store. They have to be there before and stay when the Runtime is taken away.

## The ten steps

The examples use the namespace `nexgile-agents`, the address `agents.example.com`, and the version `1.4.0`.

### 1. Check the images

There are eight images and one chart: the Runtime with its Console, the [sealed box](sealed-box.md) in which programs run, `agent-browser`, a sealed box with a browser, `agent-office`, the Runtime with LibreOffice beside it, and four for [workbenches](workbench.md), `agent-workbench-general`, `-python`, `-node` and `-java`. Only an installation that [lets programs run](#let-programs-run) loads the second one, only one that [opens pages in a browser](#open-pages-in-a-browser) the third, only one that [reads files of old Office programs](#read-files-of-old-office-programs) the fourth, and only one with [workbenches](#give-agents-a-workbench) the others. All nine are signed by the workflow that built them, and the chart names the images by their digests. Check the signatures:

```sh
REGISTRY=ghcr.io/nexgile-technologies-pvt-ltd
VERSION=1.4.0
SIGNED_BY=https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/.github/workflows/agents-release.yml@refs/heads/main

for one in agent-runtime agent-box agent-browser agent-office agent-workbench-{general,python,node,java} charts/nexgile-agents; do
  cosign verify "$REGISTRY/$one:$VERSION" --certificate-identity "$SIGNED_BY" --certificate-oidc-issuer https://token.actions.githubusercontent.com > /dev/null && echo "$one is signed"
done

helm pull oci://ghcr.io/nexgile-technologies-pvt-ltd/charts/nexgile-agents --version "$VERSION" --untar
cat nexgile-agents/images.txt     # every image, with its digest
```

Does your cluster take images from your own registry only? Copy the images, as [Strict clusters](#strict-clusters) says.

The parts of each image, with their versions, for your scanner: `cosign verify-attestation --type cyclonedx …` with the digest of your processor from `images.txt` and the two `--certificate-…` options from above.

### 2. Make two logins for the database

The Runtime gets a login that cannot change tables. Only the task that brings the tables up to date gets the owner's. As an administrator of the server, with two passwords of your own:

```sql
create role nexgile_agents nologin;
create role agents_owner login password '…';
create role agents_program login password '…';
grant nexgile_agents to agents_program;
grant nexgile_agents to agents_owner with admin option;
-- an administrator of Amazon RDS or Azure is no superuser and needs this line for the next one
grant agents_owner to current_user;
create database nexgile_agents owner agents_owner;
```

On a server of your own, the new database takes its character set and its language from that machine. When they are the wrong ones, step 7 ends with the commands that make it right ([why](database.md#the-letters-of-the-database)).

Both addresses end in `?sslmode=verify-full`, so that the certificate of the database is checked. Azure has one that is publicly known. For Amazon RDS take [the certificates of Amazon](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html), and for a server of your own the certificate of your authority: step 5 has a place for them.

### 3. Give it a place for files

Make a bucket or a container that nobody else uses, and an identity that may read, write and delete in it. [The object store](runtime.md#the-object-store) lists the rights. The best form has no key at all: the pod gets the role of its service account.

- **Amazon EKS:** make a role that the service account `agents` in the namespace `nexgile-agents` may take (IAM roles for service accounts, or EKS Pod Identity). Its name goes into the choices of step 7. With EKS Pod Identity, a way to where the role is given out goes there, in place of the name.
- **Azure AKS:** make a managed identity with a federated credential for the same service account (workload identity).

### 4. Register the Runtime at your sign-in service

As a web application with the authorization code flow, with the address to come back to `https://agents.example.com/sign-in/callback`. Note the id of the client and its secret. Let the service put the groups of a person into the ID token, in the claim `groups`: roles are given to groups.

### 5. Put the secrets into the cluster

```sh
kubectl create namespace nexgile-agents
kubectl config set-context --current --namespace nexgile-agents

# only the task that changes tables gets this one
kubectl create secret generic agents-owner \
  --from-literal=url='postgres://agents_owner:…@database.example.com:5432/nexgile_agents?sslmode=verify-full'

# these become variables of the Runtime
kubectl create secret generic agents-env \
  --from-literal=DATABASE_URL='postgres://agents_program:…@database.example.com:5432/nexgile_agents?sslmode=verify-full' \
  --from-literal=SIGN_IN_SECRET='…' \
  --from-literal=ENCRYPTION_KEY="$(openssl rand -base64 32)"

# these become files: the keys of your business systems, and the public keys whose packages you trust
kubectl create secret generic agents-files --from-file=ledgerly-key --from-file=release.pub
```

**Keep a copy of `ENCRYPTION_KEY` apart from the copies of the database.** Without it, nobody can read what the database keeps encrypted. Your company has a key service? Secrets of business systems can [stay there](secrets.md#where-a-secret-can-lie).

If your database, your proxy or a business system has a certificate of an authority of your own, or of Amazon RDS:

```sh
kubectl create configmap authorities --from-file=ca.pem
```

### 6. Write the settings

One file says everything about the Runtime and holds no secret. This one is enough to begin with. [Settings](runtime.md#settings) explains each field, and [models.md](models.md#settings) has an example for each vendor of models.

```yaml
# runtime.yaml
address: https://agents.example.com
database:
  url: { env: DATABASE_URL }
objects:
  s3: { bucket: acme-agents, region: eu-central-1, access: machine }
encryptionKeys:
  - { id: key-1, key: { env: ENCRYPTION_KEY } }
signIn:
  issuer: https://sign-in.example.com
  clientId: nexgile-agents
  clientSecret: { env: SIGN_IN_SECRET }
models:
  connections:
    bedrock: { kind: amazon-bedrock, region: eu-central-1, access: machine }
  areas:
    finance:
      main: { connection: bedrock, model: eu.anthropic.claude-sonnet-5-6 }
releases:
  keys:
    - { name: Our release key, publicKey: { file: /run/secrets/agents/release.pub } }
areas:
  # a part of the company with its own agents, people and connections
  finance:
    name: Finance
    timeZone: Europe/Berlin
    connections:
      ledgerly:
        kind: http
        settings: { url: https://ledgerly.example.com, sign_in: { header: X-Api-Key } }
        secret: { file: /run/secrets/agents/ledgerly-key }
    roles:
      administrator: { groups: [it-agents] }
      operator: { groups: [it-agents] }
      approver: { groups: [finance-leads] }
      auditor: { groups: [internal-audit] }
```

### 7. Write the choices for the cluster

```yaml
# my-values.yaml
migration:
  ownerSecret: { name: agents-owner }
secrets:
  env: [agents-env]
  files:
    - { secret: agents-files, path: /run/secrets/agents }
# only with the ConfigMap of step 5
extraAuthorities: { configMap: authorities }
serviceAccount:
  name: agents
  annotations:
    eks.amazonaws.com/role-arn: arn:aws:iam::123456789012:role/nexgile-agents
# the way in. For an ingress controller or the load balancer of a cloud: "The way into your cluster", below
gateway:
  enabled: true
  # the gateway of your cluster and its listener for https, which has the certificate
  parents: [{ name: company, namespace: gateways, sectionName: https }]
  host: agents.example.com
network:
  # what the Runtime may reach. Everything else is closed
  targets:
    - { name: database, to: [{ ipBlock: { cidr: 10.20.0.0/24 } }], ports: [5432] }
    - { name: "sign-in, models, S3 and Ledgerly", to: [{ ipBlock: { cidr: 0.0.0.0/0, except: [10.0.0.0/8] } }], ports: [443] }
  # who may reach the Runtime
  from:
    - namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: envoy-gateway-system } }
```

- **A role that is asked for on the machine** needs a way there under `network.targets`. With EKS Pod Identity: `{ name: role, to: [{ ipBlock: { cidr: 169.254.170.23/32 } }], ports: [80] }`. On Google GKE, [for a model of Google without a key](models.md): `{ name: role, to: [{ ipBlock: { cidr: 169.254.169.252/32 } }], ports: [987, 988] }` and `{ name: "role, Dataplane V2", to: [{ ipBlock: { cidr: 169.254.169.254/32 } }], ports: [80, 8080] }`.
- **Azure:** in place of the role, `annotations: { azure.workload.identity/client-id: … }` under `serviceAccount`, and `podLabels: { azure.workload.identity/use: "true" }`.
- **The way in** is the one thing that differs most between clusters. [What each kind needs](#the-way-into-your-cluster) stands in a table of its own. Without it, a large file or a long answer is cut off somewhere in between.
- **The network** knows addresses and no names. The addresses of a cloud's services change, so the example opens port 443 to everything outside your own network. It is stricter with a proxy that knows names: [let the Runtime use it](models.md#proxy-and-certificates), and name the proxy as the only target beside the database.
- **Programs over gRPC:** when the settings have the part [`grpc`](grpc.md), the chart opens its port and makes a Service `<release>-grpc` for it. `grpc.from` says who may call it.
- All choices with their explanation: `helm show values ./nexgile-agents`.

### 8. Install

```sh
helm install agents ./nexgile-agents --values my-values.yaml --set-file settings=runtime.yaml --wait
```

First a task makes the tables. Then two replicas start, on two machines where there are two. It takes about a minute.

### 9. See that it works

```sh
kubectl rollout status deployment/agents
helm test agents
kubectl exec deployment/agents -- nexgile-agent-runtime try-models
```

`helm test` succeeds when the database, the object store and the engine answer. The last command asks each model of the settings one short question. Now open `https://agents.example.com` and sign in with an account of the group `it-agents`. The Console shows the area "Finance" and says which version runs.

### 10. Start the first agent

1. Make a key that signs your packages: `nexgile-agents keygen release` ([command-line.md](command-line.md)). Its public half is `release.pub` of step 5.
2. Sign a package and [install its release](releases.md#four-ways-to-install). An area with real work takes only one with a [test report](test-report.md). To try things out, make a second area with `forTests: true` and without a connection to a system with real work.
3. Say for each agent [who answers for it and which systems it may use](identities.md#what-an-administrator-sets). Until then, nothing leaves for it.
4. [Start a run](starts.md), and look at it in the Console.

Until the first release is active, [the first page of the area](console.md#the-first-day-of-an-area) says which of these things are there, and who does the rest.

## Let programs run

Some agents and steps work with a program: they add up a table, draw a chart, or bring a file into another form. The Runtime never runs such a program itself. It needs the service of the sealed boxes, which is off in the chart. [Turn it on](sealed-box.md#in-a-cluster) when somebody needs it: it asks for nodes with gVisor. Until then a program is refused, and everything else works.

## Open pages in a browser

In an area with [the web](web.md), agents search and read pages on the sites that you allow without anything more. A page that shows something only after a click needs a browser, which runs in a sealed box as well and is off in the chart. [Turn it on](web.md#install-the-browser) beside the boxes. Until then, an agent hears that there is no browser, and reads the page by its address.

## Give agents a computer of their own

An agent that has to do something on a site, page after page, works on [a computer of its own](computer.md): a browser that stays open for a step, watched and stopped by people. It is off in the chart. [Turn it on](computer.md#install-it) beside the browser. Each open computer needs about 1 GB of memory on the machine of the boxes.

## Give agents a workbench

An agent that writes programs, starts tests or works with files needs a shell. It gets one on a [workbench](workbench.md), a sealed box that stays open for a step and reaches only the sites and the packages that you allow. It is off in the chart. [Turn it on](workbench.md#install-it) beside the boxes. Each open workbench needs as much memory as its step may use, 4 to 10 GB in a usual installation.

## Read files of old Office programs

In an area with [files](files.md), agents read Word, Excel and PowerPoint files of today, PDF, pictures, emails and archives without anything more. The files of before 2007 (`.doc`, `.xls`, `.ppt`), OpenDocument and RTF are opened by LibreOffice, in a service of its own, which is off in the chart. [Turn it on](files.md#files-of-old-office-programs) when somebody sends such files. Until then, an agent hears that the file has to be saved in a new format.

## When something does not work

A pod that ends says why in its last words, and Kubernetes keeps them:

```sh
kubectl describe pod --selector app.kubernetes.io/instance=agents     # "Last State", "Message"
kubectl logs --selector app.kubernetes.io/component=runtime
```

| You see | It means | Do this |
| --- | --- | --- |
| `helm install` ends with `agents-migrate failed` | The task that makes the tables could not. Its last words say the reason | `kubectl describe pod --selector app.kubernetes.io/component=migrate`. With a repaired file, run `helm upgrade --install` with the same options |
| Words such as `runtime.yaml, line 23: areas.finance.timeZone …` | A setting is wrong. All wrong ones are named at once, and the pod is not tried again and again | Repair the file. To check it before: `docker run --rm --env-file <variables> -v "$PWD:/etc/nexgile-agents:ro" <image> check` |
| "clock: it is … on this machine and … in its database" | The clock of the machine or that of the database is wrong by more than 15 minutes. With a wrong one, every deadline could be over at once, and the Runtime cannot know which one is right | Set the wrong clock right, for example with NTP, and start again. Nothing was changed. [Why](runtime.md#one-time-for-all-runtimes) |
| "objects.s3: is not the object store of this database" | The bucket, container or `prefix` is another one than at the last start, or it was emptied | Name the one of before. [The other cases](restore.md#the-object-store-is-another-one) |
| "signIn.issuer: is another sign-in service than the one through which the people of this Runtime came" | The settings name another sign-in service than before, and nobody who comes through it would be known | [Say whether they are the same people](change-sign-in.md). Until then nothing was changed |
| "address: is not the address at which this Runtime has worked" | The database is a copy of that of another Runtime, or this one has a new address | [Say which of the two it is](copies.md). Until then nothing was changed |
| "areas.sales: is missing, and 3 of its runs are not over" | The new file does not name an area in which cases are open | Put the area back, or end its cases first ([what a changed file does](runtime.md#when-the-settings-change-while-cases-are-open)) |
| "… may not make a schema" or "wrong_login" | The two logins are mixed up, or step 2 was not done to its end | [When something is wrong](database.md#when-something-is-wrong) |
| "The database … cannot hold the texts of the Runtime" | Your server gave it another character set than UTF-8, or the Turkish language | The two commands in the message, as an administrator of the server ([why](database.md#the-letters-of-the-database)) |
| "… certificate …" | The authority of the database is not known | Step 5: the ConfigMap with `ca.pem`, and `extraAuthorities` in step 7 |
| "The service that knows the names of machines does not answer this program" | The rules of the network close the way to the name service, which stands at another place in your cluster | [Say at which address it is](#the-name-service-of-your-cluster) |
| "The database did not answer in 60 seconds" | Mostly the rules of the network | `network.targets` of step 7: the address and the port of the database |
| "… a pooler that gives each transaction another connection" | The address is that of PgBouncer or the like, on Azure the one with port 6432 | The address of the server itself, on Azure with port 5432: in step 5, and in `network.targets` of step 7 |
| `agents-migrate failed`, or the log repeats `database_change_again`, with "In its way:" and a name | Somebody holds a table that the update has to change: a copy with `pg_dump`, a long report, or a console that somebody left open in the middle of a transaction. The old version works on | Wait until they are through, and run the same command again. Nothing has to be taken back. A console that somebody forgot ends with `select pg_terminate_backend(<process>)`. Plan an update for an hour without a copy |
| The log repeats `database_still_changing`, or the task of the tables does "It is still at it, or another program changes them" | An index of a large table is made, or another program changes the tables at the same moment. It waits, and goes on by itself. When a machine was lost in the middle, the server can keep its lock for hours | Look who holds it: `select pid, client_addr, backend_start from pg_locks join pg_stat_activity using (pid) where locktype = 'advisory' and (objid = 727001 or application_name = 'agent-engine-migrate')`. When that program is gone, `select pg_terminate_backend(<pid>)` |
| A pod is `Running` but not ready | It cannot reach the database, the object store or the engine | `kubectl exec deployment/agents -- bun -e "console.log(await (await fetch('http://127.0.0.1:4150/health/ready')).text())"` names the part |
| Problems shows `search.no_index`, and searches in a large knowledge base take seconds | The index over its parts is missing, or is still being built | `kubectl logs --selector app.kubernetes.io/component=indexes` says how far it is, and [how much memory makes it quick](search.md#an-index-over-many-parts) |
| Sign-in comes back with an error | The address to come back to is another one than in step 4 | `<address>/sign-in/callback`, exactly |
| Somebody signs in and sees no area | None of their groups has a role | `roles` of the area, and whether the service sends the claim `groups` |
| The log has a warning or an error that you do not know | Each of them stands on one page, by its word in `event` | [What the log says, and what to do](log.md) |

## Strict clusters

| Your cluster | What to do |
| --- | --- |
| Takes images from your own registry only | Copy the image with both processors: `docker buildx imagetools create --tag registry.example.com/agent-runtime:1.4.0 <the line of images.txt>`. Its digest stays the same. In the choices: `image: { repository: registry.example.com/agent-runtime }`, and `pullSecrets` when the registry asks for a login. `helm test` uses the same image. When programs may run, copy `agent-box` in the same way: `boxes: { image: { repository: registry.example.com/agent-box } }`, and for a browser `agent-browser`: `browser: { image: { repository: registry.example.com/agent-browser } }`. For files of old Office programs, copy `agent-office`: `office: { image: { repository: registry.example.com/agent-office } }`. For workbenches, copy those that you need, and empty the others: `workbenches: { images: { node: { repository: registry.example.com/agent-workbench-node }, java: { repository: "" } } }` |
| Has a name service on each machine: Amazon EKS Auto Mode, Azure AKS Automatic, or NodeLocal DNSCache | [Say at which address](#the-name-service-of-your-cluster) |
| Is Red Hat OpenShift | [Five things are different there](#red-hat-openshift), and the chart does three of them by itself |
| Forbids pods with rights (Pod Security "restricted", or a policy against root) | Nothing. The Runtime runs as the user 10001, with a file system that is only read and without any right of the system. So do the sealed boxes, in a name space that asks for it |
| Closes the network by itself | Nothing more than step 7: the chart brings the rules for the Runtime, its task, its test, the sealed boxes and the service for old Office files |
| Has no way to the internet | [Carry the images and the chart over](#without-a-way-to-the-internet). While it is installed and while it runs, nothing is loaded from elsewhere: the models, the sign-in service and the business systems only have to be reachable under the addresses of your settings. That holds with every [new part](runtime.md#new-parts-of-an-area) on as well. A part that works with a service outside, such as Teams or a web search, asks for it only after somebody has connected it |
| Has machines with ARM processors, or both kinds | Nothing. Each image is made for both |
| Has room for one replica only | `replicas: 1`. See the next section for what that means |

### Without a way to the internet

The chart names every image by its digest, so each image has to arrive with the same one. `docker save` does not do that: it takes the image of one processor only, and after `docker load` and `docker push` the digest is another one. [`skopeo`](https://github.com/containers/skopeo) keeps it. Red Hat, Debian and Ubuntu have it among their packages.

1. On a machine with internet, check the signatures and get the chart, as in [step 1](#1-check-the-images). That cannot be done later, since `cosign` asks services in the internet. Take the images out of `nexgile-agents/images.txt` that your installation does not need: above each one stands who needs it. Then get the others:

   ```sh
   grep '^[^#]' nexgile-agents/images.txt | while read -r image; do
     name="${image##*/}"
     skopeo copy --all "docker://$image" "oci-archive:${name%@*}.tar"
   done
   ```

2. Carry the `.tar` files and the folder `nexgile-agents` over, and put the images into your registry there:

   ```sh
   skopeo login registry.example.com
   for file in agent-*.tar; do
     skopeo copy --all "oci-archive:$file" "docker://registry.example.com/${file%.tar}:1.4.0"
   done
   ```

3. Name your registry in the choices, as the first line of the table above says, and go on with step 2 of [the ten steps](#the-ten-steps).

An update goes the same way. Developers find in [program-libraries.md](program-libraries.md#without-internet) and [kit-typescript.md](kit-typescript.md#without-internet) how the libraries and the kit come over. A [workbench](workbench.md) gets its packages from your own mirror.

## The way into your cluster

Something in front of the Runtime takes the requests from outside, and has the certificate. Each kind has sizes and times of its own. Some are too low for the Runtime until somebody raises them: [a file of 50 MB, an answer that takes 100 seconds, and one that stays open for 10 minutes](runtime.md#behind-a-proxy).

| What leads into your cluster | In `my-values.yaml` | Who may reach the Runtime: `network.from` |
| --- | --- | --- |
| A gateway of the Gateway API: Envoy Gateway, Istio, Cilium and others | `gateway`, as in step 7. The route says that the gateway sets no end to an answer. By itself, Envoy Gateway ends each after 15 seconds | The namespace in which its pods run. For Envoy Gateway that is `envoy-gateway-system` |
| NGINX Gateway Fabric | `gateway` as well, and the two rules [below](#nginx-gateway-fabric): by itself it takes 1 MB, and waits 60 seconds | The namespace of your `Gateway` |
| Traefik, with a gateway or an Ingress | `gateway`, or `ingress` without annotations | Its namespace |
| The ingress controller of F5 for NGINX | `ingress` with the annotations `nginx.org/client-max-body-size: 50m` and `nginx.org/proxy-read-timeout: 100s` | Its namespace |
| The load balancer of Amazon (ALB) | [`ingress`](#the-load-balancer-of-amazon) | The subnets of the load balancer |
| The load balancer of Google | [`gateway`, or `ingress`](#the-load-balancer-of-google), and a rule for its times | `35.191.0.0/16` and `130.211.0.0/22`. For an internal one, its proxy-only subnet too |
| Application Gateway for Containers, of Azure | `gateway`, as in step 7: [the route says what it needs](https://learn.microsoft.com/en-us/azure/application-gateway/for-containers/server-sent-events) | The subnet that it has for itself |
| Red Hat OpenShift | `ingress`, [as it stands there](#red-hat-openshift) | The routers of OpenShift |
| `ingress-nginx` | `ingress` with the annotations `nginx.ingress.kubernetes.io/proxy-body-size: 50m` and `nginx.ingress.kubernetes.io/proxy-read-timeout: "100"` | `ingress-nginx` |

**`ingress-nginx` has come to its end.** [Kubernetes gave it up in March 2026](https://www.kubernetes.io/blog/2026/01/29/ingress-nginx-statement/): nobody repairs it any more, also not a hole in its security. The Runtime works behind it, but take another one for a new installation. To move from one to the other, switch `gateway` on beside `ingress`. Both lead to the same Runtime, so the address can move in the name service without a break.

We tried Envoy Gateway 1.10, NGINX Gateway Fabric 2.9 and Traefik 3.8 in a small cluster, each with a file of 50 MB, an answer after 100 seconds and one that stays open. What the table says about the others comes from the documents of their makers. When it is different with you, please tell us.

### With an Ingress

`ingress` takes the place of `gateway` in step 7. The certificate lies in a Secret of the cluster (`kubectl create secret tls agents-tls --cert=… --key=…`):

```yaml
ingress:
  enabled: true
  className: nginx
  annotations:
    nginx.org/client-max-body-size: 50m
    nginx.org/proxy-read-timeout: 100s
  host: agents.example.com
  tlsSecret: agents-tls
```

### NGINX Gateway Fabric

Two rules of its own, which you bring into the namespace of the Runtime with `kubectl apply`. `agents` is the name of the installation:

```yaml
apiVersion: gateway.nginx.org/v1alpha1
kind: ClientSettingsPolicy
metadata: { name: agents }
spec:
  targetRef: { group: gateway.networking.k8s.io, kind: HTTPRoute, name: agents }
  body: { maxSize: 50m }
---
apiVersion: gateway.nginx.org/v1alpha1
kind: ProxySettingsPolicy
metadata: { name: agents }
spec:
  targetRefs: [{ group: gateway.networking.k8s.io, kind: HTTPRoute, name: agents }]
  timeout: { read: 100s }
```

### The load balancer of Amazon

The AWS Load Balancer Controller makes an Application Load Balancer out of an Ingress. It finds the certificate in ACM by the name of the host:

```yaml
ingress:
  enabled: true
  className: alb
  annotations:
    # straight to the pods: the Service of the chart has no port on the machines
    alb.ingress.kubernetes.io/target-type: ip
    alb.ingress.kubernetes.io/listen-ports: '[{"HTTPS": 443}]'
    alb.ingress.kubernetes.io/healthcheck-path: /health/ready
    # without it, an answer that takes longer than a minute is lost. 120 is too long: then it sends a request into a connection that just ends
    alb.ingress.kubernetes.io/load-balancer-attributes: idle_timeout.timeout_seconds=100
  host: agents.example.com
network:
  # …with the targets of step 7
  from:
    # the subnets of the load balancer
    - ipBlock: { cidr: 10.0.0.0/20 }
    - ipBlock: { cidr: 10.0.16.0/20 }
```

### The load balancer of Google

It gives a whole answer 30 seconds, also one that is still being written. And over the Gateway API it does not know by itself how to ask whether the Runtime works. With a gateway (`gke-l7-…`), write `timeouts: null` under `gateway`, because Google does not list that field among those that it knows, and bring these two rules into the namespace of the Runtime:

```yaml
apiVersion: networking.gke.io/v1
kind: GCPBackendPolicy
metadata: { name: agents }
spec:
  default: { timeoutSec: 660 }
  targetRef: { group: "", kind: Service, name: agents }
---
apiVersion: networking.gke.io/v1
kind: HealthCheckPolicy
metadata: { name: agents }
spec:
  default: { config: { type: HTTP, httpHealthCheck: { requestPath: /health/ready } } }
  targetRef: { group: "", kind: Service, name: agents }
```

With an Ingress (`gce`), it takes the way to ask from the pods, and the time stands in a rule that the Service names:

```yaml
ingress:
  enabled: true
  annotations: { kubernetes.io/ingress.class: gce }
  host: agents.example.com
  tlsSecret: agents-tls
service:
  annotations: { cloud.google.com/backend-config: '{"default": "agents"}' }
```

```yaml
apiVersion: cloud.google.com/v1
kind: BackendConfig
metadata: { name: agents }
spec: { timeoutSec: 660 }
```

It keeps a connection for 10 minutes, and the Runtime closes one that stands still after 2. When a request comes at just that moment, [Google asks again by itself](https://docs.cloud.google.com/load-balancing/docs/https/request-distribution) where nothing is changed. Where something is changed, the Console says that no answer came.

## The name service of your cluster

The rules for the network let our pods ask for names at the pods of the name service (`k8s-app: kube-dns`), and at the addresses that NodeLocal DNSCache, LocalDNS of Azure and Cloud DNS of Google have on each machine. Some clusters have it on each machine at the address of its Service. No rule about pods fits there, and no name is found: the task that makes the tables then says "The service that knows the names of machines does not answer this program".

Look at which address a pod asks:

```sh
kubectl run names --rm -it --restart=Never --image=busybox -- cat /etc/resolv.conf
```

Write what stands behind `nameserver` into `my-values.yaml`. It takes the place of the list of the chart:

```yaml
network:
  # …with the targets of step 7
  dns:
    - ipBlock: { cidr: 172.20.0.10/32 }
```

| Your cluster | What to write |
| --- | --- |
| Amazon EKS Auto Mode | [The address in your range of Services that ends with .10](https://docs.aws.amazon.com/eks/latest/userguide/auto-net-pol.html), such as `172.20.0.10` |
| Google GKE, Standard, without Dataplane V2. From version 1.34.1 on, it has NodeLocal DNSCache by itself | [The address of `kube-dns`](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/nodelocal-dns-cache) |
| Google GKE, Autopilot, or Standard with Dataplane V2 | Nothing |
| Azure AKS Automatic, and every other cluster with Cilium whose machines have a name service of their own | `cilium: true` in place of `dns`. For Cilium, no rule about addresses fits what runs on the machine itself, so the chart makes a `CiliumNetworkPolicy` beside its rules. It opens port 53 of the own machine, and no other |
| Azure AKS Standard without Cilium | Nothing |
| Another cluster with NodeLocal DNSCache | The address of `kube-dns` |

We tried this in small clusters of our own, with Calico and with Cilium and a name service on the machine. We have no account at Amazon, Google or Azure for it: what the table says about them comes from their documents. When it is different with you, please tell us.

## Red Hat OpenShift

The ten steps hold there too, in a project that somebody makes with `oc new-project`. No administrator of the cluster has to allow anything: no `anyuid`, and no rule of your own. The chart sees that it is on OpenShift and does three things by itself:

- **The user.** OpenShift gives each project numbers of its own for its user and its files, and refuses a pod that names another one. Elsewhere our pods name the user 10001. There they name none, and run with the first number of the project under the rules `restricted-v2`, which hold for everybody.
- **The name service.** The rules for the network let the pods ask it at the port 5353 in `openshift-dns`, where it listens.
- **The way in.** OpenShift makes a Route out of the Ingress. It gets 100 seconds for an answer instead of 30, and without `tlsSecret` the certificate that the cluster has for the names below its own.

Two things are for you, in `my-values.yaml` of step 7:

```yaml
ingress:
  enabled: true
  className: openshift-default
  # a name below that of the cluster (oc get ingresses.config cluster -o jsonpath='{.spec.domain}'), or your own one with its tlsSecret
  host: agents.apps.cluster.example.com
network:
  # …with the targets of step 7
  from:
    # the routers of OpenShift, in place of ingress-nginx
    - namespaceSelector: { matchLabels: { policy-group.network.openshift.io/ingress: "" } }
```

- **Where the files are made without asking the cluster**, as `helm template` does, nobody can see that it is OpenShift. Write `openshift: true` into the choices.
- **Sealed boxes** need [gVisor](sealed-box.md#in-a-cluster), which OpenShift does not bring, and their pods name the user 65531. Let them run [at a place outside](outside-places.md) or in another cluster. The browser, the computers and the workbenches are such boxes too. Everything else works without them.

We have not installed it on a real OpenShift yet. What stands here comes from the rules that Red Hat has written down. A test holds the chart against them, and starts the program as a user whose number nobody knew before. When something is different with you, `oc get events` says which rule refused a pod: please tell us.

## When a machine fails

The replicas share the database and need nothing from each other. The work of one that is gone is taken over by the others: a step that had ended is not done again, and an action at a business system is not done twice.

A request that was on its way to a replica that is killed fails, and the next one goes to another replica. In many clusters the address of the replica goes with it: then the request does not fail, and no answer ever comes. So give each request of your programs a time limit, such as 10 seconds for a start, and let them send it again when no answer comes, with the same [`Idempotency-Key`](starts.md#a-person-or-a-program-over-the-api).

With one replica, nobody is there until a new one has started, and the runs go on then.

## Updates

1. Read what changed, and check the images as in step 1.
2. **Copy the database.** A newer version may add to the tables. The older program works with what was added, but a copy is the only way back from anything else that goes wrong. What to copy, and what happens after a restore, is in [restore.md](restore.md).
3. `helm upgrade agents ./nexgile-agents --values my-values.yaml --set-file settings=runtime.yaml --wait`

The task brings the tables up to date, and then one replica after the other is replaced. A changed file with settings is put in place by the same command. When the task fails, the old version works on.

Where agents search by meaning, no update waits for [an index over many parts](search.md#an-index-over-many-parts). A second task, `agents-indexes`, looks every 10 minutes whether one is missing and builds it while everybody works. `migration.indexes` in your values sets another time for it, or turns it off.

While both versions are there, a request goes to one or the other, and each case goes on at a replica that can go on with it. The same is true for the files of the Console: each replica puts those of its version into the object store, sealed with the encryption key, and gives out those of the last four versions from there. So a page that was open before the update goes on too. A replica of a version from before 26 December 2026 cannot read what the newer one wrote about a run, and answers `500` when somebody decides or opens such a run. Nothing is lost: press once more, at the latest when all replicas are replaced.

To go back, `helm rollback agents`: the older program starts on the tables of the newer one and writes `database_is_newer` into its log. When it stops with `newer_database` instead, that version asked for more, and what changed says so: stop the Runtime (`kubectl scale deployment/agents --replicas 0`), [bring back the copy of the database](restore.md#bring-it-back), and install the older version ([which versions work with which tables](database.md#versions)).

What the newer version did meanwhile stays, and the older one works with it, with these exceptions:

- **A case that began on the newer version can stand still** until that version is back, when it needs something that the older one does not have. Its log names such a run in the line `run_has_no_program`, and the Console shows it under **Problems** as "This version of the Runtime cannot go on with it". It goes on by itself when that version is back. To let the step go again does not help there. The cases that were open before the update go on. Versions from before 29 December 2026 cannot wait like this: they end a case as failed (`cannot_run`) when its release has something that they do not know, such as a new kind of step, and take its open questions back. Start such a case again when the newer version is back, and do not let its step go again: nobody would be asked.
- **A package whose active release has something that the older one does not know** takes no new work there. Each start is refused with `release_unusable`, and the log says `release_not_read`. Make the release from before active until the newer version is back.
- **Events that the newer version wrote** stand in the run with the words that a newer version wrote them, and [the check of the record](record.md#check-it) says that only that version can check them. That is no sign that somebody changed something. Versions from before 26 December 2026 cannot do this yet: they say "it was changed after it was written", do not show the events of such a run (`500`), and stop the stream of the record to your own system there. All of it is right again when the newer version is back.
- A decision record of such a run is made by the newer version only.
- **A word that only the newer version knows**, such as the role of an access key or the state of a channel, stands in the lists and on the pages as that version wrote it, without a text of its own, and the log names it (`answer_has_newer_words`). An access key with such a role may do nothing there. Versions from before 1 January 2027 cannot do this: a list with such a word answers `500` until the newer version is back.

A version from before migration 0035 does not know the actions of a case that was [forgotten](record.md#delete-the-personal-data-of-one-case) since the update, nor those of records that were deleted since. When the same work comes again, it would do such an action a second time. So look at `case.forgotten` and `records.deleted` in the record of each area before you go back that far.

### A newer PostgreSQL

The Runtime works with PostgreSQL 16, 17, 18 and 19. Cases that are open go on after the change, with the same tables, rights and rules about rows. The object store and the keys stay as they are.

1. Stop the Runtime: `kubectl scale deployment/agents --replicas 0`. **Copy only what stands still.** With a copy from before that, the Runtime would do what it does [after a restore](restore.md#what-the-runtime-does), because work is missing in it.
2. Bring the database to the newer version, in one of two ways:
   - **In its place**, with the major version upgrade of Amazon RDS or Azure, or with `pg_upgrade` on a server of your own. Make a copy first.
   - **On another server.** Make the roles and the empty database of [step 2](#2-make-two-logins-for-the-database) there. Then copy with the programs of the newer version, with [the two commands for a copy](restore.md#a-copy-with-pg_dump) and the login of the owner. Everything in the database is in this file: delete it when the Runtime works. Put the new address into the two Secrets `agents-env` and `agents-owner` and into the rules of the network in `my-values.yaml`.
3. Start the Runtime with the command of an update: `helm upgrade agents ./nexgile-agents --values my-values.yaml --set-file settings=runtime.yaml --wait`. Do not leave it out after an upgrade in its place: its task also has PostgreSQL look at the tables (`analyze`), of which it knows nothing or little after the change. Until then a page can take many seconds.

Both ways were tried on 29 December 2026 from 16 to 18 and to 19, with the two logins of step 2, but not at Amazon or Azure. A [test](../../infra/agent-runtime/__tests__/upgrade.test.ts) moves a database while a case stands at every place at which one can wait.

## Take it away

```sh
helm uninstall agents
```

First [take back what it has in other systems](close-an-area.md#the-end-of-a-whole-runtime), as long as it still has the keys. The command ends the Runtime and takes away everything the chart has made. Your Secrets, your database and your bucket stay. When nobody needs the record of the runs any more: `kubectl delete namespace nexgile-agents`, drop the database `nexgile_agents` and the three roles, and delete the bucket.
