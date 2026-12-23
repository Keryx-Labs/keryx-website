# Keryx Website · V6

Editable frontend for the Keryx Labs redesign. The static build includes the 3D BlockDAG, network globe, live Explorer, wallet, encrypted chat and design comparison. The browser connects to the Keryx API. Wallet operations and inference requests stay in the official app.

![Keryx homepage showing the interactive WebGL sculpture and live metrics](docs/screenshots/desktop-home.jpg)

[Explorer](docs/screenshots/desktop-explorer.jpg) · [BlockDAG](docs/screenshots/desktop-graph.jpg) · [Network stats](docs/screenshots/desktop-stats.jpg) · [Mobile home](docs/screenshots/mobile-home.jpg) · [Mobile DAG](docs/screenshots/mobile-graph.jpg) · [Mobile stats](docs/screenshots/mobile-stats.jpg)

## Run locally

Use Node.js 22.14 or newer and npm. Run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open [localhost](http://127.0.0.1:4173/). Saving a file in `src/` rebuilds the preview. Reload the browser to see the changes. Set `PORT` to choose another port.

| Command           | Result                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `npm run build`   | Recreates the static site in `dist/`.                                                          |
| `npm test`        | Builds the site, tests all 12 routes in Chrome and saves screenshots to `artifacts/previews/`. |
| `npm run package` | Builds and verifies `artifacts/Keryx-V6-Hostinger.zip`.                                        |
| `npm run format`  | Formats source files with Prettier.                                                            |

Tests use Google Chrome. Set `CHROME_PATH` to a local Chrome or Chromium executable if needed. The test suite blocks external requests, tests dated fallback data, simulates a live block, and checks both Canvas and WebGL 2 rendering. Test live connectivity separately on staging.

## Where to edit

| Change                                                   | Source                                                                                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Header, logo, review banner, footer and stylesheet order | [src/layout.html](src/layout.html)                                                                  |
| Route metadata, navigation order and page scripts        | [src/pages.json](src/pages.json)                                                                    |
| Page content                                             | [src/pages/](src/pages) · one HTML fragment per route                                               |
| Palette, type and V6 overrides                           | [brand.css](src/assets/brand.css), loaded after the base and earlier component styles               |
| Model names and prices on Home                           | [src/models.json](src/models.json)                                                                  |
| Home, gateway and page illustrations                     | [optics.js](src/optics.js)                                                                          |
| Three.js objects, shaders and DAG blocks                 | [src/optics.js](src/optics.js), bundled by esbuild                                                  |
| Block selection, camera, feed and Explorer               | [dag.js](src/assets/dag.js), [stream.js](src/assets/stream.js), [network.js](src/assets/network.js) |
| Globe, network charts and filters                        | [globe.js](src/assets/globe.js), [stats.js](src/assets/stats.js)                                    |
| Official application origin                              | [settings.js](src/assets/settings.js)                                                               |
| Build, preview server, browser checks and ZIP creation   | [scripts/](scripts)                                                                                 |

The main navigation covers Home, Explorer, DAG, Wallet, AI Inference, Gateway, Stats, Emission, Distribution and Whitepaper. The additional routes are `/blocks/`, `/transactions/` and `/detail/`. To add a page, create a fragment in `src/pages/` and a matching key in `src/pages.json`. Set `nav` for a top-level link. Generated files in `dist/` are replaced on every build.

## Review a change

1. Create a short branch from `main`, for example `design/globe-controls`.
2. Edit the sources, check desktop and mobile, then run `npm test`.
3. Open a pull request. The [Website workflow](https://github.com/Keryx-Labs/keryx-website/actions/workflows/website.yml) runs on pull requests into `main`, pushes to `main` and manual runs. Download **design-previews** for review and **Keryx-V6-Hostinger.zip** for staging.
4. Merge after review. Use the archive from the merged commit for the next preview. Actions has read-only repository access and never deploys to hosting.

## Staging and integration

Extract the Hostinger ZIP at the document root of a separate preview domain. Keep `index.html`, `assets/`, the route directories and `.htaccess` at that level. The Apache/LiteSpeed rules handle existing block, transaction and address URLs. The local static server does not process those rules.

- The preview includes the review banner, comparison and `noindex,nofollow`. Review these before a production release.
- The backend, signing, wallet storage and inference service are outside this repository. Preserve the existing app routes when integrating. Serving this preview directly over the application could replace the Wallet and Inference routes with links back to themselves.
- Verify API access from the staging origin, including CORS and `/api/v1/events`. Explorer listens for live events and falls back to polling. The DAG reads parent relationships from `/api/v1/graph`. Confirm that new blocks appear, pause and resume work, and Stats refreshes.
- `snapshot.js`, `records.js` and `sample.js` contain dated public network examples. The site labels fallback data. Full history and individual records require API access.
- Keep secrets out of the frontend. All files in the Hostinger build are public to visitors.

## Assets

Keryx branding, protocol text and original screenshots belong to their respective owners. Inter and JetBrains Mono have license files in [src/assets](src/assets). The build copies the Three.js license next to the bundle. Globe coastlines use [Natural Earth 1:110m land](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/).
