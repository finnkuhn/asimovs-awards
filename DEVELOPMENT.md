# Development

```
npm install
npm run check    # types, tests, build
npm run login    # once
npm run dev      # playtest on a test subreddit
```

The scripts call the tools by path instead of by name, because npm can't find them when a parent folder's name contains a colon.

- `src/server/core`: the logic. `rounds.ts` is the weekly cycle, `projects.ts` how projects get in and out, `template.ts` how comments are read, `winners.ts` the reward, `store.ts` everything in Redis.
- `src/server/routes`: what Reddit and the web view call.
- `src/client`: `preview` is the post in the feed, `showcase` the full view.

Until Reddit has approved the app, projects and winners' posts only come from the author's account if that's the app's owner. For everyone else they come from the app's account, with the author's name in the text.
