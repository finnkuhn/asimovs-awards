import { context, reddit } from '@devvit/web/server';
import type { MenuItemRequest, UiResponse } from '@devvit/web/shared';
import { Hono } from 'hono';
import { addEntry, postUrl, type IntakeResult } from '../core/intake';
import { attempt } from '../core/retry';
import { endNow, start } from '../core/rounds';
import { loadSettings } from '../core/settings';
import type { T3 } from '../core/store';

export const menu = new Hono();
export const forms = new Hono();

for (const routes of [menu, forms]) {
  routes.onError((error, c) => {
    console.error(`[ERROR] ${c.req.path}:`, error);
    return c.json<UiResponse>({ showToast: 'Something went wrong. Check the app log for details.' });
  });
}

const RESULTS: Record<IntakeResult, string> = {
  added: 'Moved to the showcase.',
  queued: 'Moved to the showcase. It joins the next round.',
  'not started': 'Start the showcase first, from the subreddit menu.',
  'already added': 'This post is already in the showcase.',
  'author limit': 'This author already has a project in this round.',
  'not eligible': "This post can't be added to the showcase.",
};

/** The menu is only shown to moderators, but check it here as well */
async function isModerator(): Promise<boolean> {
  const user = await reddit.getCurrentUser();
  if (!user) return false;
  return (await user.getModPermissionsForSubreddit(context.subredditName)).length > 0;
}

menu.post('/start', async (c) => {
  if (!(await isModerator())) return c.json<UiResponse>({ showToast: 'Only moderators can do this.' });
  const round = await start();
  return c.json<UiResponse>(
    round ? { navigateTo: postUrl(round.postId) } : { showToast: 'The showcase is busy. Try again in a minute.' }
  );
});

menu.post('/end', async (c) =>
  c.json<UiResponse>({
    showForm: {
      name: 'endRound',
      form: {
        title: 'End this round now?',
        description: 'Voting closes right away and the winners are told. This cannot be undone.',
        acceptLabel: 'End round',
        fields: [
          {
            type: 'boolean',
            name: 'goOn',
            label: 'Start the next round',
            helpText: 'Turn this off to stop the showcase. You can start it again from the subreddit menu.',
            defaultValue: true,
          },
        ],
      },
    },
  })
);

forms.post('/end', async (c) => {
  if (!(await isModerator())) return c.json<UiResponse>({ showToast: 'Only moderators can do this.' });
  const { goOn } = await c.req.json<{ goOn?: boolean }>();
  const result = await endNow(goOn === true);
  if (!result) return c.json<UiResponse>({ showToast: 'There is no round to end, or the showcase is busy.' });
  return c.json<UiResponse>(
    result === 'stopped' ? { showToast: 'Round ended. The showcase is stopped.' } : { navigateTo: postUrl(result.postId) }
  );
});

menu.post('/add-post', async (c) => {
  if (!(await isModerator())) return c.json<UiResponse>({ showToast: 'Only moderators can do this.' });
  const { targetId } = await c.req.json<MenuItemRequest>();
  const post = await reddit.getPostById(targetId as T3);
  const result = await addEntry(post, await loadSettings(), true);
  if ((result === 'added' || result === 'queued') && !post.removed) {
    await attempt('remove post', () => post.remove());
  }
  return c.json<UiResponse>({ showToast: RESULTS[result] });
});
