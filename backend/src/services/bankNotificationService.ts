import { createECDH, createHash } from 'node:crypto';
import * as webPush from 'web-push';

// Use the caller's database connection: standalone Vercel webhooks and Express
// can run in different processes and use different Mongoose versions.
export type NotificationDatabase = { collection(name: string): any };
export type BankNotification = { id: string; amount: number; type: string; duplicate: boolean };
export type DeviceSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };
type StoredSubscription = DeviceSubscription & { _id: string; vapidPublicKey?: string; updatedAt?: Date };

export type PushDelivery = {
  outcome: 'sent' | 'not-registered' | 'expired' | 'key-mismatch' | 'vapid-rejected' | 'temporarily-unavailable' | 'rejected';
  status?: number;
  reason?: string;
};

export const subscriptionId = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex');
const knownRejections = new Set(['BadTtl', 'BadUrgency', 'BadWebPushRequest', 'BadWebPushTopic', 'PayloadTooLarge']);

export function pushConfiguration() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(privateKey)) return null;

  try {
    const contact = new URL(subject);
    const validContact = contact.protocol === 'mailto:'
      ? /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(decodeURIComponent(contact.pathname))
      : contact.protocol === 'https:' && contact.hostname.includes('.') && !contact.hostname.endsWith('.localhost')
        && !contact.username && !contact.password && contact.hostname !== '127.0.0.1';
    if (!validContact) return null;

    const key = createECDH('prime256v1');
    key.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    if (key.getPublicKey().toString('base64url') !== publicKey) return null;
    return { publicKey, privateKey, subject };
  } catch { return null; }
}

export function isPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    const host = url.hostname;
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && (
      host === 'fcm.googleapis.com' || host.endsWith('.push.apple.com') ||
      host === 'updates.push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com') ||
      host.endsWith('.notify.windows.com')
    );
  } catch { return false; }
}

function pushFailure(error: unknown): PushDelivery {
  const { statusCode: status, body } = (error ?? {}) as { statusCode?: number; body?: string };
  let reason: string | undefined;
  try { reason = body ? JSON.parse(body)?.reason : undefined; } catch { /* Some providers use plain text. */ }
  if (status === 404 || status === 410) return { outcome: 'expired', status };
  if (reason === 'VapidPkHashMismatch') return { outcome: 'key-mismatch', status, reason };
  if (reason === 'BadJwtToken' || reason === 'BadVapidPublicKey' || reason === 'BadAuthorizationHeader') return { outcome: 'vapid-rejected', status, reason };
  if (status === 401 || status === 403) return { outcome: 'vapid-rejected', status };
  if (!status || status === 429 || status >= 500) return { outcome: 'temporarily-unavailable', status };
  return { outcome: 'rejected', status, reason: reason && knownRejections.has(reason) ? reason : undefined };
}

async function deliver(db: NotificationDatabase, userId: string, device: StoredSubscription, payload: string, config: NonNullable<ReturnType<typeof pushConfiguration>>): Promise<PushDelivery> {
  if (device.vapidPublicKey && device.vapidPublicKey !== config.publicKey) return { outcome: 'key-mismatch' };
  if (!isPushEndpoint(device.endpoint)) return { outcome: 'rejected' };
  try {
    await webPush.sendNotification(device, payload, { vapidDetails: config, TTL: 3600, urgency: 'high', timeout: 5000 });
    return { outcome: 'sent' };
  } catch (error) {
    const result = pushFailure(error);
    if (result.outcome === 'expired') {
      await db.collection('pushsubscriptions').deleteOne({ _id: device._id, userId, updatedAt: device.updatedAt ?? { $exists: false } });
    } else {
      console.error('[bank-push] delivery failed', { provider: new URL(device.endpoint).hostname, ...result });
    }
    return result;
  }
}

export async function sendTestNotification(db: NotificationDatabase, userId: string, endpoint: string, config: NonNullable<ReturnType<typeof pushConfiguration>>): Promise<PushDelivery> {
  const device = await db.collection('pushsubscriptions').findOne({ _id: subscriptionId(endpoint), userId }) as StoredSubscription | null;
  if (!device) return { outcome: 'not-registered' };
  return deliver(db, userId, device, JSON.stringify({
    title: 'CapMoney: Thông báo thử',
    body: 'Thiết bị này đã kết nối thông báo MB Bank.',
    tag: `capmoney-test-${Date.now()}`,
    url: '/app/settings?section=notifications',
  }), config);
}

export async function sendBankNotifications(db: NotificationDatabase, userId: string, transactions: BankNotification[]) {
  const configuration = pushConfiguration();
  const fresh = transactions.filter(tx => !tx.duplicate);
  if (!configuration || !fresh.length) return;
  // Notification failures must never undo a committed bank transaction or cause
  // the provider to apply the same payment again.
  try {
    for (const tx of fresh) {
      const income = tx.type === 'income';
      const payload = JSON.stringify({
        title: income ? 'MB Bank: Nhận tiền' : 'MB Bank: Chuyển tiền',
        body: `${income ? '+' : '−'}${tx.amount.toLocaleString('vi-VN')} ₫`,
        tag: `mbbank-${tx.id}`, url: '/app/transactions', transactionId: tx.id,
      });
      const devices = await db.collection('pushsubscriptions').find({ userId }).limit(50).toArray() as StoredSubscription[];
      await Promise.all(devices.map(device => deliver(db, userId, device, payload, configuration)));
    }
  } catch { console.error('[bank-push] notification service unavailable'); }
}
