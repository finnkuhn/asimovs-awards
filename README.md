# Asimov's Awards

![Asimov's Awards: a weekly Reddit megathread for new projects. The top 3 earn their own post.](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/banner/banner.png)

**A weekly megathread for new projects that people actually use.** Members add their projects with a short form and nominate the ones they like. At the end of the week, the top 3 earn their own post.

It's for communities that get more new projects than their feed can take, but don't want to bury them in a thread nobody opens.

- **Runs by itself.** Posts and pins a new megathread every week, picks the winners and tells them.
- **Easy to join.** A form asks the questions you choose. No template to copy.
- **Fair.** Everyone sees the projects in a different order, and nobody can nominate their own.
- **Made for discussion.** Every project gets a normal Reddit comment, so replies, reports and AutoModerator work as usual.
- **You stay in control.** Remove a project's comment and the project is gone. Approve it and it's back.

## Set it up

1. **Turn off your old megathread** if AutoModerator posts one, or there will be two.
2. **Install the app.** The first megathread is posted and pinned right away.
3. **Open the app's settings** and adjust them to your community. The default texts, questions and time zone (Friday at midnight in Berlin) come from r/selfhosted. Changes to the pinned comment show up within a few minutes.

The settings also cover how many projects win, how many nominations they need, how many each person can give, minimum account age and karma, and post flairs.

## What it looks like

These pictures show made-up projects.

### During the week

**In the feed.** People can nominate right here. This community allows 10 nominations per person.

![The megathread in the feed, with projects to nominate and one already nominated](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/feed.jpg)

**All projects,** in a random order that's different for everyone.

![The list of all projects](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/projects.jpg)

**One project,** with the answers from the form.

![A single project with its description, deployment and AI involvement](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/project.jpg)

**Adding a project.** The questions come from the settings.

![The form for adding a project](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/add-project.jpg)

**A new week,** before the first project.

![The megathread before the first project](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/feed-empty.jpg)

**Dark mode** follows the user's Reddit theme.

![The list of all projects in dark mode](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/projects-dark.jpg)

### When the week is over

**The winners in the feed.**

![The winners in the feed](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/feed-finished.jpg)

**The full view, as a winner sees it.** Only winners get the box at the top.

![The finished week as one of the winners sees it](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/finished.jpg)

**Creating the winner's post.** The text is filled in and can be edited.

![The form winners use to create their post](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/screenshots/create-post.jpg)

## How it works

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

### Together with other bots

If a bot named in the settings, AutoModerator or Reddit's filters remove the megathread or a winner's post, the app approves it again and removes the bot's comment. It never overrules a person.

If one of your bots already removes new projects, enter its name and a phrase from its removal comment in the settings. The app then offers those authors to move their project to the megathread. This works with [Asimov's Auditor](https://github.com/finnkuhn/asimovs-auditor) out of the box, as long as its "Project too new" message contains `New Project Megathread`.

## What it does on behalf of users

The app comments or posts from someone's account only when they press the button for it: "Post project" in the form, or "Post" when a winner creates their post.

## Data

The app stores each project (name, link, text, author), who nominated what, and which comments belong to a project. It doesn't send anything outside Reddit. A project is deleted when its author deletes the comment, the post it came from or their account. Everything else is deleted ten weeks after its week.

## Source code

The code is on [GitHub](https://github.com/finnkuhn/asimovs-awards). See [DEVELOPMENT.md](https://github.com/finnkuhn/asimovs-awards/blob/main/DEVELOPMENT.md) for how to work on it.
