# Security Policy

## Reporting a Vulnerability

We take security seriously. If you discover a security vulnerability in Nexgile Code, please report it responsibly.

### How to Report

**Please do NOT report security vulnerabilities through public GitHub issues.**

Instead, email **<security contact>**. Only the security team at Nexgile Technologies Pvt Ltd reads it. This policy is published at <https://code.nexgile.com/security>, and <https://code.nexgile.com/.well-known/security.txt> names the same address.

Members of the Nexgile Code repository can also report privately through GitHub: open the [Security tab of the repository](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/security) and choose **Report a vulnerability**.

Include the following information:
- Description of the vulnerability
- Steps to reproduce the issue
- Potential impact
- Any suggested fixes (optional)

### What to Expect

- **Acknowledgment**: We will acknowledge receipt within 48 hours
- **Initial Assessment**: We will provide an initial assessment within 7 days
- **Resolution Timeline**: We aim to resolve critical issues within 30 days

### Scope

This policy applies to:
- The Nexgile Code desktop application
- The `@nexgile/*` packages in this repository
- The official Nexgile Code repository

Nexgile Code is based on Craft Agents by Craft Docs Ltd. A vulnerability that also affects the upstream Craft Agents project should be reported to Craft Docs Ltd. as well, following the upstream project's own security policy.

### Out of Scope

- Third-party dependencies (report to their maintainers)
- Social engineering attacks
- Denial of service attacks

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
