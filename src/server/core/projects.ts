// How projects get into the megathread: with the app's form, as a removed post whose author agreed to have it moved,
// or, if the subreddit allows it, as a comment. Either way there is one comment per project, and that comment decides:
// if it's removed the project is hidden, if it's approved the project is back, if it's deleted the project is gone.
import { context, reddit, type Comment, type Post } from '@devvit/web/server';
import { commentUrl, deleteComment, findPost, isApp, isGone, isHidden, postUrl, say } from './reddit';
import { MAX_COMMENT_LENGTH } from '../../shared/api';
import { attempt, tryOnce, withRetry } from './retry';
import { loadSettings, type Settings } from './settings';
import * as store from './store';
import type { Entry, Round, T1, T3 } from './store';
import {
  isLinkField,
  readSubmission,
  renderAnswers,
  renderTemplate,
  toSubmission,
  type Submission,
} from './template';
import { escapeMarkdown, excerpt, findProjectLink, projectKey, sameLink } from './text';
import { UserError } from './winners';

// --- Comments in the megathread --------------------------------------------------------------------

/**
 * Bring the entry of a top-level comment in line with the comment. Safe to call at any time and as often as you
 * like: it runs for every event and again every few minutes for the whole thread, in case an event got lost.
 */
export async function syncComment(comment: Comment, round: Round, config: Settings, visible?: boolean): Promise<void> {
  await store.withLock(`sync:${comment.id}`, 30, async () => {
    const entry = await store.getEntry(comment.id);
    if (isGone(comment)) {
      if (entry) await purgeEntry(entry);
      await clearNotice(comment.id);
      return;
    }
    // Right after a moderator's action Reddit may still return the old state, so events pass the new one
    if (!(visible ?? !isHidden(comment))) {
      if (entry) await setEntryState(entry, 'removed');
      return;
    }
    if (isApp(comment.authorName) || round.status !== 'open') {
      // The app's own comments don't change, and after the end of a round neither do the others count
      if (entry?.state === 'removed') await setEntryState(entry, 'active');
      return;
    }
    if (!comment.authorId || comment.authorName.toLowerCase() === 'automoderator') return;
    if (config.botAccounts.includes(comment.authorName.toLowerCase())) return;

    const project = readSubmission(comment.body, config.fields);
    if (!entry) {
      if (await store.isPosting(comment.authorId)) return; // the form is about to add it
      // A moderator who approves a comment wants it to stay, and in the list if it describes a project
      const wanted = visible || comment.approved;
      if (config.onlyForm && !wanted) {
        if (!(await isModerator(comment.authorName))) await sendToForm(comment, config);
        return;
      }
      if ((config.onlyForm || !config.fromComments) && (!wanted || project.missing.length || !project.usesTemplate)) return;
    }
    if (entry && config.onlyForm && project.missing.length) {
      // Edited into something unreadable: keep what was entered in the form
      await setEntryState(entry, 'active');
      return;
    }
    // Someone just chatting: not a project, and no reason to bother them
    if (!project.usesTemplate && !findProjectLink(undefined, comment.body)) {
      if (entry) await setEntryState(entry, 'incomplete');
      return;
    }
    const problem = project.missing.length
      ? askForMissing(project.missing, project.usesTemplate, config)
      : await findConflict(comment, project, round, config);
    if (problem) {
      if (entry) await setEntryState(entry, 'incomplete');
      await setNotice(comment.id, problem);
      return;
    }

    const content = { title: project.title, link: project.link, summary: project.summary, body: project.body };
    if (!entry) {
      await saveEntry(comment, round, project, { id: comment.authorId, name: comment.authorName });
    } else {
      const changed = Object.entries(content).some(([key, value]) => entry[key as keyof Entry] !== value);
      if (changed) await store.updateEntry(entry.id, content);
      if (entry.state !== 'active') await setEntryState(entry, 'active');
    }
    await clearNotice(comment.id);
    // Clears it from the mod queue, and keeps other bots from picking it up
    if (config.approveComments && !comment.approved) await attempt('approve project', () => comment.approve());
  });
}

async function isModerator(username: string): Promise<boolean> {
  const flag = `moderator:${username.toLowerCase()}`;
  const known = await store.getFlag(flag);
  if (known) return known === 'yes';
  const user = await withRetry('get user', () => reddit.getUserByUsername(username));
  const is = ((await user?.getModPermissionsForSubreddit(context.subredditName)) ?? []).length > 0;
  await store.setFlag(flag, is ? 'yes' : 'no', 60);
  return is;
}

