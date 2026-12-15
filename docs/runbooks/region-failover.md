---
owner: OPS-06
last_reviewed: 2026-12-10
alerts: []
---
# Fail over to the backup region

Status: Draft (OPS-06, #496). Bringing an environment back in its backup region when its primary region is lost.
Targets: sign-in, the web app, the API and Specs within 8 h, losing at most 1 h of the database and of `objects`;
every workspace volume within 24 h, from its daily copy ([docs/cloud/backups.md](../cloud/backups.md#recovery-targets)).
The quarterly game day on staging runs these steps and logs them in [dr-drill-log.md](dr-drill-log.md).

## When to use it

Only when the provider confirms a regional outage that will outlast the RTO, or the region's data is gone. A partial
outage (one service, one zone) is not a region loss: the standby and the provider's own failover handle a zone. The
decision is the incident commander's, with the owner of OPS-06 (or Aryan) agreeing; write down who decided and when.

What is already in the backup region (us-west-2 for Nexgile's AWS environments) before anything happens:

| Copy | How it gets there | RPO |
|---|---|---|
| The database's automated backups and transaction logs | RDS cross-region automated backups (`postgres` module) | 1 h |
| Daily database snapshots | AWS Backup's copy to the vault `nexgile-<env>-copies` | 24 h |
| The daily dump | the backup account's bucket `nexgile-<env>-backups` | 24 h |
| `objects` | S3 replication to the replica bucket (`OBJECT_STORAGE_REPLICA_BUCKET`) | minutes |
| Workspace volumes | the daily copies of the snapshot job (`BACKUP_REGION`) | 24 h |
| Platform secrets and the KMS keys | Secrets Manager replicas and multi-Region replica keys (`kms` and `secrets` modules) | 0 |
| Images | the registry's replication (OPS-03), or a rebuild from the release manifest's commit | 0 |

## Steps

1. **Declare** a SEV1 (OPS-04's incident process), name the incident commander, and post the status page's incident
   start ([comms-templates.md](comms-templates.md)). Tell customers that sign-in comes back first and workspaces
   follow.
2. **Freeze deploys** to the environment (the `cloud-deploy` workflow's environment, disabled), so nothing deploys into
   the lost region while it comes back.
3. **Bring up the platform in the backup region.** In `infra/tofu/envs/<env>/`, copy `terraform.tfvars` to
   `failover.tfvars` with `region` set to the backup region and `backup_region` to the lost one (copies resume when it
   is back), and apply into a new state (`-backend-config=key=<env>-failover/terraform.tfstate`) without the database
   first: `tofu apply -var-file=failover.tfvars -exclude=module.postgres`. The network, keys, secrets (their replicas),
   registry, buckets and services come up; platform-api waits for its database.
4. **Restore the database** from its copy in the backup region, to the latest time the copy holds, as the instance the
   failover state expects:

   ```sh
   aws rds describe-db-instance-automated-backups --region <backup region> --db-instance-identifier nexgile-<env>
   aws rds restore-db-instance-to-point-in-time --region <backup region> \
     --source-db-instance-automated-backups-arn <the copy's ARN> --use-latest-restorable-time \
     --target-db-instance-identifier nexgile-<env> --db-subnet-group-name nexgile-<env> \
     --vpc-security-group-ids <the postgres group of the failover state>
   ```

   The latest restorable time is the RPO achieved; write it down. Then `tofu import module.postgres.aws_db_instance.this
   nexgile-<env>` into the failover state and apply everything: the standby, deletion protection and backups come back.
   Without the copy (older than its window, or lost), restore the newest daily snapshot from the vault, or the newest
   dump of the backup account ([restore-database.md](restore-database.md)): an RPO of 24 h.
5. **Check the database:** `bun infra/dr/verify-db.ts --endpoint <URL> --no-smoke` (as in the drill).
6. **Point `objects` at its replica:** set `OBJECT_STORAGE_BUCKET` and `OBJECT_STORAGE_REGION` (and
   `OBJECT_STORAGE_ENDPOINT` where set) to the replica bucket in the backup region, and unset
   `OBJECT_STORAGE_REPLICA_*` until the lost region is back ([object-storage.md](../cloud/object-storage.md#the-replica)).
7. **Deploy the last release** that ran in the environment, by its manifest, with OPS-03's workflow pointed at the
   failover environment ([deploy.md](../cloud/deploy.md)): the same images by digest, the same web build. Do not deploy
   a newer commit during a failover.
8. **Switch DNS:** the failover state's `dns` module points `app`, `api` and `frames` at the backup region's load
   balancer and CDN. Check sign-in, the web app, `GET /readyz` and starting a task in a test organisation.
9. **Volumes** come back on each workspace's next start: a workspace without a volume in the backup region is restored
   from its newest copy there ([restore-workspace.md](restore-workspace.md)); restore the most active organisations'
   workspaces first. Running workspaces lose at most the day since their copy.
10. **Close out:** the status page's resolved text, the timeline, the RPO and RTO achieved per store, and a drill-log
    entry (for a game day) or a postmortem (for a real loss).

**Going back** to the primary region, once it is back, is the same procedure the other way round, planned in a
maintenance window, with the database restored from the backup region's copies (they now run the other way).

## When to escalate

- Any step blocked for more than 30 minutes (for example the copy's restore refused): the incident commander decides
  whether to fall back to the 24 h copies; tell customers the larger loss.
- Customer data in the lost region may have been exposed rather than lost: [security-incident.md](security-incident.md)
  and [data-breach.md](data-breach.md).
