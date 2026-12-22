# Asimov's Awards

A Reddit app for subreddits that don't want every new project as its own post, but don't want to bury them in a megathread either. Removed projects go into a weekly showcase post, where people vote and comment on them. At the end of the week, the top 3 get their own post.

It was made for r/selfhosted, as a companion to [Asimov's Auditor](https://github.com/finnkuhn/asimovs-auditor), but nothing in it is specific to that subreddit.

## How it works

1. **A post joins the showcase.** This happens when
   - a chosen account (such as a moderation bot) removes it with a comment that contains a chosen phrase,
   - it has a chosen flair, or
   - a moderator picks "Move to showcase" in the post's menu.

   The author gets a comment with a link to the showcase.
2. **People vote and comment**, in the feed or in the full view. Everyone sees the projects in a different order, so the first ones don't have an advantage. Each project has its own comment under the post, and the discussion is the replies to it. They are normal Reddit comments, so reports, AutoModerator and notifications work as usual.
3. **The round ends** once a week. The winners are announced in the comments. Each winner gets a private message and can publish their post from their own account, after editing it if they like. It must still link to the project people voted for. Alternatively, the app can publish the winners' posts itself.
4. **The next round starts** at the same time, with a new post every week. Projects that came in during the last 24 hours join this one, so they have time to collect votes.

## For moderators

| To do this | Use |
| --- | --- |
| Start the showcase right away, or after stopping it | Subreddit menu: "Showcase: start or open" |
| End a round early, or stop the showcase | Subreddit menu: "Showcase: end round now" |
| Add a post by hand | Post menu: "Move to showcase" |
| Take a project out of the showcase | Remove its comment under the showcase post. Approve the comment to bring it back. |

After installing, the app posts the first showcase at the next scheduled time, by default Thursday at 23:00 UTC (Friday at midnight in Central European winter time). To have it right away, use "Showcase: start or open". Everything else is in the app's settings: automatic start, the day and hour of the weekly post, how many projects win, how many votes they need, who can vote, flairs and messages.

### Settings for r/selfhosted

| Setting | Value |
| --- | --- |
| Accounts that remove projects | `asimovs-auditor` |
| Phrases in their comments | `New Project Megathread` |

The phrase has to appear in the Auditor's "Project too new" message. If you reword that message, for example to mention the showcase instead of the megathread, change the phrase too.

The Auditor checks every new post, including the showcase's own posts and the winners' posts. When an account from the first setting removes one of those, the app approves it again and removes the account's comment. It gives up after three times per day and post, and never overrules anyone else.

## Data

The app stores each project's post (title, text, link, author), the IDs of the people who voted, and nothing else. A project is deleted when its author deletes the post or their account. Everything else is deleted ten weeks after its round.

## Development

```
npm install
npm run check    # types, tests, build
npm run login    # once
npm run dev      # playtest on a test subreddit
```

The scripts call the tools by path instead of by name, because npm can't find them when a parent folder's name contains a colon.

- `src/server/core`: the logic. `rounds.ts` is the weekly cycle, `intake.ts` how posts get in, `winners.ts` the reward, `store.ts` everything in Redis.
- `src/server/routes`: what Reddit and the web view call.
- `src/client`: `preview` is the post in the feed, `showcase` the full view.

Until Reddit has approved the app, comments and posts "as the user" only come from the user's account for the app's owner. For everyone else they come from the app's account.
