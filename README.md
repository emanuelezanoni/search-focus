# Search Focus

A Firefox / Zen extension: press **Alt+K** on any website and the cursor jumps into its search box. Press again to cycle through other search boxes on the page.

Same idea as the `/` shortcut that GitHub, YouTube or MDN have, but on every site.

## How it finds the search box

When you press the shortcut, the extension injects a small script into the current tab and ranks every text field on the page:

- strong signals: `type="search"`, `role="searchbox"`, inside `role="search"` / `<search>`, a form whose action looks like search;
- names and labels: `q`, `query`, `search`, `field-keywords`…, placeholders and `aria-label`s containing *search / cerca / suche / recherche / buscar / 検索…*;
- negative signals: login forms, newsletter/email fields, comment boxes, chat inputs;
- hidden, `inert`, `aria-hidden` and off-canvas fields are skipped.

If there is no visible search field, it clicks **one** button that looks like a search toggle (a magnifying-glass button, "Open search"…) and waits for the field to appear. It never follows links, and it never clicks submit, close or clear buttons.

Open shadow DOM is searched too (e.g. Reddit). Closed shadow roots and cross-origin iframes cannot be reached.

## Per-site rules

When the guess is wrong, add a rule in the extension options:

```
example.com  input#search
example.com  button.search-toggle -> input#search
```

The first form focuses the element. The second clicks the first element, then focuses the second one. A host also matches its subdomains, and the most specific host wins. If a rule's selector no longer matches, the automatic guess is used instead.

## Permissions

- `activeTab` + `scripting`: the script runs only in the tab where you pressed the shortcut or clicked the toolbar button. There is no content script on every page and no access to all sites.
- `storage`: saves the per-site rules locally.

No data is collected or sent anywhere.

## Limits

- Firefox does not allow extensions on `about:` pages, `addons.mozilla.org`, or the PDF/reader views. There the toolbar button shows a short ✕.
- If the search is hidden inside a hamburger menu, use a rule.
- If keyboard focus is in the URL bar, the page cannot take it: click the page first.

## Development

```sh
npm install
npm run lint        # web-ext lint
npm start           # launch a temporary Firefox profile with the extension
npm run build       # zip into dist/
npm test            # heuristic tests on fixture pages (needs Python + Playwright)
python3 test/check_fixtures.py --url https://en.wikipedia.org   # also probe live pages
```

To try it in Zen without signing: `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on…* → select `manifest.json`. It stays loaded until Zen restarts.

## Install without signing (Zen)

Zen honors `xpinstall.signatures.required`, so an unsigned build can be installed permanently:

1. `npm run build`, then rename `dist/search_focus-<version>.zip` to `.xpi`.
2. `about:config` → set `xpinstall.signatures.required` to `false`.
3. `about:addons` → gear menu → *Install Add-on From File…* → pick the `.xpi`.

Stock Firefox release ignores that pref and needs a signed build (below).

## Publishing

To sign for stock Firefox:

- **Self-distributed (unlisted):** `npx web-ext sign --channel=unlisted --api-key=… --api-secret=…` with AMO API credentials from <https://addons.mozilla.org/developers/addon/api/key/>. You get a signed `.xpi` back; no public listing.
- **Public listing:** `--channel=listed`, or upload the `npm run build` zip on AMO. It then goes through Mozilla's review.

To change the shortcut: `about:addons` → gear menu → *Manage Extension Shortcuts*.

## License

MIT