/** Reddit can't lock only the top level of a thread, so comments there are removed and their authors told why */
async function sendToForm(comment: Comment, config: Settings): Promise<void> {
  await withRetry('remove comment', () => comment.remove());
  const how = config.fromComments
    ? 'To add yours, choose **Add project** in the post above.'
    : 'To add yours, share it as a normal post. You can then have it moved here.';
  await setNotice(
    comment.id,
    `Your comment was removed because this thread only has projects at the top level.\n\n${how} To talk about a project, reply to its comment.`
  );
  console.log(`[THREAD] Removed ${comment.id} by u/${comment.authorName}: not added with the form`);
}

// --- The form --------------------------------------------------------------------------------------

/**
 * Add a project with the form. The comment comes from the user's own account, so they get its replies and karma.
 * Until Reddit has approved the app it can only do that for its owner, and comments itself for everyone else.
 */
export async function addFromForm(
  user: { id: string; name: string },
  input: unknown,
  round: Round,
  config: Settings
): Promise<Entry> {
  const values = Array.isArray(input) ? input : [];
  const answers = new Map(
    config.fields.map((field, i) => [field, typeof values[i] === 'string' ? (values[i]).trim() : ''])
  );
  const project = toSubmission(answers, config.fields);
  if (project.missing.length) throw new UserError(`Please fill in: ${project.missing.join(', ')}.`);
  const text = renderAnswers(answers);
  if (text.length > MAX_COMMENT_LENGTH) throw new UserError('This is too long for a comment. Please shorten it.');

  const entry = await store.withLock(`add:${user.id}`, 30, async () => {
    const conflict = await findConflict({ id: '', authorId: user.id }, project, round, config);
    if (conflict) throw new UserError(conflict);

    await store.markPosting(user.id);
    const comment = await reddit.submitComment({ id: round.postId!, text, runAs: 'USER' });
    const byApp = isApp(comment.authorName);
    const created = await saveEntry(comment, round, project, { id: user.id, name: user.name });
    if (isHidden(comment)) await setEntryState(created, 'removed'); // held by a filter until a moderator approves it
    if (byApp) {
      await attempt('name the author', () => comment.edit({ text: `Project by u/${user.name}\n\n${text}` }));
      await attempt('approve comment', () => comment.approve());
    }
    return created;
  });
  if (!entry) throw new UserError('Your project is already being posted.');
  return entry;
}

async function saveEntry(
  comment: Comment,
  round: Round,
  project: Submission,
  author: { id: string; name: string },
  sourcePostId: Entry['sourcePostId'] = null
): Promise<Entry> {
  const entry: Entry = {
    id: comment.id,
    round: round.id,
    state: 'active',
    authorId: author.id,
    author: author.name,
    avatar: await getAvatar(author.name),
    title: project.title,
    link: project.link,
    summary: project.summary,
    body: project.body,
    addedAt: Date.now(),
    comments: 0,
    rank: null,
    claim: null,
    winnerPostId: null,
    sourcePostId,
  };
  await store.createEntry(entry);
  console.log(`[PROJECT] ${entry.id} by u/${author.name} joined round ${round.id}`);
  return entry;
}

function askForMissing(missing: string[], usesTemplate: boolean, config: Settings): string {
  const labels = missing.map((label) => `**${escapeMarkdown(label)}**`).join(', ');
  return usesTemplate
    ? `Thanks for sharing your project! To get it into the list above, please edit your comment and fill in: ${labels}.\n\nIt's added automatically once everything is there.`
    : `Thanks for sharing your project! To get it into the list above, please edit your comment and use this template:\n\n${renderTemplate(config.fields)}\n\nIt's added automatically once everything is there.`;
}

async function findConflict(
  comment: { id: string; authorId: string | undefined },
  project: Submission,
  round: Round,
  config: Settings
): Promise<string | undefined> {
  if (comment.authorId && (await store.isRefused(round.id, comment.authorId, projectKey(project)))) {
    return "This project was removed from this week's megathread, so it can't be added again. Please message the moderators if you think that's a mistake.";
  }
  const own = (await store.getEntries(round.id)).filter(
    (e) => e.authorId === comment.authorId && e.id !== comment.id && (e.state === 'active' || e.state === 'removed')
  );
  if (own.some((e) => sameLink(e.link, project.link))) {
    return "This project is already in this week's megathread, so it wasn't added a second time.";
  }
  return own.filter((e) => e.state === 'active').length >= config.maxPerAuthor
    ? `You can have up to ${config.maxPerAuthor} ${config.maxPerAuthor === 1 ? 'project' : 'projects'} in the megathread each week, so this one wasn't added. You're welcome to post it again next week.`
    : undefined;
}

