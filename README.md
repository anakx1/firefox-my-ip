# My IP — Firefox extension

A small Manifest V3 extension that shows your public IP address in the toolbar
popup, with separate IPv4 / IPv6 detection and one-click copy.

![globe icon](icons/ip-128.png)

## What it does

- Click the globe icon in the toolbar to see your public IP.
- IPv4 comes from `https://api.ipify.org`; IPv6 comes from
  `https://api64.ipify.org` (the IPv6 row only appears when you actually have
  IPv6 connectivity).
- Results are cached for 60 seconds so reopening the popup is instant.
- **Refresh** forces a new lookup; **Copy** puts the address on the clipboard.
- Light and dark themes follow the OS setting.

No accounts, no tracking, no analytics — the only network requests are the two
IP lookup calls above.

## Files

```
manifest.json          MV3 manifest (permissions, action, background)
background.js          event page: fetches + caches the IP addresses
popup/popup.html       toolbar popup markup
popup/popup.css        popup styles (light/dark)
popup/popup.js         popup logic (render, copy, refresh)
icons/                 generated PNG icons
tools/gen-icons.mjs    regenerates the icons (pure Node, no deps)
tools/build-xpi.mjs    packages dist/my-ip-<version>.xpi (pure Node, no deps)
```

## Try it in Firefox (desktop)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Pick `firefox-my-ip/manifest.json`.
4. Click the globe icon in the toolbar. The add-on is removed when Firefox
   restarts.

With Firefox installed on the same machine you can also use
`npx web-ext run --source-dir .` for auto-reload on file changes.

## Package it

```sh
npm run icons   # only needed if you edit tools/gen-icons.mjs
npm run build   # writes dist/my-ip-1.0.0.xpi
npm run lint    # requires web-ext (npx web-ext lint)
```

The generated `.xpi` is an unsigned zip. Firefox release builds only install
signed add-ons permanently, so to keep it after a restart submit it at
<https://addons.mozilla.org/developers/> as an **unlisted** add-on (free) and
install the signed file, or keep using a temporary add-on for development.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | cache the last lookup for 60 s |
| `https://api.ipify.org/*` | IPv4 lookup |
| `https://api64.ipify.org/*` | IPv6 lookup |

## Notes

- Firefox MV3 uses a background **event page** (`"background": {"scripts": [...]}`),
  not a service worker — Firefox does not run service workers for extensions.
- The `data_collection_permissions` key declares "none"; it is required by
  addons.mozilla.org for new submissions.
