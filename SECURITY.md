# Security Policy

## Reporting a Vulnerability

We take security seriously. If you discover a security vulnerability in Nexgile Code or in Nexgile's hosted products, Cloud and Specs, please report it responsibly.

### How to Report

**Please do NOT report security vulnerabilities through public GitHub issues.**

Instead, email **security@nexgile.com**. Only the security team at Nexgile Technologies Pvt Ltd reads it. This policy is published at <https://code.nexgile.com/security>, and <https://code.nexgile.com/.well-known/security.txt> names the same address.

Members of the Nexgile Code repository can also report privately through GitHub: open the [Security tab of the repository](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/security) and choose **Report a vulnerability**.

Include the following information:
- Description of the vulnerability
- Steps to reproduce the issue
- Potential impact
- Any suggested fixes (optional)

### What to Expect

- **Acknowledgment**: We will acknowledge receipt within 48 hours
- **Initial Assessment**: We will provide an initial assessment within 7 days
- **Resolution Timeline**: We aim to resolve critical issues in the desktop app within 30 days

For the hosted products, Cloud and Specs, we fix a confirmed vulnerability within these times from the initial assessment, by its severity (the CVSS base score, adjusted for how exposed the affected part is):

| Severity | Fixed within |
| -------- | ------------ |
| Critical | 7 days |
| High | 30 days |
| Medium | 90 days |
| Low | best effort |

We tell you when it is fixed, and we credit you when it is published, if you want.

### Scope

This policy applies to:
- The Nexgile Code desktop application
- The `@nexgile/*` packages in this repository
- The official Nexgile Code repository
- Nexgile Cloud, the hosted product: the web app, its API (platform-api), the runners that run each workspace, and the Nexgile GitHub App
- Nexgile Specs, the hosted product: the specs service and its MCP endpoint (`/mcp`)

Nexgile Code is based on Craft Agents by Craft Docs Ltd. A vulnerability that also affects the upstream Craft Agents project should be reported to Craft Docs Ltd. as well, following the upstream project's own security policy.

### Out of Scope

- Third-party dependencies (report to their maintainers)
- Social engineering attacks
- Denial of service attacks

### Testing the Hosted Products

To test Cloud or Specs, use only accounts and organisations that are yours. While the products are in beta, sign-up is limited to an allow-list: ask at security@nexgile.com for a test organisation, and say what you want to test.

When you test:
- Never access, change or delete another customer's data. If you reach it by accident, stop, do not keep a copy, and tell us what you saw.
- No denial of service, load tests or spam, and no social engineering of our staff or customers.
- Do not try to leave your workspace's sandbox to reach Nexgile's own infrastructure beyond what your report needs to show; stop at the first proof and tell us.
- Give us the time above to fix it before you tell anyone else.

### Safe Harbour

If you research in good faith and follow this policy, we consider your research authorised, we will not take legal action against you for it, and we will not ask anyone else to. If a third party takes action against you over research that followed this policy, we will make it known that it was authorised. If you are unsure whether something is allowed, ask at security@nexgile.com first.

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| Latest  | :white_check_mark: |
| < Latest | :x:               |

We only provide security updates for the latest version. Please keep your installation up to date.

## Security Best Practices

When using Nexgile Code:

1. **Keep credentials secure**: Never commit `.env` files or credentials
2. **Use environment variables**: Store secrets in environment variables
3. **Review permissions**: Be cautious with the "Execute" permission mode
4. **Update regularly**: Keep the application updated

## Acknowledgments

We appreciate responsible disclosure and will acknowledge security researchers who report valid vulnerabilities (with their permission).
