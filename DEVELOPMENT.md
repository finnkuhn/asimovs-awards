# Development

```
npm install
npm run check    # types, tests, build
npm run login    # once
npm run dev      # playtest on a test subreddit
```

The scripts call the tools by path instead of by name, because npm can't find them when a parent folder's name contains a colon.

- `src/server/core`: the logic. `rounds.ts` is the weekly cycle, `projects.ts` how projects get in and out, `detection.ts` and `repos.ts` how new projects are recognized, `template.ts` how comments are read, `winners.ts` the reward, `store.ts` everything in Redis.
- `src/server/routes`: what Reddit and the web view call.
- `src/client`: `preview` is the post in the feed, `showcase` the full view.

Until Reddit has approved the app, projects and winners' posts only come from the author's account if that's the app's owner. For everyone else they come from the app's account, with the author's name in the text.

## Banner

`docs/banner/banner.png` is the picture at the top of the README and the repository's social preview. To change it, edit `banner.html` in the same folder and take a screenshot of it at 1280x640, for example with Chrome:

```
chrome --headless --hide-scrollbars --window-size=1280,640 --screenshot=docs/banner/banner.png docs/banner/banner.html
```

GitHub doesn't pick up a new social preview by itself. Upload it in the repository's settings, under "Social preview".

## Catalog pictures

The icon, tile, fallback picture and video for the app's catalog entry are in `docs/catalog`. They're all drawn by `art.html`; open it in a browser to see the video. `node docs/catalog/render.mjs` renders the files (on macOS, with Chrome and Xcode). Upload them on the app's page, under "Developer settings".