/** The app's reply to a comment that isn't in the list. There is only ever one, and it goes once it's solved. */
async function setNotice(commentId: T1, text: string): Promise<void> {
  const notice = await store.getNotice(commentId);
  if (notice?.text === text) return;
  try {
    if (notice) {
      const comment = await reddit.getCommentById(notice.id);
      await comment.edit({ text });
      await store.setNotice(commentId, { id: notice.id, text });
    } else {
      const comment = await say(commentId, text, { lock: true });
      await store.setNotice(commentId, { id: comment.id, text });
    }
  } catch (error) {
    console.error(`[ERROR] Couldn't reply to ${commentId}:`, error);
  }
}

async function clearNotice(commentId: string): Promise<void> {
  const notice = await store.getNotice(commentId);
  if (!notice) return;
  await deleteComment(notice.id);
  await store.setNotice(commentId, null);
}

async function getAvatar(username: string): Promise<string | null> {
  try {
    return (await reddit.getSnoovatarUrl(username)) ?? null;
  } catch {
    return null;
  }
}

/** Go through the whole megathread */
export async function syncThread(round: Round, config: Settings): Promise<void> {
  if (!round.postId) return;
  const postId = round.postId;
  const comments = await withRetry('read megathread', () =>
    reddit.getComments({ postId, depth: 1, limit: 1000, sort: 'new' }).all()
  );
  const seen = new Set<string>();
  for (const comment of comments) {
    if (comment.parentId !== postId) continue;
    seen.add(comment.id);
    // Reddit checks new comments for spam first. Give it time, or a spam comment could get approved here.
    if (Date.now() - comment.createdAt.getTime() < 2 * 60_000) continue;
    try {
      await syncComment(comment, round, config);
    } catch (error) {
      console.error(`[ERROR] Couldn't read ${comment.id}:`, error);
    }
  }
  // Deleted comments are missing from the list
  for (const entry of await store.getEntries(round.id)) {
    if (!seen.has(entry.id)) await checkEntry(entry, round, config);
  }
}

async function checkEntry(entry: Entry, round: Round, config: Settings): Promise<void> {
  try {
    const comment = await withRetry('get comment', () => reddit.getCommentById(entry.id));
    if (!comment) await purgeEntry(entry);
    else await syncComment(comment, round, config);
  } catch (error) {
    if (/not found|404/i.test(String(error))) await purgeEntry(entry);
    else console.error(`[ERROR] Couldn't check ${entry.id}:`, error);
  }
}

// --- Entries ---------------------------------------------------------------------------------------

export async function setEntryState(entry: Entry, state: Entry['state']): Promise<void> {
  if (entry.state === state) return;
  await store.updateEntry(entry.id, { state });
  if (entry.claim === 'offered' && state !== 'active') await store.removeWin(entry.authorId, entry.id);
  console.log(`[PROJECT] ${entry.id} is now ${state}`);
  entry.state = state;
}

/** Forget a project whose author deleted it, or doesn't want it in the megathread anymore */
export async function purgeEntry(entry: Entry): Promise<void> {
  if (entry.state === 'removed') await store.refuse(entry.round, entry.authorId, projectKey(entry));
  await attempt('take down comment', async () => {
    const comment = await reddit.getCommentById(entry.id);
    if (!comment || isGone(comment)) return;
    // Only the author can delete their own comment, so the app removes it instead
    if (isApp(comment.authorName)) await comment.delete();
    else await comment.remove();
  });
  await store.deleteEntry(entry);
  console.log(`[PROJECT] ${entry.id} was deleted`);
}

// --- Removed posts ---------------------------------------------------------------------------------

const NEEDS_REVIEW = ['reddit', 'automod_filtered', 'content_takedown', 'anti_evil_ops', 'community_ops', 'copyright_takedown'];

/** Take a post down for the megathread */
export async function takeDown(post: Post): Promise<void> {
  await store.markMoved(post.id);
  // Also if it's removed already: another bot may have removed it only until its author answers a question, and
  // would approve it then. Afterwards the removal is the app's, which other bots leave alone.
  await attempt('remove post', () => post.remove());
}

/**
 * Another bot approved a post that was moved to the megathread. Without this the project would be in both places.
 * A person who approves it wants it back, so that's respected.
 */
export async function keepDown(postId: T3, byBot: boolean): Promise<void> {
  if (!byBot) {
    await store.letStay(postId);
    return;
  }
  if ((await store.countUp(`keep-down:${postId}`, 24)) > 3) return; // don't fight another bot forever
  await attempt('remove moved post again', () => reddit.remove(postId, false));
  console.log(`[MOVED] Removed ${postId} again after another bot approved it`);
}

