# The file of one customer (a made-up one). Copy it to <name>.tfvars beside it, which
# Git ignores: a customer's name, account and addresses do not belong into this
# repository. infra/tofu/single-customer/variables.tf says what each value means.
#
#   tofu plan -var-file=customers/<name>.tfvars

customer = {
  # One to six lowercase letters and digits; it is in every name, so it stays for good.
  name = "shop1"

  # The account that holds the installation: 12 digits.
  account = "111111111111"

  # Where it runs, and the region of the second copy of the database and the files.
  region        = "eu-central-1"
  zones         = ["eu-central-1a", "eu-central-1b"]
  backup_region = "eu-west-1"

  # People open app.<domain>. What an agent made is shown from frames_domain, which
  # has to be another registered domain.
  domain        = "nexgile.shop.example"
  frames_domain = "nexgile-shown.example"

  # Who may work on the cluster: IAM roles.
  administrators = ["arn:aws:iam::111111111111:role/installers"]

  # The version that runs. Both lines stay away until the images are in the
  # installation's own registry (the guide, step 4).
  platform_image = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  runner_image   = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/cloud-runner@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"

  # The company's sign-in (OpenID Connect), and no other way in beside it.
  sign_in = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }

  # Warnings go out at 50, 80 and 100 percent, and when the month is heading past it.
  # bun scripts/single-customer-cost.ts works the sum out from today's price lists.
  monthly_budget_usd = 4000
  alert_recipients   = ["it@shop.example"]

  # Everything else has a default. The most used ones:
  #
  # previews_domain = "shop-previews.example"   # previews of apps, on a third registered domain (the guide, "Previews of apps")
  # size    = "medium"                  # small (up to 50 people), medium (250), large (1,000)
  # sizes   = { max_hosts = 6 }         # single numbers over those of the size
  # mail    = { service = "own", from = "Nexgile <code@shop.example>" }
  # proxy   = { url = "http://proxy.shop.example:3128", direct = [".shop.example"] }
  # telemetry_endpoint = "https://watch.shop.example"
  # settings = { GITHUB_APP_ID = "1", GITHUB_APP_SLUG = "nexgile-shop", GITHUB_APP_CLIENT_ID = "Iv1" }
  # secrets  = ["GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_CLIENT_SECRET", "GITHUB_APP_WEBHOOK_SECRET"]
  # administrator_addresses = ["198.51.100.7/32"]   # while somebody works on the cluster from there
}
