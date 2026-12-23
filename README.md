# Asimov's Awards

![Asimov's Awards: a weekly Reddit megathread for new projects. The top 3 earn their own post.](https://raw.githubusercontent.com/finnkuhn/asimovs-awards/main/docs/banner/banner.png)

**A weekly megathread for new projects that people actually use.** Members add their projects with a short form and nominate the ones they like. At the end of the week, the top 3 earn their own post.

It's for communities that get more new projects than their feed can take, but don't want to bury them in a thread nobody opens.

- **Keeps the feed clear.** Recognizes posts about new projects by the age of their repository, and sends their authors to the megathread.
- **Runs by itself.** Posts and pins a new megathread every week, picks the winners and tells them.
- **Easy to join.** A form asks the questions you choose. No template to copy.
- **Fair.** Everyone sees the projects in a different order, and nobody can nominate their own.
- **Made for discussion.** Every project gets a normal Reddit comment, so replies, reports and AutoModerator work as usual.
- **You stay in control.** Remove a project's comment and the project is gone. Approve it and it's back.

## Set it up

1. **Turn off your old megathread** if AutoModerator posts one, or there will be two.
2. **Install the app.** The first megathread is posted and pinned right away.
3. **Create a mod-only post flair** for winners' posts called "Asimov's Apps", or enter the name or ID of another one in the settings. This is optional.
4. **Open the app's settings** and adjust them to your community. The default questions, texts and time zone (Friday at midnight in Berlin) come from r/selfhosted, so check those first. If your community isn't about software, turn off "Check the age of linked repositories". Changes to the pinned comment show up within a few minutes.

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

**Projects** are added with a form in the app. It asks the questions from the settings and posts the answers as a comment, from the author's account. Other top-level comments are removed, with a reply that points to the form. Replies are always allowed, and so are moderators' comments. If a setting allows it, people can also add a project by commenting with the filled-in template.

**Posts about new projects** are removed. The app comments why, with a link to the megathread, where the author can add the project with the form.

**New projects** are recognized by their repository. If a post links to one on GitHub, GitLab or Codeberg that is younger than 3 months, it counts as new. The number of months can be changed, and the check can be turned off. Links added later by editing are checked as well. Other posts about new projects can be recognized by their flair, by what another moderation bot says, or sent there by hand.

**The comment decides.** If it's removed or held by a filter, the project isn't shown until a moderator approves it. Editing it updates the project, and deleting it takes the project out. Authors can also remove their project in the app, or by replying "remove" to its comment.

**Nominating** happens only in the app, in the feed or in the full view. Upvotes on the comments don't count. Everyone sees the projects in a different order, so the first ones don't have an advantage. People can nominate as many projects as they like, or up to a number set by the moderators, but not their own. A minimum account age and karma can be set as well.

**Winners** get a private message and can create their post from their own account, after editing it if they like. It must still link to the project people nominated. With the original text, the app approves the post right away. An edited text has to pass Reddit's filters and AutoModerator like any other post. Alternatively, the app can publish the posts itself.

## For moderators

| To do this | Use |
| --- | --- |
| Go to this week's megathread | Subreddit menu: "Megathread: open this week" |
| End the week early | Subreddit menu: "Megathread: start next week now" |
| Send a post to the megathread | Post menu: "Send to megathread". Removes the post and tells its author how to add the project. |
| Take a project out, or bring it back | Remove or approve its comment |
| Stop the app | Turn off "Active" in its settings |

If the megathread is removed or deleted, a new week starts with a new one, at most three times a day.

### Together with other bots

If a bot named in the settings, AutoModerator or Reddit's filters remove the megathread or a winner's post, the app approves it again and removes the bot's comment. It never overrules a person.

The same goes for posts that were sent to the megathread: if one of these bots approves the original post, the app removes it again. If a person approves it, it stays.

If another bot removes new projects for you, enter its name and a phrase from its removal comment in the settings. The app then links to the megathread on those posts, too.

## What it does on behalf of users

The app comments or posts from someone's account only when they press the button for it: "Post project" in the form, or "Post" when a winner creates their post.

## Data

The app stores each project (name, link, text, author), who nominated what, and which comments belong to a project. A project is deleted when its author deletes the comment or their account. Everything else is deleted ten weeks after its week.

## Fetch Domains

To find out how old a project is, the app asks the site that hosts its code. It only sends the name of the repository that a post links to, nothing about the user.

- `api.github.com`: the creation date of repositories on GitHub ([API documentation](https://docs.github.com/en/rest/repos/repos#get-a-repository))
- `gitlab.com`: the creation date of projects on GitLab ([API documentation](https://docs.gitlab.com/api/projects/))
- `codeberg.org`: the creation date of repositories on Codeberg ([API documentation](https://codeberg.org/api/swagger))

The app only uses these sites' public APIs, with read-only requests and without logging in. GitLab and Codeberg serve theirs from the main domain (`gitlab.com/api/v4/` and `codeberg.org/api/v1/`), so there is no more specific domain to request.

## Terms and privacy

- [Terms and conditions](https://github.com/finnkuhn/asimovs-awards/blob/main/TERMS.md)
- [Privacy policy](https://github.com/finnkuhn/asimovs-awards/blob/main/PRIVACY.md)

## Questions and problems

Please report problems with the app [on GitHub](https://github.com/finnkuhn/asimovs-awards/issues), or send a message to u/FnnKnn. To report a project, report its comment as usual.

## Source code

The code is on [GitHub](https://github.com/finnkuhn/asimovs-awards). See [DEVELOPMENT.md](https://github.com/finnkuhn/asimovs-awards/blob/main/DEVELOPMENT.md) for how to work on it.