/** What the app already knows from a post, and what it has to ask the author */
function readPost(post: Post, config: Settings, reply = ''): Submission {
  const [title, ...others] = config.fields;
  const fromPost = readSubmission(post.body ?? '', config.fields);
  const fromReply = readSubmission(reply, config.fields);
  const missing = fromReply.missing.filter((label) => fromPost.missing.includes(label));
  const link = fromReply.link ?? fromPost.link ?? findProjectLink(post.url, post.body);
  const description = others.find((f) => !isLinkField(f));
  const text = (post.body ?? '').trim();
  return {
    title: fromReply.title || fromPost.title || post.title,
    link,
    summary: fromReply.summary || fromPost.summary || excerpt(text),
    body: [text, fromReply.body].filter(Boolean).join('\n\n'),
    missing: missing.filter(
      (label) =>
        label !== title?.label &&
        !(link && others.some((f) => f.label === label && isLinkField(f))) &&
        !(text && label === description?.label)
    ),
    usesTemplate: fromReply.usesTemplate,
  };
}

const missingLines = (missing: string[], config: Settings) =>
  renderTemplate(config.fields.filter((f) => missing.includes(f.label)));

/** Ask the author of a removed post whether the app may add their project. Nothing happens without their reply. */
export async function offerToAdd(
  post: Post,
  config: Settings,
  { byModerator = false, reason = 'This looks like a new project.' } = {}
): Promise<boolean> {
  if (!post.authorId || isGone(post) || isApp(post.authorName) || (await store.isOwnPost(post.id))) return false;
  // Bots can't answer
  if (['automoderator', ...config.botAccounts].includes(post.authorName.toLowerCase())) return false;
  // Posts held by Reddit's or AutoModerator's filters need a person first
  if (!byModerator && (post.spam || post.nsfw || NEEDS_REVIEW.includes(post.removedByCategory ?? ''))) return false;
  if (await store.getEntryBySource(post.id)) return false;
  if (!(await store.once(`offer:${post.id}`))) return false;

  const round = await store.getCurrentRound();
  const thread = round?.postId ? `[megathread](${postUrl(round.postId)})` : 'megathread';
  if (!config.fromPosts) {
    await say(post.id, `${reason}\n\nTo add it to this week's ${thread}, open it and choose **Add project**.`);
    return true;
  }
  const { missing } = readPost(post, config);
  const answer = missing.length
    ? `To agree, reply to this comment and fill in:\n\n${missingLines(missing, config)}`
    : 'To agree, reply **yes** to this comment.';
  const comment = await say(
    post.id,
    `${reason} I can add it to this week's ${thread} for you. People can nominate it, and the top ${config.winnerCount} get their own post.\n\n${answer}\n\nYou can take it out again at any time. If you don't want this, just ignore this comment.`
  );
  await store.saveOffer(comment.id, { postId: post.id, answers: '' });
  console.log(`[OFFER] Asked u/${post.authorName} about ${post.id}`);
  return true;
}

