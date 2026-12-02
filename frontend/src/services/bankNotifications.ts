import { authenticatedRequest } from './api';

export type BankPushConfig = { enabled: boolean; publicKey: string | null };
export type BankPushDevice = {
  config: BankPushConfig;
  registration: ServiceWorkerRegistration | null;
  subscription: PushSubscription | null;
  enabled: boolean;
};

type PushTestResult = {
  outcome: 'sent' | 'not-registered' | 'expired' | 'key-mismatch' | 'vapid-rejected' | 'temporarily-unavailable' | 'rejected';
  status?: number;
  reason?: string;
};

export const supportsBankPush = () => window.isSecureContext && 'serviceWorker' in navigator && 'Notification' in window;

export const isHomeScreenApp = () => {
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  return standalone === true || window.matchMedia('(display-mode: standalone)').matches;
};

async function getRegistration() {
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  if (registration.active) {
    void registration.update().catch(() => { /* The active worker can still receive notifications. */ });
    return registration;
  }
  let timer: number | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_resolve, reject) => {
        timer = window.setTimeout(() => reject(new Error('CapMoney chưa khởi động được bộ nhận thông báo. Hãy mở lại ứng dụng.')), 8000);
      }),
    ]);
  } finally { window.clearTimeout(timer); }
}

function decodeKey(publicKey: string) {
  const base64 = publicKey.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), c => c.charCodeAt(0));
}

function matchesKey(subscription: PushSubscription, key: Uint8Array) {
  const existingKey = subscription.options?.applicationServerKey;
  if (!existingKey) return false;
  const bytes = new Uint8Array(existingKey);
  return bytes.length === key.length && bytes.every((byte, i) => byte === key[i]);
}

export async function prepareBankPush(): Promise<BankPushDevice> {
  const config = await authenticatedRequest<BankPushConfig>('/notifications/config');
  const device: BankPushDevice = { config, registration: null, subscription: null, enabled: false };
  if (!supportsBankPush()) return device;
  const registration = config.enabled ? await getRegistration() : await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager?.getSubscription() ?? null;
  device.registration = registration ?? null;
  device.subscription = subscription;
  if (!subscription || Notification.permission !== 'granted') return device;
  if (config.publicKey && subscription.options?.applicationServerKey && !matchesKey(subscription, decodeKey(config.publicKey))) return device;
  const result = await authenticatedRequest<{ enabled: boolean }>('/notifications/subscription/status', {
    method: 'POST', body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  device.enabled = result.enabled;
  return device;
}

export async function enableBankPush(device: BankPushDevice | null) {
  if (!supportsBankPush()) {
    if (!window.isSecureContext) throw new Error('Thông báo chỉ hoạt động trên HTTPS. Hãy mở bản CapMoney có địa chỉ bắt đầu bằng https://.');
    throw new Error('Trình duyệt này chưa hỗ trợ thông báo web. Trên iPhone/iPad, hãy dùng Safari, chọn Chia sẻ → Thêm vào Màn hình chính, rồi mở CapMoney từ biểu tượng đó.');
  }
  if (!device) throw new Error('Chưa kiểm tra được cấu hình. Hãy mở lại mục Thông báo rồi thử lại.');
  const { config, registration } = device;
  if (!config.enabled || !config.publicKey) throw new Error('Máy chủ chưa cấu hình thông báo đẩy. Cần thêm bộ khóa VAPID rồi triển khai lại.');
  if (!registration?.pushManager) throw new Error('iPhone chưa nhận CapMoney là web app. Hãy mở CapMoney từ biểu tượng đã thêm vào Màn hình chính.');
  if (Notification.permission === 'denied') throw new Error('Hãy cho phép thông báo cho CapMoney trong cài đặt thiết bị.');

  const key = decodeKey(config.publicKey);
  let subscription = device.subscription;
  if (subscription && !matchesKey(subscription, key)) {
    await revokeSubscription(subscription);
    subscription = null;
  }
  try {
    // For a new subscription the preloaded worker lets Safari prompt inside the click gesture.
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new Error('Hãy cho phép thông báo và mở CapMoney từ biểu tượng trên Màn hình chính nếu dùng iPhone hoặc iPad.');
    }
    throw error;
  }
  await authenticatedRequest('/notifications/subscription', {
    method: 'POST', body: JSON.stringify({ ...subscription.toJSON(), vapidPublicKey: config.publicKey }),
  });
  return subscription;
}

export async function testBankPush(): Promise<PushTestResult> {
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return { outcome: 'not-registered' };
  return authenticatedRequest<PushTestResult>('/notifications/test', {
    method: 'POST', body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
}

export async function disableBankPush() {
  if (!supportsBankPush()) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return;
  await revokeSubscription(subscription);
  const notifications = await registration?.getNotifications?.().catch(() => []);
  notifications?.forEach(notification => notification.close());
}

async function revokeSubscription(subscription: PushSubscription) {
  try { await subscription.unsubscribe(); }
  finally {
    await authenticatedRequest('/notifications/subscription', {
      method: 'DELETE', body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => { /* The push service can retire the endpoint on its next delivery attempt. */ });
  }
}
