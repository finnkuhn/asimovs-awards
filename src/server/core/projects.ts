// How projects get into the showcase: as a comment in the megathread, or as a removed post whose author agreed to
// have it moved there. Either way there is one comment in the megathread per project, and that comment decides:
// if it's removed the project is hidden, if it's approved the project is back, if it's deleted the project is gone.
import { reddit, type Comment, type Post } from '@devvit/web/server';
import { commentUrl, deleteComment, findPost, isApp, isGone, isHidden, postUrl, say } from './reddit';
import { attempt, withRetry } from './retry';
import { loadSettings, type Settings } from './settings';
import * as store from './store';
import type { Entry, Round, T1 } from './store';
import { isLinkField, readSubmission, renderTemplate, type Submission } from './template';
import { escapeMarkdown, excerpt, findProjectLink, sameLink } from './text';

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
      if (entry && entry.state !== 'withdrawn') await setEntryState(entry, 'removed');
      return;
    }
    if (entry?.state === 'withdrawn') return;
    if (entry && round.status === 'open') await saveUpvotes(entry, comment);
    if (isApp(comment.authorName) || round.status !== 'open') {
      // The app's own comments don't change, and after the end of a round neither do the others count
      if (entry?.state === 'removed') await setEntryState(entry, 'active');
      return;
    }
    if (!comment.authorId || comment.authorName.toLowerCase() === 'automoderator') return;
    if (config.botAccounts.includes(comment.authorName.toLowerCase())) return;
    if (!config.fromComments) return;

    const project = readSubmission(comment.body, config.fields);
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
      await store.createEntry({
        id: comment.id,
        round: round.id,
        state: 'active',
        authorId: comment.authorId,
        author: comment.authorName,
        avatar: await getAvatar(comment.authorName),
        ...content,
        addedAt: Date.now(),
        upvotes: upvotesOf(comment),
        comments: 0,
        rank: null,
        claim: null,
        winnerPostId: null,
        sourcePostId: null,
      });
      console.log(`[PROJECT] ${comment.id} by u/${comment.authorName} joined round ${round.id}`);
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

/** Every comment starts with an upvote from its own author, which doesn't count. Downvotes can't go below zero. */
const upvotesOf = (comment: Comment) => Math.max(0, comment.score - 1);

async function saveUpvotes(entry: Entry, comment: Comment): Promise<void> {
  const upvotes = upvotesOf(comment);
  if (upvotes === entry.upvotes) return;
  await store.updateEntry(entry.id, { upvotes });
  console.log(`[VOTES] ${entry.id} has ${upvotes} upvote(s) in the megathread`);
}

/** There is no event for upvotes, so they are read when someone opens the showcase, at most every 15 seconds */
export async function refreshUpvotes(round: Round): Promise<void> {
  if (!round.threadId || (await store.getFlag('upvotes'))) return;
  await store.setFlag('upvotes', '1', 0.25);
  const comments = await reddit.getComments({ postId: round.threadId, depth: 1, limit: 500, sort: 'new' }).all();
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  for (const entry of await store.getEntries(round.id)) {
    const comment = byId.get(entry.id);
    if (comment && !isHidden(comment)) await saveUpvotes(entry, comment);
  }
}

function askForMissing(missing: string[], usesTemplate: boolean, config: Settings): string {
  const labels = missing.map((label) => `**${escapeMarkdown(label)}**`).join(', ');
  return usesTemplate
    ? `Thanks for sharing your project! To get it into the showcase, please edit your comment and fill in: ${labels}.\n\nIt's added automatically once everything is there.`
    : `Thanks for sharing your project! To get it into the showcase, please edit your comment and use this template:\n\n${renderTemplate(config.fields)}\n\nIt's added automatically once everything is there.`;
}

async function findConflict(
  comment: { id: string; authorId: string | undefined },
  project: Submission,
  round: Round,
  config: Settings
): Promise<string | undefined> {
  const own = (await store.getEntries(round.id)).filter(
    (e) => e.authorId === comment.authorId && e.id !== comment.id && (e.state === 'active' || e.state === 'removed')
  );
  if (own.some((e) => sameLink(e.link, project.link))) {
    return "This project is already in this week's showcase, so it wasn't added a second time.";
  }
  return own.filter((e) => e.state === 'active').length >= config.maxPerAuthor
    ? `You can have up to ${config.maxPerAuthor} ${config.maxPerAuthor === 1 ? 'project' : 'projects'} in the showcase each week, so this one wasn't added. You're welcome to post it again next week.`
    : undefined;
}

