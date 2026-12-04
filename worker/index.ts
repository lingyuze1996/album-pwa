import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireWrite, sessionAuth } from './middleware/auth';
import admin from './routes/admin';
import auth from './routes/auth';
import media from './routes/get';
import list from './routes/list';
import upload from './routes/upload';

const app = new Hono<{ Bindings: Env }>();

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status);
  }
  console.error('Unhandled worker error:', err);
  const message =
    err instanceof Error ? err.message : 'Internal server error';
  return c.json({ error: message }, 500);
});

// Public auth routes
app.route('/api/auth', auth);

// Protected API routes
app.use('/api/list/*', sessionAuth);
app.use('/api/list', sessionAuth);
app.use('/api/upload/*', sessionAuth, requireWrite);
app.use('/api/media/*', sessionAuth);
app.use('/api/admin/*', sessionAuth);

app.route('/api/list', list);
app.route('/api/upload', upload);
app.route('/api/media', media);
app.route('/api/admin', admin);

export default app;
