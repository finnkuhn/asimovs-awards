# Asimov's Awards

A Reddit app for subreddits that don't want every new project as its own post, but don't want to bury them in an ordinary megathread either. Every week it posts a pinned **megathread that is an app**: people add their projects with a form and nominate others'. Every project also gets a comment below, where people discuss it.

At the end of the week, the top 3 get their own post.

It was made for r/selfhosted, as a companion to [Asimov's Auditor](https://github.com/finnkuhn/asimovs-auditor). The default texts are for that subreddit, but everything can be changed in the settings.

## How it works

The megathread appears right after installing. A new one follows every week at the chosen time, by default Friday at midnight in Berlin. The old one is unpinned, and its winners are announced in a pinned comment. A post with an app has no text of its own, so the rules and explanations are in a pinned comment as well.

**Projects** get in in two ways. A setting allows either or both.

- *The form in the app.* It asks the questions from the settings and posts the answers as a comment, from the author's account. Other top-level comments are removed, with a reply that points to the form. Replies are always allowed, and so are moderators' comments. If a setting allows it, people can also add a project by commenting with the filled-in template.
- *A new post that was removed.* When a moderation bot removes a new project, the app offers the author to move it. Nothing happens unless the author agrees in a reply, which also asks for anything the template needs and the post doesn't say. The app then adds the project to the megathread as a comment that mentions the author. The post stays removed.

**The comment decides.** If it's removed or held by a filter, the project isn't shown until a moderator approves it. Editing it updates the project, and deleting it takes the project out. Authors can also remove their project in the app, or by replying "remove" to its comment.

**Nominating** happens only in the app, in the feed or in the full view. Upvotes on the comments don't count. Everyone sees the projects in a different order, so the first ones don't have an advantage. People can nominate as many projects as they like, or up to a number set by the moderators, but not their own. A minimum account age and karma can be set as well.

**Winners** get a private message and can create their post from their own account, after editing it if they like. It must still link to the project people nominated. Alternatively, the app can publish the posts itself.

## For moderators

| To do this | Use |
| --- | --- |
| Go to this week's megathread | Subreddit menu: "Megathread: open this week" |
| End the week early | Subreddit menu: "Megathread: start next week now" |
| Send a post to the megathread | Post menu: "Move to megathread". Removes the post and asks the author. |
| Take a project out, or bring it back | Remove or approve its comment |
| Stop the app | Turn off "Active" in its settings |

If the megathread is removed or deleted, a new week starts with a new one, at most three times a day.

### Other bots

Moderation bots treat the megathread and the winners' posts like any new post. If a bot named in the settings, AutoModerator or Reddit's filters remove one of them, the app approves it again and removes the bot's comment. It never overrules a person.

This is how it works together with Asimov's Auditor, without any changes to it. The Auditor's "Project too new" message has to contain one of the phrases in the settings, by default `New Project Megathread`.

Turn off a megathread that's scheduled with AutoModerator, or there will be two.

## Data

The app stores each project (name, link, text, author), who nominated what, and which comments belong to a project. A project is deleted when its author deletes the comment, the post it came from or their account. Everything else is deleted ten weeks after its week.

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

Until Reddit has approved the app, projects and winners' posts only come from the author's account if that's the app's owner. For everyone else they come from the app's account, with the author's name in the text.
