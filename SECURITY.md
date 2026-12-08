# Security policy

## Supported releases

Security fixes target the latest published GoooSlate version. Update to the latest version before reporting an issue. There is no guaranteed response or remediation deadline.

## Reporting a vulnerability

If the repository offers GitHub's “Report a vulnerability” feature under Security, use that private reporting channel. Include the affected version, a minimal reproduction, impact and a proposed fix if available. Do not include working API keys or private web content.

If private reporting is unavailable, open an issue asking the maintainer to establish a private contact channel. Do not post exploit details or credentials publicly. Maintainers should enable private vulnerability reporting before the first public release.

## Credentials and trust boundaries

API keys are user-provided and stored locally without additional extension-managed encryption. They must never be added to the repository, release archives, content-script messages or logs. Use fake keys and local mock providers in tests. If a key is accidentally exposed, revoke it with the provider; removing a Git commit is insufficient.

Configured API providers are recipients of page text and authentication data. A malicious or compromised provider can misuse what it receives. Page content, translation output and error bodies must be treated as untrusted text. Runtime messages that change credentials or clear data are restricted to extension pages.

See PRIVACY.md for the extension's data handling and deletion behavior.
