import type { TaskResponse } from '@devvit/web/server';
import { Hono } from 'hono';
import { sweepOldRounds } from './core/projects';
import { tick } from './core/rounds';
import { api } from './routes/api';
import { forms, menu, validation } from './routes/menu';
import { triggers } from './routes/triggers';

export const app = new Hono();

app.route('/api', api);
// Only Reddit can call /internal/
app.route('/internal/menu', menu);
app.route('/internal/form', forms);
app.route('/internal/settings', validation);
app.route('/internal/triggers', triggers);

app.post('/internal/scheduler/tick', async (c) => {
  await tick(new Date().getUTCMinutes() % 5 === 0);
  return c.json<TaskResponse>({ status: 'ok' });
});
app.post('/internal/scheduler/sweep', async (c) => {
  await sweepOldRounds();
  return c.json<TaskResponse>({ status: 'ok' });
});
