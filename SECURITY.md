# Security and publication checks

- Treat environment files, signing keys, database files, device exports, logs, captures, host names, IP addresses and screenshots as private. Inventory exports can contain notes and network topology.
- Never put secrets in client variables. Grant the monitoring account only the read permissions it needs. Confirm the endpoint before supplying an API token. Keep TLS verification enabled.
- Web configuration lets administrators connect the backend to internal HTTPS services. Set `ZABBIX_ALLOWED_ORIGINS` to trusted origins, restrict outbound traffic, and limit access to Admin. Prefer environment-managed credentials when only server operators should select the endpoint. Never log API request bodies. Protect the encryption key separately from SQLite backups.
- Use HTTPS and restrict access at a trusted reverse proxy. Set appropriate authentication request limits there. Restrict filesystem access to server configuration and backups.
- Run `node scripts/check-public.mjs` before publishing. Review the Git diff and history as well. Pattern checks can miss identifying data and unusual secrets.
- Report suspected vulnerabilities privately to the repository owner. Remove identifying details and rotate any exposed credentials.
