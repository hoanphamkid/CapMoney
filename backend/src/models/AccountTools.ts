import { model, Schema, type ClientSession, type Types } from 'mongoose';
import { z } from 'zod';

const amount = z.number().int().min(0).max(1_000_000_000_000);
const positiveAmount = amount.min(1);
export const budgetInput = z.object({
  monthlyLimit: amount, dailyLimit: amount,
  categoryLimits: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,59}$/), amount),
});
export const savingsInput = z.object({
  goalName: z.string().trim().min(1).max(100),
  targetAmount: amount, savedAmount: amount,
  history: z.array(z.object({ id: z.string().min(1).max(80), amount: positiveAmount, date: z.iso.date() })).max(20),
});
export const challengeInput = z.array(z.number().int().min(1).max(30)).max(30)
  .transform(days => [...new Set(days)].sort((a, b) => a - b));
export const accountToolsSnapshot = z.object({
  budget: budgetInput.nullable(), savings: savingsInput.nullable(), challenge30: challengeInput.nullable(),
});

type AccountToolDocument = { userId: Types.ObjectId; revision: number; value: unknown };
function accountToolSchema() {
  return new Schema<AccountToolDocument>({
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    revision: { type: Number, default: 0 },
    value: { type: Schema.Types.Mixed },
  });
}

export const BudgetModel = model('Budget', accountToolSchema());
export const SavingsJarModel = model('SavingsJar', accountToolSchema());
export const SavingsChallengeModel = model('SavingsChallenge', accountToolSchema());

export const accountTools = {
  budget: { schema: budgetInput, model: BudgetModel },
  savings: { schema: savingsInput, model: SavingsJarModel },
  challenge30: { schema: challengeInput, model: SavingsChallengeModel },
};
export type AccountToolsSnapshot = z.infer<typeof accountToolsSnapshot>;

export async function captureAccountTools(userId: string, session?: ClientSession): Promise<AccountToolsSnapshot> {
  const entries: Array<[string, unknown]> = [];
  for (const [key, { model: resource }] of Object.entries(accountTools)) {
    const row = await resource.findById(userId).session(session ?? null).lean();
    entries.push([key, row?.value ?? null]);
  }
  return accountToolsSnapshot.parse(Object.fromEntries(entries));
}

export async function restoreAccountTools(userId: string, values: AccountToolsSnapshot, session: ClientSession) {
  for (const key of Object.keys(accountTools) as Array<keyof AccountToolsSnapshot>) {
    await accountTools[key].model.updateOne({ _id: userId, userId }, { $set: { value: values[key] }, $inc: { revision: 1 } },
      { session, upsert: values[key] !== null });
  }
}
