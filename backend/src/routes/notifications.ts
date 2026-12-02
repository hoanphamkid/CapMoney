import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error.js';
import { isPushEndpoint, pushConfiguration, sendTestNotification, subscriptionId } from '../services/bankNotificationService.js';

export const notificationsRouter = Router();
notificationsRouter.use((_request, response, next) => { response.setHeader('Cache-Control', 'no-store'); next(); });

const endpointSchema = z.string().max(2048).refine(isPushEndpoint, 'Địa chỉ nhận thông báo không hợp lệ.');
const endpointBody = z.object({ endpoint: endpointSchema });
const subscriptionSchema = z.object({
  endpoint: endpointSchema,
  keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }),
  vapidPublicKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/).optional(),
});

notificationsRouter.get('/config', (_request, response) => {
  const config = pushConfiguration();
  response.json({ enabled: !!config, publicKey: config?.publicKey ?? null });
});

// The VAPID public key is intentionally public; exposing this read-only status
// lets an administrator verify deployment configuration before testing a device.
notificationsRouter.use(requireAuth);

notificationsRouter.post('/subscription/status', async (request, response) => {
  const { endpoint } = endpointBody.parse(request.body);
  const subscription = await mongoose.connection.db!.collection('pushsubscriptions').findOne({ _id: subscriptionId(endpoint) as any, userId: request.user!.id });
  const config = pushConfiguration();
  response.json({ enabled: Boolean(subscription && (!config || !subscription.vapidPublicKey || subscription.vapidPublicKey === config.publicKey)) });
});

notificationsRouter.post('/subscription', async (request, response) => {
  const config = pushConfiguration();
  if (!config) throw new AppError(503, 'Cấu hình khóa thông báo (VAPID) trên máy chủ chưa hợp lệ.', 'PUSH_NOT_CONFIGURED');
  const { vapidPublicKey, ...subscription } = subscriptionSchema.parse(request.body);
  if (vapidPublicKey && vapidPublicKey !== config.publicKey) {
    throw new AppError(409, 'Khóa thông báo đã thay đổi. Hãy mở lại mục Thông báo và bật lại.', 'PUSH_KEY_CHANGED');
  }
  await mongoose.connection.db!.collection('pushsubscriptions').updateOne(
    { _id: subscriptionId(subscription.endpoint) as any },
    { $set: { ...subscription, ...(vapidPublicKey && { vapidPublicKey }), userId: request.user!.id, updatedAt: new Date() } }, { upsert: true },
  );
  response.status(201).json({ enabled: true });
});

notificationsRouter.delete('/subscription', async (request, response) => {
  const { endpoint } = endpointBody.parse(request.body);
  await mongoose.connection.db!.collection('pushsubscriptions').deleteOne({ _id: subscriptionId(endpoint) as any, userId: request.user!.id });
  response.status(204).end();
});

notificationsRouter.post('/test', async (request, response) => {
  const config = pushConfiguration();
  if (!config) throw new AppError(503, 'Cấu hình khóa thông báo (VAPID) trên máy chủ chưa hợp lệ.', 'PUSH_NOT_CONFIGURED');
  const { endpoint } = endpointBody.parse(request.body);
  const result = await sendTestNotification(mongoose.connection.db!, request.user!.id, endpoint, config);
  response.json(result);
});
