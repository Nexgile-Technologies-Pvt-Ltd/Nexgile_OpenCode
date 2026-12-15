---
owner: OPS-11
last_reviewed: 2026-12-15
alerts: []
---
# Runner hosts: drain, replace, a volume stuck attaching, the provider's quota

Status: Draft (OPS-11, [#437](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/437)). Started
by people, for the Kubernetes runner hosts (`RUNNER_PROVIDER=kubernetes`). How the binding works is
[runner-hosting.md](../cloud/runner-hosting.md#the-kubernetes-binding-ops-11-m2). How PLT-07 restarts and gives up is
[workspaces-and-runners.md](../cloud/workspaces-and-runners.md). Alerts land in
[runner-start.md](runner-start.md) (`RunnerStartFailures`, `RunnerCreateP95`, `RunnerWakeP95`) or
[capacity.md](capacity.md) (`RunnersNearCapacity`), and those runbooks send you here when the cause is a host, a volume
or a quota.

## Before you start

- **Who.** An engineer with cluster admin (`cluster.admin_identities`,
  [infrastructure.md](../cloud/infrastructure.md#who-has-which-role)). The operator and support roles cannot change
  nodes. On AWS, run `aws eks update-kubeconfig --name nexgile-<env>` with the engineers' Identity Center role.
- **Names.** These are the defaults; platform-api's `RUNNER_K8S_*` settings name them.
  - The namespace is `nexgile-runners` (`RUNNER_K8S_NAMESPACE`).
  - Hosts are the nodes labelled and tainted `nexgile.com/host-pool=runners` (`RUNNER_K8S_HOST_POOL`). On AWS they
    come from the Auto Mode NodePool `nexgile-runners`.
  - A workspace's volume claim is `nexgile-ws-<workspace id>`. Its runner pod is `nexgile-runner-<instance id>` and its
    egress gateway pod is `nexgile-runner-<instance id>-egress`. Both carry the label
    `nexgile.com/volume=nexgile-ws-<workspace id>`.
- **The workspace's row.** Read it as in [runner-failed.md](runner-failed.md):
  `select state, state_reason, restart_count, provider_errors, retry_at, provider_ref from workspaces where id = '<id>';`.
- **What happens by itself.** Runner and gateway pods are bare pods with no controller, so nothing in Kubernetes
  moves them. A runner pod is `restartPolicy: Never`, and only it mounts the claim; the gateway mounts none.
  - When a running workspace's runner pod is gone, has ended or was evicted, PLT-07's reconciler starts a new runner
    instance on the same volume (`crash_restart`), with a new runner pod and a new gateway pod. It goes on any host with
    room in the volume's zone.
  - The old instance's gateway pod and spec stay until the orphan sweep removes them, `RUNNER_ORPHAN_GRACE_SECONDS`
    (an hour by default) after the crash.
  - After `RUNNER_MAX_RESTARTS` (3) crashes in 10 minutes PLT-07 gives up (`failed`, `crash_loop`), and the workspace's
    owner presses **Start**.
  - The claim and the volume are kept in every case.
- **Never** do any of these:
  - delete a `nexgile-ws-*` claim or its PersistentVolume (reclaim `Retain`: the disk stays, but the workspace loses
    its link to it);
  - create a second claim for a volume;
  - edit a runner pod;
  - force-delete a pod, or detach a volume, of a host that may still be running.

  Two runners writing one volume is the failure that RUN-04's lease and `RunnerVolumeOfAnotherWorkspace` exist for.

## Drain a host

Use this before maintenance of one host, for a host that misbehaves but still answers (slow disk, kernel errors), or to
take a host out of the pool. Auto Mode drains hosts itself when it replaces them: for a new node image, and when a host
reaches its maximum lifetime of 21 days. The same restarts follow, and you have nothing to do.

1. Stop new runners landing on it: `kubectl cordon <node>`.
2. See what runs there:

   ```bash
   kubectl get pods -n nexgile-runners --field-selector spec.nodeName=<node> -L nexgile.com/volume -o wide
   ```

3. Move the runners.
   - **If it can wait:** leave them. Runners stop when their workspaces go idle (RUN-08) and wake on other hosts.
     Auto Mode removes the host 10 minutes after it is empty (`consolidateAfter`). Look at step 2 again later.
   - **If it cannot wait:** delete the runner pods one at a time, with the stop's grace:
     `kubectl delete pod -n nexgile-runners <runner pod> --grace-period=60`. The runner gets SIGTERM and flushes, then
     PLT-07 starts it on another host as above. Once the workspace runs again (step 4), delete the old instance's
     gateway pod too, `nexgile-runner-<old instance id>-egress`. Otherwise it keeps the host from being empty until the
     orphan sweep.
   - **For every pod at once** (a host with few runners, or one that must go now):
     `kubectl drain <node> --ignore-daemonsets --delete-emptydir-data --force --grace-period=60`.
     Without `--force`, `kubectl drain` refuses runner and gateway pods because they have no controller.
   - Each move counts as one crash restart. A workspace that already crashed twice in the last 10 minutes ends
     `crash_loop`; its owner then presses **Start**.
4. Check each moved workspace:
   - Its new runner pod runs on another host:
     `kubectl get pods -n nexgile-runners -l nexgile.com/volume=nexgile-ws-<workspace id> -o wide`.
   - Its row is `running` again.
   - A new pod that stays `Pending` is the next section.
5. When step 2 lists no runner or gateway pod, give the host back (`kubectl uncordon <node>`) or remove it (the next
   section, step 2).

## Replace a host

Use this for a host that is `NotReady` or `Unknown` for more than 5 minutes, one whose retirement the cloud has
scheduled, or a broken one that a drain does not fix.

A host that stops answering does not free its runners by itself. After about 5 minutes Kubernetes marks its pods for
deletion, but they stay `Terminating` until the host answers or is removed. The binding reads them as `stopping`, and
each workspace's new runner cannot start: its claim is `ReadWriteOncePod` and its volume is still attached to the lost
host.

1. Cordon it, if it is not already: `kubectl cordon <node>`.
2. **If it still answers** (`Ready`): drain it as above, then remove it.
   - On AWS: `kubectl delete node <node>`. Auto Mode's finalizer drains whatever is left, terminates the instance, and
     starts a new host when pending runners need one.
   - On GCP, Azure and OCI (OPS-17's conformance runs only): delete the node through its node pool, then check that the
     pool is back to its size.
3. **If it does not answer:**
   1. Find its instance and whether it still runs. Get the id from `kubectl get node <node> -o
      jsonpath='{.spec.providerID}'` (on AWS `aws:///<zone>/<instance id>`). Then, on AWS:
      `aws ec2 describe-instances --instance-ids <instance id> --query 'Reservations[].Instances[].State.Name'`.
   2. While it runs, its runners may still be writing, so touch none of its pods or volumes. Remove it with
      `kubectl delete node <node>`, and Auto Mode terminates the instance. On the other clouds, use the node pool's
      delete. Then wait until the instance reads `terminated`.
   3. Once the node object has gone, Kubernetes removes the pods it held and detaches their volumes.
   4. If the node object stays although the instance is confirmed off (a stuck finalizer, or another cloud), mark it
      out of service:
      `kubectl taint nodes <node> node.kubernetes.io/out-of-service=nodeshutdown:NoExecute`. Kubernetes then deletes
      its pods and detaches its volumes at once
      ([non-graceful node shutdown](https://kubernetes.io/docs/concepts/cluster-administration/node-shutdown/#non-graceful-node-shutdown)).
      Never use this on a host that may still be running.
4. Check, as in the drain's step 4, that every workspace that ran there runs again on another host.
   - Workspaces that ended `failed` while the host was lost (`start_timeout` or `crash_loop`) start again when their
     owners press **Start** ([runner-failed.md](runner-failed.md)). Tell the people; do not start them yourself.

## A volume stuck attaching

Use this when a workspace stays `starting` and ends `failed` with `start_timeout` or `provider_error`, while its runner
pod is `Pending`. The pod is either not scheduled (the binding reports `created` with the scheduler's reason) or on a
host and stuck in `ContainerCreating`.

1. Read its pods, its events and who holds the volume:

   ```bash
   kubectl get pods -n nexgile-runners -l nexgile.com/volume=nexgile-ws-<workspace id> -o wide
   kubectl describe pod -n nexgile-runners <runner pod>
   kubectl describe pvc -n nexgile-runners nexgile-ws-<workspace id>
   kubectl get volumeattachments -o custom-columns=PV:.spec.source.persistentVolumeName,NODE:.spec.nodeName,ATTACHED:.status.attached
   ```

   - `describe pod` ends with the pod's events.
   - `describe pvc` names the pod using the claim under "Used By" and the volume under "Volume".
2. Act on what the events say.
   - **The volume is held by another pod.** Unscheduled with "ReadWriteOncePod access mode already in-use by another
     pod", or a `Multi-Attach error`.
     - If "Used By" names a pod on a host that does not answer, follow "Replace a host", step 3.
     - If it names this workspace's old runner, `Terminating` on a healthy host, it is finishing its grace
       (`RUNNER_STOP_GRACE_SECONDS`, 60 s). Wait.
     - Anything else is a bug: do not delete the pod; escalate.
   - **The attach is slow or refused.** `FailedAttachVolume` with a timeout, or `FailedMount`.
     - Read the disk's state at the cloud. The disk's id is the PersistentVolume's `spec.csi.volumeHandle`; on AWS,
       `aws ec2 describe-volumes --volume-ids <id> --query 'Volumes[].[State,Attachments]'`.
     - `in-use` on another instance: that is the previous host, so follow "Replace a host".
     - `available`, but no attach starts: it is the CSI driver. Its errors are in the pod's events.
   - **No host with room in the volume's zone.** "volume node affinity conflict", or "didn't match PersistentVolume's
     node affinity". Auto Mode adds a host in that zone within `max_hosts`. At `max_hosts`, see the next section.
   - **Every host in the zone is at its instance type's volume limit.** "exceed max volume count". Auto Mode adds a
     host, as above.
3. Once the volume is attached, the next start succeeds. A workspace still retrying starts by itself; a `failed` one
   starts when its owner presses **Start**.

## The provider's quota reached

Use this when `RunnerStartFailures` fires with `provider_error`, `runner_provider_errors_total` rises, or runner pods
stay `Pending` while no host is added.

Three limits can be reached, and each shows differently:

- **A ResourceQuota in the runners' namespace.** runner-hosts creates none; someone added one.
  - The API server refuses the pod with 403 "exceeded quota", and the binding answers `quota`.
  - PLT-07 tries again after 15 s, 30 s, 60 s, then every 5 minutes, and ends the workspace `failed` with
    `provider_error` after `RUNNER_START_TIMEOUT_SECONDS`.
  - Check with `kubectl describe resourcequota -n nexgile-runners`.
- **The pool's `max_hosts`.** On AWS this is the NodePool's CPU and memory limits.
  - Pending runner pods stay unscheduled, their events say the pool's limits are exceeded, and no host is added.
  - Compare `kubectl get nodepool nexgile-runners -o jsonpath='{.status.resources}'` with `.spec.limits`.
- **The cloud account's quota.** On AWS this is the On-Demand vCPU quota of the instance family, EBS storage or
  snapshots.
  - Auto Mode tries and fails to start a host. `kubectl get nodeclaims` shows one that is not `Ready`, and
    `kubectl describe nodeclaim <name>` says why: `VcpuLimitExceeded` is the quota. `InsufficientInstanceCapacity` is
    AWS out of that type in the zone, not a quota.
  - For a volume that cannot be made, the claim stays `Pending` with `ProvisioningFailed` events.

Steps:

1. Find which limit it is, with the checks above.
2. Stop new failures.
   - Lower `PLATFORM_MAX_RUNNING_RUNNERS` to what fits ([capacity.md](capacity.md)). People are then told to try again
     in a minute instead of their workspaces failing.
   - If creates and wakes still fail, turn off `cloud.workspace.create` and `cloud.runner.wake`
     ([kill-switches.md](kill-switches.md)) and say so on the status page.
3. Raise the limit.
   - **`max_hosts`:** change `runner_hosts.max_hosts` in `infra/tofu/envs/<env>/terraform.tfvars` (staging 4,
     production 20), reviewed and applied like any change
     ([infrastructure.md](../cloud/infrastructure.md#changing-an-environment)). Stay within the account's quota, and
     raise the budget in the same change (capacity.md).
   - **The account's quota:** the account's holder asks the cloud for an increase (Service Quotas on AWS). That is
     Aryan until #580 names someone, and it can take hours to days.
   - **A ResourceQuota:** raise or remove it, with whoever added it.
4. Lift the kill switches and the cap.
   - Workspaces still retrying start at their next try, at most 5 minutes later.
   - `failed` ones start when their owners press **Start** ([runner-failed.md](runner-failed.md)).

## When to escalate

- **A host that does not answer and whose instance cannot be confirmed off:** force nothing. Raise SEV2, page the
  second person and open a case with the cloud.
- **Any sign that two runners used one volume** (`RunnerVolumeOfAnotherWorkspace`, or RUN-04's `lease_*` results in
  `runner_volume_claim_total`): page, and follow [runner-volume-claim.md](runner-volume-claim.md).
- **A zone lost:** its workspaces' volumes cannot attach in another zone. They wait for the zone, or are restored
  from their latest snapshot at the owner's request ([backups.md](../cloud/backups.md#workspace-volumes)). This is
  SEV2.
- **A quota only the account's holder can raise:** tell Aryan the quota's name and the number needed.
- **More than 20% of starts failing for 15 minutes:** use the severities in [runner-start.md](runner-start.md).
