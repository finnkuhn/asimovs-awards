// Default texts. They are also the default values in devvit.json, so moderators can see and edit them there.

export const THREAD_TITLE = 'New Project Megathread - Week of {date}';

/** The pinned comment. Short, because the app itself shows the projects, the form and the deadline. */
export const THREAD_TEXT = `This is the place for {what}.

* **Add yours:** {howto}
* **Nominate** {projects} in the post above. Every {day}, the top {count} get their own post. Upvotes on comments don't count.
* **Discuss** a project by replying to its comment.

[Past megathreads](https://www.reddit.com/r/{subreddit}/search/?q=%22New%20Project%20Megathread%20-%22&type=posts&sort=new) | Please keep our rules on self-promotion in mind.`;

/** {howto} in the pinned comment, depending on how projects can be added */
export const HOW_TO_FORM = 'Choose **Add project** in the post above. Other top-level comments are removed.';
export const HOW_TO_COMMENT =
  'Choose **Add project** in the post above, or comment here with these filled in: {questions}.';
export const HOW_TO_POST =
  "Share it as a normal post. It's removed there, and you're asked if you want it moved here. Other top-level comments are removed.";

export const FIELDS = `Project Name*
Repo/Website Link*: (GitHub, GitLab, Codeberg, etc.)
Description*: (What does it do? What problem does it solve? What features are included? How is it beneficial for users who may try it?)
Deployment*: (App must be released and available for users to download/try. App must have some minimal form of documentation explaining how to install or use your app. Is there a Docker image? Docker-compose example? How can I selfhost the app?)
AI Involvement*: (Please be transparent.)`;

/** Why a post was removed. The offer to move it follows. */
export const NEW_PROJECT_TEXT =
  'Your post was removed because projects younger than {months} months belong in the weekly megathread.';

/** What Asimov's Auditor writes when it removes a new project, now and up to version 0.0.49 */
export const REMOVAL_PHRASES = `the project is too new
New Project Megathread`;

export const WINNER_MESSAGE = `Congratulations! Your project **{title}** came #{rank} in this week's megathread on r/{subreddit}.

You can now give it its own post: [open the megathread]({url}) and choose "Create post". You can edit the text first. The offer is open for {days} days.`;
