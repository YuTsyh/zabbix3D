# Security

## Report a problem privately

Please keep potential vulnerabilities out of public issues and pull requests. Use **Security → Report a vulnerability** on GitHub if private reporting is available, or contact the maintainer privately. Send the affected version, deployment method, impact and minimal reproduction with fictional data.

## Protect a deployment

- Keep the dashboard on a trusted network. Use HTTPS, restrict access and rate-limit authentication requests at a trusted reverse proxy. Trust forwarded IP headers only from that proxy.
- Use unique, long account passwords. The application requires a nonempty password and does not enforce a minimum length beyond that. Restrict administrator access. Administrators can replace inventory and configure monitoring.
- Give Zabbix tokens only the host and read permissions needed. Web configuration lets administrators contact internal HTTPS services from the backend. Restrict outbound connections and set `ZABBIX_ALLOWED_ORIGINS`. Use server-managed credentials when only server operators should control the endpoint.
- Keep TLS verification enabled. Never expose tokens through browser variables or request logs. Restrict file permissions for the database, signing keys, encryption keys and initial password file. Keep backup keys separate from the database.

## Keep private data out of Git

Treat databases, environment files, API responses, inventory exports, logs and real screenshots as private. A v3.0 export omits connection credentials but can disclose host names, IDs, wiring, contracts, custom item keys and notes. Never store credentials in these fields.

Only use the disconnected Demo Lab for public images. Run `node scripts/check-public.mjs` and review the staged diff and repository history before publishing. Inspect GitHub issues, pull requests, Actions artifacts, logs and release attachments separately. If a credential was exposed, revoke or rotate it promptly.

## 安全回報

請透過 GitHub 的私人漏洞回報功能或私下聯繫維護者。請勿在公開議題貼上正式環境截圖、日誌、備份、IP、權杖或密碼。即使 JSON 備份未包含連線憑證，設備名稱、備註、合約與接線仍可能揭露內部資訊。
