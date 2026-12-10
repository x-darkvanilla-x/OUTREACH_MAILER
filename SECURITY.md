# Security Policy

## Credential Storage

- `OutreachUI` stores your Gmail address and 16-character Google App Password outside the repository in `%APPDATA%\OutreachUI\config.json` on Windows.
- The App Password is encrypted using **Windows DPAPI** (`CurrentUser` scope) so it can only be decrypted by your Windows user account on the same machine.
- Never commit `Data.json`, `resume.pdf`, `config.json`, `ClientData/`, `Jobs/`, or `.env` files. These are ignored in `.gitignore`.

## Reporting a Vulnerability

If you discover a security issue (such as credential leakage, path traversal, or XSS in the compose UI):

1. **Do not** open a public GitHub issue with exploit details.
2. Report it privately via GitHub Security Advisories (the **Security -> Advisories -> New draft security advisory** tab in this repository).
3. Include steps to reproduce, affected files, and potential impact. We will acknowledge receipt and work on a fix as quickly as possible.