const YES = /^\W*(yes|yep|yeah|yup|sure|ok|okay|please|agree|agreed|i agree|add it|go ahead|do it)\b/i;
const NO = /^\W*(no|nope|don'?t|do not|cancel|stop)\b/i;

/** Someone replied to an offer. Only the post's author can accept it. */
async function answerOffer(reply: Comment, config: Settings): Promise<void> {
  const offerId = reply.parentId as T1;
  await store.withLock(`offer:${offerId}`, 30, async () => {
    const offer = await store.getOffer(offerId);
    const post = offer && (await findPost(offer.postId));
    if (!post || (await store.getEntryBySource(post.id))) return;
    if (!post.authorId || reply.authorId !== post.authorId) return;

    const edit = (text: string) =>
      attempt('edit offer', async () => (await reddit.getCommentById(offerId)).edit({ text }));

    const answers = `${offer.answers}\n${reply.body}`.trim();
    const project = readPost(post, config, answers);
    const answered = readSubmission(reply.body, config.fields).usesTemplate;
    if (!answered && NO.test(reply.body)) {
      await store.closeOffer(offerId);
      await edit("Alright, your project won't be added.");
      return;
    }
    if (!answered && !YES.test(reply.body)) return;
    if (project.missing.length) {
      const text = `Almost there! Please reply to this comment and fill in:\n\n${missingLines(project.missing, config)}`;
      const question = await say(reply.id, text);
      await store.saveOffer(question.id, { postId: post.id, answers });
      await store.saveOffer(offerId, { postId: post.id, answers });
      return;
    }

    const round = await store.getCurrentRound();
    if (!round?.postId || round.status !== 'open' || Date.now() >= round.endsAt) {
      await store.addWaitingReply(reply.id); // the next round is about to open
      return;
    }
    const conflict = await findConflict({ id: '', authorId: post.authorId }, project, round, config);
    if (conflict) {
      await store.closeOffer(offerId);
      await edit(conflict);
      return;
    }

    const entry = await addPost(post, project, round, config);
    await store.closeOffer(offerId);
    await edit(
      `Your project is now [in the megathread](${commentUrl(round.postId, entry.id)}). To take it out again, reply **remove** to the comment there.`
    );
  });
}

/** Put a post into the megathread as the app's comment, mentioning its author */
async function addPost(post: Post, project: Submission, round: Round, config: Settings): Promise<Entry> {
  const [title, ...others] = config.fields;
  const link = others.find(isLinkField);
  const description = others.find((f) => f !== link);
  const lines = [
    `* **${title?.label ?? 'Project'}:** ${escapeMarkdown(project.title)}`,
    ...(project.link ? [`* **${link?.label ?? 'Link'}:** ${project.link}`] : []),
    ...(project.summary ? [`* **${description?.label ?? 'Description'}:** ${escapeMarkdown(project.summary)}`] : []),
  ];
  const comment = await say(
    round.postId!,
    `New project by u/${post.authorName}, moved here from [their post](${postUrl(post.id)}) with their permission:\n\n${lines.join('\n')}\n\nu/${post.authorName}, reply **remove** if you want to take it out again.`
  );
  return saveEntry(comment, round, project, { id: post.authorId!, name: post.authorName }, post.id);
}

export async function addWaitingReplies(config: Settings): Promise<void> {
  for (const id of await store.takeWaitingReplies()) {
    const done = await tryOnce('accept waiting offer', async () => handleComment(await reddit.getCommentById(id), config));
    if (!done && (await store.countUp(`waiting:${id}`, 24)) <= 5) await store.addWaitingReply(id);
  }
}

// --- Events ----------------------------------------------------------------------------------------

/** A comment appeared: it's new, was edited, or a moderator approved it */
export async function handleComment(comment: Comment, known?: Settings, visible?: boolean): Promise<void> {
  if (!comment.parentId.startsWith('t1_')) {
    const round = await store.getRoundByPost(comment.postId);
    if (!round) return;
    const config = known ?? (await loadSettings());
    await syncComment(comment, round, config, visible);
    if (round.status === 'closed' && !isApp(comment.authorName)) await pointToCurrentThread(comment, round, config);
    return;
  }
  if (isApp(comment.authorName) || !(visible ?? !isHidden(comment))) return;

  if (await store.getOffer(comment.parentId)) return answerOffer(comment, known ?? (await loadSettings()));

  const parent = await store.getEntry(comment.parentId);
  if (parent && comment.authorId === parent.authorId && /^\W*(remove|delete)\W*$/i.test(comment.body)) {
    return purgeEntry(parent);
  }
  await store.addReply(comment.id, comment.parentId);
}

/** New projects in an old megathread would never be nominated */
async function pointToCurrentThread(comment: Comment, round: Round, config: Settings): Promise<void> {
  const current = await store.getCurrentRound();
  if (!current?.postId || current.id === round.id || (await store.getEntry(comment.id))) return;
  if (!readSubmission(comment.body, config.fields).usesTemplate) return;
  await setNotice(
    comment.id,
    `This week is over. Please add your project in the [current megathread](${postUrl(current.postId)}) instead.`
  );
}

/** A comment disappeared: a moderator removed it, or it was deleted */
export async function handleCommentGone(commentId: T1, deleted: boolean): Promise<void> {
  const entry = await store.getEntry(commentId);
  if (!entry) {
    await store.removeReply(commentId);
    if (deleted) await clearNotice(commentId);
    return;
  }
  if (deleted) await purgeEntry(entry);
  else await setEntryState(entry, 'removed');
}

/** Deleted accounts don't cause an event, so older rounds are checked one after the other as well */
export async function sweepOldRounds(): Promise<void> {
  const current = await store.getCurrentRoundId();
  const round = await store.getRound(current - 1 - (Math.floor(Date.now() / 3_600_000) % 10));
  if (!round || round.status !== 'closed') return;
  const config = await loadSettings();
  for (const entry of await store.getEntries(round.id)) {
    await checkEntry(entry, round, config);
    if (!entry.sourcePostId) continue;
    if ((await findPost(entry.sourcePostId)) === null) await purgeEntry(entry);
  }
}
