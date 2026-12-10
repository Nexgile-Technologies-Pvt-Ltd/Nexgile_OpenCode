# Pre-promotion checks

Each `*.ts` file in this folder (tests aside) is a check that a release must pass before it is promoted to
production (OPS-03 step 6). `scripts/deploy/deploy.ts promote` runs them in name order, after the promotion pull
request's approval check and before any image is copied to the production registry:

    bun infra/deploy/promotion-checks/<file>.ts --manifest <release manifest file>

from the repository root, with the promotion job's environment. Exit 0 lets the promotion go on; any other exit
code stops it, so print the reason. A check reads what it needs from the manifest (`sha`, the image digests) and
never prints a secret.

Registered checks: none yet. OPS-12 adds "the last staging isolation run is green and under 24 hours old".
