# paperclip-plugin-aml

**Autonomous Management Layer (AML)** — a [Paperclip](https://github.com/paperclipai/paperclip) plugin that runs scrum-style **15‑minute sprint loops**: standup, planning, review, retro, plus an **adapter quota monitor** and **failover** tooling.

Originally developed for **AI Factory**; packaged here for **reuse** on any Paperclip instance that supports the alpha plugin runtime.

## Features

- Scheduled **jobs** (cron): standup, planning, review, retrospective, quota monitor  
- **Plugin tools** for agents: request failover, read sprint status, force task assignment  
- **Company-scoped state**: current sprint, history, adapter quotas, improvements  
- **Instance config**: sprint length, max tasks, auto-ship, failover, self-improvement toggles  

See `src/manifest.ts` for the full capability list and job schedules.

## Quick start

```bash
git clone https://github.com/YOUR_GITHUB_USER/paperclip-plugin-aml.git
cd paperclip-plugin-aml
npm install
npm run build
```

Install into Paperclip from the **absolute path** to this folder (after `dist/` exists):

```bash
curl -X POST http://127.0.0.1:3100/api/plugins/install \
  -H "Content-Type: application/json" \
  -d '{"packageName":"/absolute/path/to/paperclip-plugin-aml","isLocalPath":true}'
```

Then enable the plugin **per company** in the UI.

## Documentation

| Doc | Purpose |
|-----|---------|
| [docs/LIFECYCLE.md](./docs/LIFECYCLE.md) | Install, operate, upgrade, uninstall, safety |
| [Paperclip plugin authoring](https://github.com/paperclipai/paperclip/blob/main/doc/plugins/PLUGIN_AUTHORING_GUIDE.md) | Host APIs, local path installs |

## Adapter failover list

Default priority lives in `src/constants.ts` (`ADAPTER_PRIORITY`). Add or reorder adapter types (e.g. `ollama_local`) to match **your** agents.

## Versioning

- Plugin package version: **1.0.0** (this repo).  
- Align `@paperclipai/plugin-sdk` and `@paperclipai/shared` in `package.json` with your Paperclip server (npm publishes track Paperclip releases, e.g. `2026.325.x`).

## Publish to GitHub

```bash
cd paperclip-plugin-aml
git commit -m "Initial open-source AML plugin package"
gh repo create paperclip-plugin-aml --public --source=. --remote=origin --push
```

Replace `gh repo create` with your preferred flow; update `repository.url` in `package.json` after the repo exists.

## License

MIT — see [LICENSE](./LICENSE).
