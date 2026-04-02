# AML plugin — lifecycle

How to install, operate, upgrade, and remove **paperclip-plugin-aml** on a Paperclip instance.

## Prerequisites

- Paperclip server with **plugin runtime** enabled (alpha plugin system).
- Node **≥ 20**.
- `@paperclipai/plugin-sdk` and `@paperclipai/shared` versions **compatible** with your Paperclip release (this repo pins npm semver to `^2026.325.0`; align with your server if needed).

## Install (first time)

1. **Clone** this repository and install dependencies:

   ```bash
   git clone https://github.com/YOUR_GITHUB_USER/paperclip-plugin-aml.git
   cd paperclip-plugin-aml
   pnpm install   # or npm install
   pnpm run build
   ```

2. **Install into Paperclip** from the **absolute path** to the package root (the folder that contains `package.json` and `dist/` after build):

   ```bash
   curl -X POST http://127.0.0.1:3100/api/plugins/install \
     -H "Content-Type: application/json" \
     -d '{"packageName":"/absolute/path/to/paperclip-plugin-aml","isLocalPath":true}'
   ```

   Use a **board** session or `local_trusted` on loopback per your deployment.

3. **Enable** the plugin for each company that should use AML (Paperclip UI: company → plugins, or your instance’s plugin API).

4. **Review scheduled jobs** in the manifest (`*/15` sprint jobs, `*/5` quota monitor). Pause or adjust in the plugin job UI if the defaults are too aggressive for your org.

## Day‑2 operations

- **Logs:** Plugin worker logs appear in your Paperclip server logs; filter by plugin id `paperclip-aml` (see `src/constants.ts`).
- **State:** Sprint and quota data live in **plugin state** scoped by `company`. Clearing state resets AML memory for that company.
- **Tools:** Agents can call registered AML tools (failover, sprint status, force assignment) when the host exposes them to the agent runtime.

## Upgrade

1. Pull latest `main` (or a release tag).
2. `pnpm install && pnpm run build`.
3. **Reinstall** from the same absolute path (Paperclip local-path installs often pick up changes after rebuild; if not, remove the plugin and install again — see your Paperclip version’s plugin docs).

If npm packages `@paperclipai/plugin-sdk` / `@paperclipai/shared` major lines change, bump `package.json` dependencies to match your Paperclip server version, then rebuild.

## Uninstall / disable

- **Disable for one company:** Turn off the plugin in company settings (keeps other companies unchanged).
- **Remove from instance:** Use Paperclip’s plugin uninstall/remove flow (UI or API). This deletes company plugin settings rows for that plugin and stops workers; **plugin_state** rows keyed by old company IDs may remain until garbage-collected manually in DB (known Paperclip caveat).

## Safety

AML **assigns issues**, **invokes agents**, and **changes issue status** when configured to do so. Run first on a **staging company** with a small agent set. Tune `instanceConfigSchema` fields (auto-ship, failover, sprint limits) before production.

## Support

- Paperclip core: [paperclipai/paperclip](https://github.com/paperclipai/paperclip)
- This plugin: open issues on **this** repository.
