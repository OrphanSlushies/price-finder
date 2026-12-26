# Price Finder

Browser extension that searches many stores at once for the lowest price.

![Price Finder, Glass look](screenshots/glass.png)

| Clean, light | Clean, dark |
| --- | --- |
| ![Clean look, light](screenshots/clean-light.png) | ![Clean look, dark](screenshots/clean-dark.png) |

Stores come in groups: cameras, electronics, knives, shoes & clothing, and home, tools & odd items. General stores and Bing Shopping are part of every search. To add a built-in store, add an entry to `DEFAULT_SITES` in `src/engine.js`.

- `src/` is the extension (Firefox build). Settings > Look switches between the Glass look and Clean UI Kit v1.0.0 (`theme-clean.css`, `theme.js`).
- `releases/` holds each packaged version as `.xpi`, and from 1.1.1 also as `.rar` (same files, for unpacking by hand).
- `updates.json` is the Firefox update manifest. Price Finder's `update_url` points here, so Firefox installs new versions on its own.

## Releasing a new version
1. Bump `version` in `src/manifest.json`.
2. Zip the contents of `src/` (not the folder) to `releases/price-finder-<version>.xpi`.
3. Add the same files as `releases/price-finder-<version>.rar`.
4. Add an entry to `updates.json` with the version, its raw GitHub link and `sha256:` hash.
5. Push to `main`.
6. Save the same build to the `Price Finder\rars` folder on the PC as `price-finder-firefox-v<version>.zip`.
