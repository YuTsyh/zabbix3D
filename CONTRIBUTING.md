# Contributing

Use [Demo Lab](README.md#try-demo-lab) to reproduce issues. Reports and pull requests in English or Traditional Chinese are welcome.

## Report a bug

Include the commit or version, browser, operating system, deployment method and the smallest sequence of steps that reproduces the problem. Describe the expected and observed results. For a rendering issue, mention the theme, viewport and whether hardware acceleration is available.

Use fictional data. Keep live inventory, hostnames, addresses, logs, credentials and customer screenshots out of public reports. For a possible vulnerability, follow [SECURITY.md](SECURITY.md).

## Work on a change

1. Follow the [Node.js setup](README.md#nodejs) in an isolated checkout with its own SQLite database. Run tests only in a development environment.
2. Keep changes focused and add a regression test when fixing a bug. Update both languages when changing user-facing text. For 3D changes, check dense racks, angled views and both themes.
3. Run the checks below from the repository root with Node.js 24 and Git. Include the results and any checks you could not run in your pull request.

```sh
node scripts/check-public.mjs
npm run build --prefix backend
npm run build --prefix frontend
npm test --prefix backend
npm test --prefix frontend
```

## Where to look

| Path | Responsibility |
| --- | --- |
| [frontend/src/components](frontend/src/components) | Dashboard, administration, 3D scenes, charts and connection maps |
| [frontend/src/data](frontend/src/data) | Bilingual help, walkthrough text and release notes |
| [backend/src/routes](backend/src/routes) | Account access, inventory, monitoring, imports and exports |
| [backend/src/services](backend/src/services) | Zabbix client, demo data and inventory snapshots |
| [backend/prisma/schema.prisma](backend/prisma/schema.prisma) | SQLite schema |

## Review public files

The publication check uses an explicit list of allowed files and scans both the working tree and the Git index. For a new file, add only the path or narrow pattern required. Demo screenshots must come from a fresh, disconnected installation. Check every visible label and remove any personal metadata. After reviewing the image, update its SHA-256 entry in [the checker](scripts/check-public.mjs). Never add a general binary or screenshot exception.

Review `git diff --cached` before publishing. The checker cannot establish that a screenshot, free-text note or previous commit is safe to disclose.
