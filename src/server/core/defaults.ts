// Default texts. They are also the default values in devvit.json, so moderators can see and edit them there.

export const THREAD_TITLE = 'New Project Megathread - Week of {date}';

/** The pinned comment, since a post with an app has no text of its own */
export const THREAD_TEXT = `Welcome to the **New Project Megathread!**

This weekly thread is the official home for sharing your new projects (younger than three months) with the community.

To keep the subreddit feed from being overwhelmed (particularly with the rapid influx of AI-generated projects) all new projects can only be posted here.

**How this thread works:**

* **A new thread will be posted every {day}.**
* **You can post here ANY day of the week.** You do not have to wait until {day} to share your new project.
* **Standalone new project posts will be removed**, and you'll be asked if you want yours moved here.
* **Vote for your favorites in the post above.** At the end of the week, the top {count} projects get their own post. Upvotes on the comments don't count.

To find past New Project Megathreads just use the [search](https://www.reddit.com/r/{subreddit}/search/?q=%22New%20Project%20Megathread%20-%22&type=posts&sort=new).

## Posting a New Project

{howto}

Please keep our rules on self promotion in mind as well.

Cheers,

The r/{subreddit} mod team`;

/** {howto} in the pinned comment, depending on whether projects have to be added with the form */
export const HOW_TO_FORM = `Choose **Add project** in the post above. The form asks for:

{template}

Your project is then posted as a comment here. Other top-level comments are removed, but you're welcome to reply to any project.`;

export const HOW_TO_COMMENT = `Choose **Add project** in the post above, or use the following template in your top-level comment. Once every line is filled in, your project shows up in the post.

{template}`;

export const HOW_TO_POST = `Share your project as a normal post. It's removed there, and you're asked if you want to have it moved here. Other top-level comments are removed, but you're welcome to reply to any project.`;

export const FIELDS = `Project Name*
Repo/Website Link*: (GitHub, GitLab, Codeberg, etc.)
Description*: (What does it do? What problem does it solve? What features are included? How is it beneficial for users who may try it?)
Deployment*: (App must be released and available for users to download/try. App must have some minimal form of documentation explaining how to install or use your app. Is there a Docker image? Docker-compose example? How can I selfhost the app?)
AI Involvement*: (Please be transparent.)`;

export const WINNER_MESSAGE = `Congratulations! Your project **{title}** came #{rank} in this week's megathread on r/{subreddit}.

You can now give it its own post: [open the megathread]({url}) and choose "Create post". You can edit the text first. The offer is open for {days} days.`;
