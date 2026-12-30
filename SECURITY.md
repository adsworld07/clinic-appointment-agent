# Security policy

## Reporting a vulnerability

Please do not open a public issue. Use **Report a vulnerability** on this repository's **Security** tab, which reaches the maintainer privately. Include the steps to reproduce it and what an attacker could do. Never include real patient data.

Only the latest version on the `main` branch gets fixes.

## If you run it yourself

- `docker-compose.yml` and `pnpm demo` use published passwords and are for your own computer only. Use [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for a server.
- You are responsible for the data you store and for the law that applies to you. This project makes no claim of regulatory compliance.

How the app protects data is described in [docs/SECURITY.md](docs/SECURITY.md). What it does not do yet is in [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).
