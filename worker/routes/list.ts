import { Hono } from 'hono';
import type { AuthEnv } from '../middleware/auth';
import { listSharedTimeline } from '../services/database';

const list = new Hono<AuthEnv>();

list.get('/', async (c) => {
  const user = c.get('user');
  const qPage = c.req.query('page');
  const qPageSize = c.req.query('pageSize');

  const page = Math.max(1, Number(qPage) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(qPageSize) || 24));

  const result = await listSharedTimeline(c.env, user, page, pageSize);
  return c.json({
    items: result.items,
    total: result.total,
    page,
    pageSize,
  });
});

export default list;
