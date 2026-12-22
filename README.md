# Asimov's Awards

A Reddit app for subreddits that don't want every new project as its own post, but don't want to bury them in a megathread either. Every week it makes two pinned posts:

- a **megathread**, where people share their projects in the comments, using a template, and discuss them;
- a **showcase**, an app that lists those projects and lets people vote on them.

At the end of the week, the top 3 get their own post.

It was made for r/selfhosted, as a companion to [Asimov's Auditor](https://github.com/finnkuhn/asimovs-auditor). The default texts are for that subreddit, but everything can be changed in the settings.

## How it works

Both posts appear right after installing. New ones follow every week at the chosen time, by default Friday at midnight in Berlin. The old ones are unpinned, and the winners are announced in the old megathread.

**Projects** get into the showcase in two ways. A setting allows either or both.

- *A comment in the megathread.* Once every required line of the template is filled in, the project shows up in the showcase. If something is missing, the app replies and says what. The reply goes away once the comment is fixed.
- *A new post that was removed.* When a moderation bot removes a new project, the app offers the author to move it. Nothing happens unless the author agrees in a reply, which also asks for anything the template needs and the post doesn't say. The app then adds the project to the megathread as a comment that mentions the author. The post stays removed.

**The comment in the megathread decides.** Comments that are removed or held by a filter are not used until a moderator approves them. Editing a comment updates the project, and deleting it takes the project out. Authors can also remove their project in the showcase, or by replying "remove" to the app's comment.

**Voting** works in the feed and in the full view. Everyone sees the projects in a different order, so the first ones don't have an advantage. Comments open in the megathread.

Upvotes on a project's comment in the megathread count as well, unless that's turned off in the settings. They are read when someone opens the showcase, at most every 15 seconds, and once more when the week ends. The upvote every comment starts with doesn't count, and downvotes only cancel out upvotes. Reddit doesn't say who upvoted a comment, so someone can vote in both places, and the minimum account age and karma only apply to votes in the showcase. Votes in the showcase don't change the comment's score, because apps can't vote on Reddit.

**Winners** get a private message and can create their post from their own account, after editing it if they like. It must still link to the project people voted for. Alternatively, the app can publish the posts itself.

## For moderators

| To do this | Use |
| --- | --- |
| Go to this week's showcase | Subreddit menu: "Showcase: open this week" |
| End the week early | Subreddit menu: "Showcase: start next week now" |
| Send a post to the megathread | Post menu: "Move to megathread". Removes the post and asks the author. |
| Take a project out, or bring it back | Remove or approve its comment in the megathread |
| Stop the app | Turn off "Active" in its settings |

If the megathread is removed or deleted, a new week starts with new posts. If the showcase is, it's made again with the same projects and votes. This happens at most three times a day.

### Other bots

Moderation bots treat the app's posts and the winners' posts like any new post. If a bot named in the settings, AutoModerator or Reddit's filters remove one of them, the app approves it again and removes the bot's comment. It never overrules a person.

This is how it works together with Asimov's Auditor, without any changes to it. The Auditor's "Project too new" message has to contain one of the phrases in the settings, by default `New Project Megathread`.

Turn off a megathread that's scheduled with AutoModerator, or there will be two.

## Data

The app stores each project (name, link, text, author), who voted for what, and which comments belong to a project. A project is deleted when its author deletes the comment, the post it came from or their account. Everything else is deleted ten weeks after its week.

## Development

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

Until Reddit has approved the app, winners' posts only come from the author's account if that's the app's owner. For everyone else they come from the app's account.