/** The app's reply to a comment that isn't in the showcase. There is only ever one, and it goes once it's solved. */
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
  if (!round.threadId) return;
  const threadId = round.threadId;
  const comments = await withRetry('read megathread', () =>
    reddit.getComments({ postId: threadId, depth: 1, limit: 1000, sort: 'new' }).all()
  );
  const seen = new Set<string>();
  for (const comment of comments) {
    if (comment.parentId !== threadId) continue;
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

/** Forget a project whose author deleted it, or doesn't want it in the showcase anymore */
export async function purgeEntry(entry: Entry): Promise<void> {
  if (entry.sourcePostId) await deleteComment(entry.id); // the app wrote it on the author's behalf
  await store.deleteEntry(entry);
  console.log(`[PROJECT] ${entry.id} was deleted`);
}

/** The author takes their project out. Their own comment stays in the megathread, the app's goes. */
export async function withdraw(entry: Entry): Promise<void> {
  if (entry.sourcePostId) await purgeEntry(entry);
  else await setEntryState(entry, 'withdrawn');
}

// --- Removed posts ---------------------------------------------------------------------------------

const NEEDS_REVIEW = ['reddit', 'automod_filtered', 'content_takedown', 'anti_evil_ops', 'community_ops', 'copyright_takedown'];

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
export async function offerToAdd(post: Post, config: Settings, byModerator = false): Promise<boolean> {
  if (!post.authorId || isGone(post) || isApp(post.authorName) || (await store.isOwnPost(post.id))) return false;
  // Posts held by Reddit's or AutoModerator's filters need a person first
  if (!byModerator && (post.spam || post.nsfw || NEEDS_REVIEW.includes(post.removedByCategory ?? ''))) return false;
  if (await store.getEntryBySource(post.id)) return false;
  if (!(await store.once(`offer:${post.id}`))) return false;

  const round = await store.getCurrentRound();
  const thread = round?.threadId ? `[megathread](${postUrl(round.threadId)})` : 'megathread';
  const { missing } = readPost(post, config);
  const answer = missing.length
    ? `To agree, reply to this comment and fill in:\n\n${missingLines(missing, config)}`
    : 'To agree, reply **yes** to this comment.';
  const comment = await say(
    post.id,
    `This looks like a new project. I can add it to this week's ${thread} and showcase for you. People can vote on it there, and the top ${config.winnerCount} get their own post.\n\n${answer}\n\nYou can take it out again at any time. If you don't want this, just ignore this comment.`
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
    if (!round?.threadId || round.status !== 'open' || Date.now() >= round.endsAt) {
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
      `Your project is now [in the megathread](${commentUrl(round.threadId, entry.id)}) and in the showcase. To take it out again, reply **remove** to the comment there.`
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
    round.threadId!,
    `New project by u/${post.authorName}, moved here from [their post](${postUrl(post.id)}) with their permission:\n\n${lines.join('\n')}\n\nu/${post.authorName}, reply **remove** if you want to take it out again.`
  );
  const entry: Entry = {
    id: comment.id,
    round: round.id,
    state: 'active',
    authorId: post.authorId!,
    author: post.authorName,
    avatar: await getAvatar(post.authorName),
    title: project.title,
    link: project.link,
    summary: project.summary,
    body: project.body,
    addedAt: Date.now(),
    upvotes: 0,
    comments: 0,
    rank: null,
    claim: null,
    winnerPostId: null,
    sourcePostId: post.id,
  };
  await store.createEntry(entry);
  console.log(`[PROJECT] ${post.id} by u/${post.authorName} joined round ${round.id} as ${entry.id}`);
  return entry;
}

export async function addWaitingReplies(config: Settings): Promise<void> {
  for (const id of await store.takeWaitingReplies()) {
    await attempt('accept waiting offer', async () => handleComment(await reddit.getCommentById(id), config));
  }
}

// --- Events ----------------------------------------------------------------------------------------

/** A comment appeared: it's new, was edited, or a moderator approved it */
export async function handleComment(comment: Comment, known?: Settings, visible?: boolean): Promise<void> {
  if (!comment.parentId.startsWith('t1_')) {
    const round = await store.getRoundByThread(comment.postId);
    if (!round) return;
    const config = known ?? (await loadSettings());
    await syncComment(comment, round, config, visible);
    if (round.status === 'closed' && !isApp(comment.authorName)) await pointToCurrentThread(comment, round, config);
    return;
  }
  if (isApp(comment.authorName) || !(visible ?? !isHidden(comment))) return;

  if (await store.getOffer(comment.parentId)) return answerOffer(comment, known ?? (await loadSettings()));

  const parent = await store.getEntry(comment.parentId);
  if (parent?.sourcePostId && comment.authorId === parent.authorId && /^\W*(remove|delete)\W*$/i.test(comment.body)) {
    return withdraw(parent);
  }
  await store.addReply(comment.id, comment.parentId);
}

/** New projects in an old megathread would never be voted on */
async function pointToCurrentThread(comment: Comment, round: Round, config: Settings): Promise<void> {
  const current = await store.getCurrentRound();
  if (!current?.threadId || current.id === round.id || (await store.getEntry(comment.id))) return;
  if (!readSubmission(comment.body, config.fields).usesTemplate) return;
  await setNotice(
    comment.id,
    `This week's showcase is over. Please post your project in the [current megathread](${postUrl(current.threadId)}) instead.`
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
  else if (entry.state !== 'withdrawn') await setEntryState(entry, 'removed');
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
