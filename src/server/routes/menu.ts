import { context, reddit } from '@devvit/web/server';
import type {
  MenuItemRequest,
  SettingsValidationRequest,
  SettingsValidationResponse,
  UiResponse,
} from '@devvit/web/shared';
import { Hono } from 'hono';
import { sendToMegathread, takeDown } from '../core/projects';
import { postUrl } from '../core/reddit';
import { endNow, tick } from '../core/rounds';
import { loadSettings } from '../core/settings';
import * as store from '../core/store';
import type { T3 } from '../core/store';
import { parseFields } from '../core/template';
import { isTimeZone } from '../core/text';

export const menu = new Hono();
export const forms = new Hono();
export const validation = new Hono();

for (const routes of [menu, forms]) {
  routes.onError((error, c) => {
    console.error(`[ERROR] ${c.req.path}:`, error);
    return c.json<UiResponse>({ showToast: 'Something went wrong. Check the app log for details.' });
  });
}

const DENIED = 'Only moderators can do this.';

/** The menu is only shown to moderators, but check it here as well */
async function isModerator(): Promise<boolean> {
  const user = await reddit.getCurrentUser();
  if (!user) return false;
  return (await user.getModPermissionsForSubreddit(context.subredditName)).length > 0;
}

menu.post('/open', async (c) => {
  if (!(await isModerator())) return c.json<UiResponse>({ showToast: DENIED });
  let round = await store.getCurrentRound();
  if (round?.status !== 'open') {
    await tick(true);
    round = await store.getCurrentRound();
  }
  if (round?.status === 'open' && round.postId) return c.json<UiResponse>({ navigateTo: postUrl(round.postId) });
  const { active } = await loadSettings();
  return c.json<UiResponse>({
    showToast: active ? 'The megathread is being created. Try again in a minute.' : 'Turn on "Active" in the app settings first.',
  });
});

menu.post('/end', (c) =>
  c.json<UiResponse>({
    showForm: {
      name: 'endWeek',
      form: {
        title: 'Start the next week now?',
        description:
          'Nominations close right away, the winners are told, and a new megathread is posted. This cannot be undone. If "Active" is off in the settings, no new one is posted.',
        acceptLabel: 'End this week',
        fields: [],
      },
    },
  })
);

forms.post('/end', async (c) => {
  if (!(await isModerator())) return c.json<UiResponse>({ showToast: DENIED });
  const round = await endNow();
  if (!round) return c.json<UiResponse>({ showToast: 'There is nothing to end, or the app is busy. Try again in a minute.' });
  return c.json<UiResponse>(
    round.status === 'open' && round.postId ? { navigateTo: postUrl(round.postId) } : { showToast: 'This week has ended.' }
  );
});

menu.post('/send', async (c) => {
  if (!(await isModerator())) return c.json<UiResponse>({ showToast: DENIED });
  const { targetId } = await c.req.json<MenuItemRequest>();
  const post = await reddit.getPostById(targetId as T3);
  if (!(await sendToMegathread(post, await loadSettings(), { byModerator: true }))) {
    return c.json<UiResponse>({ showToast: "The author was already told, can't be told because it's a bot or a deleted account, or there is no megathread yet." });
  }
  await takeDown(post);
  return c.json<UiResponse>({ showToast: 'Post removed. Its author was told how to add the project to the megathread.' });
});

validation.post('/time-zone', async (c) => {
  const { value } = await c.req.json<SettingsValidationRequest<string>>();
  return c.json<SettingsValidationResponse>(
    !value?.trim() || isTimeZone(value.trim())
      ? { success: true }
      : { success: false, error: 'Use a name like Europe/Berlin, America/New_York or UTC.' }
  );
});

validation.post('/fields', async (c) => {
  const { value } = await c.req.json<SettingsValidationRequest<string>>();
  return c.json<SettingsValidationResponse>(
    !value?.trim() || parseFields(value).length > 0
      ? { success: true }
      : { success: false, error: 'Add at least one line, such as "Project Name*".' }
  );
});

validation.post('/thread-text', async (c) => {
  const { value } = await c.req.json<SettingsValidationRequest<string>>();
  return c.json<SettingsValidationResponse>(
    !value?.trim() || /\{(howto|template)\}/.test(value)
      ? { success: true }
      : { success: false, error: 'Add {howto} where the text should explain how to add a project.' }
  );
});
