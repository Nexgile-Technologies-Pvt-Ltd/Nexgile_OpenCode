resource "nexgile_security_source" "sonar" {
  kind    = "sonarqube"
  address = "https://sonar.example.com"
  key     = var.sonar_key
}
