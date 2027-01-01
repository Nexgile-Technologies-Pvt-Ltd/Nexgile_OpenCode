people = {
  "sara@acme.test" = { role = "admin", teams = ["Shop"] }
  "tom@acme.test"  = { teams = ["Shop", "Support"] }
  "lena@acme.test" = { role = "viewer", teams = ["Support"] }
}

teams = {
  Shop    = { about = "The shop and its orders", budget_usd = 600 }
  Support = { about = "Whoever answers customers", budget_usd = 200 }
}

repositories = {
  "acme/shop-demo" = { team = "Shop", rules = "Careful" }
}

project = "01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10"
