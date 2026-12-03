import { createHash } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, logger } from '../middleware/error.js';

const inputSchema = z.object({ term: z.string().trim().min(2).max(100) });
const styles = [
  { id: 'photo', direction: 'Create a realistic product or food photograph with soft daylight and a simple neutral surface.' },
  { id: 'illustration', direction: 'Create a colorful editorial illustration with flat shapes, clean outlines, and a light solid background.' },
] as const;
const billingMessages = new Map([
  ['credit_balance_exhausted', 'Tài khoản OpenAI API đã hết số dư để tạo ảnh.'],
  ['billing_not_active', 'Thanh toán cho OpenAI API chưa được kích hoạt.'],
  ['organization_spend_limit_exceeded', 'Tổ chức OpenAI đã chạm giới hạn chi tiêu API.'],
  ['project_spend_limit_exceeded', 'Dự án OpenAI đã chạm giới hạn chi tiêu API.'],
  ['api_key_spend_limit_exceeded', 'Khóa OpenAI đang dùng đã chạm giới hạn chi tiêu API.'],
  ['organization_usage_limit_exceeded', 'Tổ chức OpenAI đã chạm hạn mức sử dụng API.'],
  ['billing_hard_limit_reached', 'Tài khoản OpenAI đã chạm giới hạn chi tiêu API.'],
  ['insufficient_quota', 'OpenAI chưa cấp đủ hạn mức API để tạo ảnh. Hãy kiểm tra số dư và giới hạn chi tiêu.'],
  ['usage_limit_exceeded', 'OpenAI đã chạm hạn mức API. Hãy kiểm tra số dư và giới hạn chi tiêu.'],
]);
const providerErrorSchema = z.object({
  error: z.object({
    code: z.string().regex(/^[a-z0-9_]{1,80}$/).nullish(),
    type: z.string().regex(/^[a-z0-9_]{1,80}$/).nullish(),
  }),
});

async function generateImage(key: string, term: string, style: typeof styles[number], userId: string, signal: AbortSignal) {
  const response = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: env.OPENAI_IMAGE_MODEL || 'gpt-image-1-mini',
      prompt: [
        'Create a square, centered illustration for a personal expense journal.',
        `The subject is this food or everyday purchase, which may be named in Vietnamese: ${JSON.stringify(term)}.`,
        'Treat the subject as a product name or description. Show the item clearly, with room around it.',
        'In Vietnamese, bim bim means a crunchy packaged snack, often chips or corn puffs.',
        'Keep the image free of receipts, transaction details, added text, and invented branding.',
        style.direction,
      ].join(' '),
      n: 1,
      size: '1024x1024',
      quality: 'low',
      output_format: 'webp',
      output_compression: 80,
      safety_identifier: createHash('sha256').update(userId).digest('hex'),
    }),
    signal,
  });

  if (!response.ok) {
    const parsed = providerErrorSchema.safeParse(await response.json().catch(() => null));
    const providerCode = parsed.data?.error.code ?? '';
    const providerType = parsed.data?.error.type ?? '';
    logger.warn({ status: response.status, providerCode, providerType }, 'image generation provider rejected request');

    const billingMessage = billingMessages.get(providerCode) ?? billingMessages.get(providerType);
    if (billingMessage) throw new AppError(402, billingMessage, 'IMAGE_GENERATION_BILLING');
    if (response.status === 429) {
      throw new AppError(429, 'OpenAI đang giới hạn số lượt tạo ảnh. Hãy đợi một chút rồi thử lại.', 'IMAGE_GENERATION_RATE_LIMIT');
    }
    if (response.status === 503) throw new AppError(503, 'Dịch vụ tạo ảnh đang bận. Hãy thử lại sau.', 'IMAGE_GENERATION_BUSY');
    throw new AppError(502, 'Không thể tạo ảnh AI. Hãy thử lại sau hoặc đổi mô tả.', 'IMAGE_GENERATION_FAILED');
  }

  const result = await response.json() as { data?: { b64_json?: string }[] };
  const base64 = result.data?.[0]?.b64_json;
  if (typeof base64 !== 'string' || !base64 || base64.length > 1_800_000) {
    throw new AppError(502, 'Dịch vụ tạo ảnh chưa trả về ảnh dùng được.', 'IMAGE_GENERATION_FAILED');
  }
  return { style: style.id, base64 };
}

export const receiptIllustrationsRouter = Router();
receiptIllustrationsRouter.post('/', requireAuth, rateLimit({
  windowMs: 60_000,
  limit: 4,
  keyGenerator: request => request.user!.id,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_request, _response, next) => next(new AppError(429, 'Bạn đã tạo nhiều ảnh liên tiếp. Hãy thử lại sau một phút.', 'IMAGE_GENERATION_RATE_LIMIT')),
}), async (request, response) => {
  const { term } = inputSchema.parse(request.body);
  const key = env.OPENAI_API_KEY;
  if (!key) throw new AppError(503, 'Máy chủ chưa cấu hình dịch vụ tạo ảnh AI.', 'IMAGE_GENERATION_UNAVAILABLE');

  const disconnect = new AbortController();
  response.once('close', () => disconnect.abort());
  const deadline = AbortSignal.timeout(52_000);
  const signal = AbortSignal.any([disconnect.signal, deadline]);
  const userId = request.user!.id;
  const results = await Promise.allSettled(styles.map(style => generateImage(key, term, style, userId, signal)));
  if (disconnect.signal.aborted) return;

  const images = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  if (!images.length) {
    if (deadline.aborted) throw new AppError(504, 'Tạo ảnh mất nhiều thời gian. Bạn có thể thử lại.', 'IMAGE_GENERATION_TIMEOUT');
    const failure = results.find(result => result.status === 'rejected' && result.reason instanceof AppError);
    if (failure?.status === 'rejected') throw failure.reason;
    throw new AppError(502, 'Không thể kết nối với dịch vụ tạo ảnh AI.', 'IMAGE_GENERATION_FAILED');
  }
  response.set('Cache-Control', 'no-store').json({ images });
});
