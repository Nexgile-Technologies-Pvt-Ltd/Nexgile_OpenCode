data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

# Commands that work on the shop take a role at Amazon. No key is saved: the trust policy of the role names the subject.
resource "nexgile_cloud_sign_in" "amazon" {
  name = "Amazon, read only"
  settings = {
    cloud  = "aws"
    role   = "arn:aws:iam::123456789012:role/nexgile-readonly"
    region = "eu-central-1"
  }
  repository_ids = [data.nexgile_repository.shop.id]
}
