import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error.js';
import { accountTools } from '../models/AccountTools.js';

export const accountToolsRouter = Router();
accountToolsRouter.use(requireAuth);
accountToolsRouter.use((_request, response, next) => { response.setHeader('Cache-Control', 'no-store'); next(); });
const conflict = () => new AppError(409, 'Dữ liệu đã thay đổi trên thiết bị khác. Hãy tải lại rồi thử lại.', 'ACCOUNT_TOOL_CONFLICT');

for (const [key, { schema, model: resource }] of Object.entries(accountTools)) {
  const writeInput = z.object({ value: schema, revision: z.number().int().nonnegative(), expectedUserId: z.string().optional() });
  accountToolsRouter.get('/' + key, async (request, response) => {
    const userId = request.user!.id;
    const row = await resource.findById(userId).lean();
    response.json({ userId, value: row?.value ?? null, revision: row?.revision ?? 0 });
  });
  accountToolsRouter.put('/' + key, async (request, response) => {
    const userId = request.user!.id;
    const { value, revision, expectedUserId } = writeInput.parse(request.body);
    if (expectedUserId && expectedUserId !== userId) throw new AppError(409, 'Tài khoản hiện tại đã thay đổi.', 'ACCOUNT_CHANGED');
    // The account's unique index also protects the first write from two devices.
    try {
      const row = await resource.findOneAndUpdate({ _id: userId, userId, revision }, { $set: { value }, $inc: { revision: 1 } },
        { new: true, upsert: revision === 0 }).lean();
      if (!row) throw conflict();
      response.json({ userId, value: row.value, revision: row.revision });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw conflict();
      throw error;
    }
  });
}
