import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import * as fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../app.js';
import { UserModel } from '../models/User.js';
import { WalletModel } from '../models/Wallet.js';
import { TransactionModel } from '../models/Transaction.js';
import { signAccessToken } from '../utils/jwt.js';
import { logger } from '../middleware/error.js';
import { env } from '../config/env.js';
import { captureAccount } from '../services/backupService.js';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, mkdir: vi.fn(actual.mkdir), writeFile: vi.fn(actual.writeFile) };
});

const app = createApp();
const photo = Buffer.from('test receipt image');
let database: MongoMemoryReplSet;
let cookie: string;
let otherCookie: string;
let walletId: string;
let transactionId: string;
const originalMongoUri = env.MONGO_URI;

beforeAll(async () => {
  logger.level = 'silent';
  const systemBinary = [process.env.MONGOMS_SYSTEM_BINARY, 'C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe', 'C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe'].find(candidate => candidate && existsSync(candidate));
  database = await MongoMemoryReplSet.create({ binary: { ...(systemBinary ? { systemBinary } : {}), checkMD5: false }, replSet: { count: 1 } });
  env.MONGO_URI = database.getUri('finance_tests');
  await mongoose.connect(env.MONGO_URI);
  for (const model of [UserModel, WalletModel, TransactionModel]) await model.init();
  const [owner, other] = await UserModel.create([
    { email: 'photo-owner@example.test', name: 'Owner', passwordHash: 'test-only' },
    { email: 'photo-other@example.test', name: 'Other', passwordHash: 'test-only' },
  ]);
  cookie = `capmoney_access=${signAccessToken({ sub: String(owner._id), role: 'user' })}`;
  otherCookie = `capmoney_access=${signAccessToken({ sub: String(other._id), role: 'user' })}`;
  const wallet = await WalletModel.create({ userId: owner._id, name: 'Wallet', type: 'cash', balanceMinor: 1000000 });
  walletId = String(wallet._id);
}, 60000);

afterEach(async () => {
  vi.restoreAllMocks();
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  vi.mocked(fs.mkdir).mockReset().mockImplementation(actual.mkdir);
  vi.mocked(fs.writeFile).mockReset().mockImplementation(actual.writeFile);
});
afterAll(async () => {
  env.MONGO_URI = originalMongoUri;
  await mongoose.disconnect();
  await database?.stop();
}, 30000);

function postReceipt() {
  return request(app).post('/api/transactions').set('Cookie', cookie)
    .field('type', 'expense').field('amount', '3000').field('note', 'Ăn uống')
    .field('categoryId', 'food').field('walletId', walletId)
    .field('transactionDate', '2026-11-13').field('transactionTime', '09:27:00')
    .field('idempotencyKey', randomUUID())
    .attach('image', photo, { filename: 'receipt.jpg', contentType: 'image/jpeg' });
}

describe('AI receipt illustrations', () => {
  it('requires an authenticated session and a configured provider key', async ({ onTestFinished }) => {
    const original = env.OPENAI_API_KEY;
    onTestFinished(() => { env.OPENAI_API_KEY = original; });
    env.OPENAI_API_KEY = undefined;
    const provider = vi.spyOn(globalThis, 'fetch');
    const endpoint = '/api/transaction-illustrations';
    expect((await request(app).post(endpoint).send({ term: 'bim bim' })).status).toBe(401);
    const unavailable = await request(app).post(endpoint).set('Cookie', cookie).send({ term: 'bim bim' });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.error.code).toBe('IMAGE_GENERATION_UNAVAILABLE');
    expect(provider).not.toHaveBeenCalled();
  });

  it('requests two styles using only the entered subject and returns previews', async ({ onTestFinished }) => {
    const original = env.OPENAI_API_KEY;
    onTestFinished(() => { env.OPENAI_API_KEY = original; });
    env.OPENAI_API_KEY = 'test-image-generation-key';
    const base64 = photo.toString('base64');
    const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ data: [{ b64_json: base64 }] }),
    );
    const result = await request(app).post('/api/transaction-illustrations').set('Cookie', cookie)
      .send({ term: ' bim bim ', note: 'private bank transfer details', amount: 10000 });
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body.images).toEqual([{ style: 'photo', base64 }, { style: 'illustration', base64 }]);
    expect(provider).toHaveBeenCalledTimes(2);
    const prompts = provider.mock.calls.map(([url, options]) => {
      expect(url).toBe('https://api.openai.com/v1/images/generations');
      expect(options?.headers).toMatchObject({ Authorization: 'Bearer test-image-generation-key' });
      const payload = JSON.parse(String(options?.body));
      expect(payload).toMatchObject({ n: 1, output_format: 'webp' });
      expect(payload.prompt).toContain('"bim bim"');
      expect(payload.prompt).not.toContain('private bank transfer details');
      return payload.prompt;
    });
    expect(prompts[0]).not.toBe(prompts[1]);
  });

  it.for([
    { code: 'credit_balance_exhausted', type: 'insufficient_quota', status: 402, appCode: 'IMAGE_GENERATION_BILLING', message: 'hết số dư' },
    { code: 'rate_limit_exceeded', type: 'rate_limit_error', status: 429, appCode: 'IMAGE_GENERATION_RATE_LIMIT', message: 'giới hạn số lượt' },
  ])('reports $code from the provider as $appCode', async ({ code, type, status, appCode, message }, { onTestFinished }) => {
    const original = env.OPENAI_API_KEY;
    onTestFinished(() => { env.OPENAI_API_KEY = original; });
    env.OPENAI_API_KEY = 'test-image-generation-key';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ error: { code, type } }, { status: 429 }),
    );
    const result = await request(app).post('/api/transaction-illustrations').set('Cookie', cookie)
      .send({ term: 'bim bim' });
    expect(result.status).toBe(status);
    expect(result.body.error).toMatchObject({ code: appCode, message: expect.stringContaining(message) });
  });
});

describe('transaction date range', () => {
  it('paginates matching transactions with both endpoints included', async ({ onTestFinished }) => {
    const owner = await UserModel.create({ email: 'range-owner@example.test', name: 'Owner', passwordHash: 'test-only' });
    onTestFinished(async () => {
      await TransactionModel.deleteMany({ userId: owner._id });
      await UserModel.deleteOne({ _id: owner._id });
    });
    const access = `capmoney_access=${signAccessToken({ sub: String(owner._id), role: 'user' })}`;
    const from = '2026-09-29';
    const to = '2026-10-02';
    const dates = ['2026-09-28', from, ...Array<string>(500).fill(to), '2026-10-03'];
    await TransactionModel.insertMany(dates.map((dateKey, index) => ({
      userId: owner._id, type: 'expense', amountMinor: 10_000, dateKey, transactionDate: new Date(dateKey),
      idempotencyKey: `range-${index}`,
    })));

    const first = await request(app).get('/api/transactions').set('Cookie', access).query({ from, to, cursor: 'start' });
    expect(first.status).toBe(200);
    expect(first.body.transactions).toHaveLength(500);
    expect(first.body.transactions.every((row: { dateKey: string }) => row.dateKey === to)).toBe(true);
    expect(first.body.nextCursor).toBe(first.body.transactions[499].id);

    const second = await request(app).get('/api/transactions').set('Cookie', access).query({ from, to, cursor: first.body.nextCursor });
    expect(second.status).toBe(200);
    expect(second.body.transactions).toMatchObject([{ dateKey: from }]);
    expect(second.body.nextCursor).toBeNull();
    const unbounded = await request(app).get('/api/transactions').set('Cookie', access).query({ cursor: 'start' });
    expect(unbounded.status).toBe(200);
    expect(unbounded.body.transactions).toHaveLength(500);
    const rest = await request(app).get('/api/transactions').set('Cookie', access).query({ cursor: unbounded.body.nextCursor });
    expect(rest.body.transactions).toHaveLength(3);
    const summary = await request(app).get('/api/transactions/stats').set('Cookie', access).query({ from, to });
    expect(summary.body).toMatchObject({ income: 0, expense: 50100, count: 501, noPhoto: 501, days: {
      [from]: { expense: 100, count: 1 }, [to]: { expense: 50000, count: 500 },
    } });
    expect((await request(app).get('/api/transactions/stats').set('Cookie', access).query({ from, to, search: '.*' })).body.count).toBe(0);
  });
});

describe('receipt transaction storage', () => {
  it('saves a receipt on a read-only server and preserves it after reconnecting', async () => {
    const readOnlyError = Object.assign(new Error('read-only file system'), { code: 'EROFS' });
    vi.mocked(fs.mkdir).mockClear().mockRejectedValue(readOnlyError);
    vi.mocked(fs.writeFile).mockClear().mockRejectedValue(readOnlyError);
    const result = await postReceipt();
    expect(result.status).toBe(201);
    transactionId = result.body.transaction.id;
    expect((await WalletModel.findById(walletId).lean())!.balanceMinor).toBe(700000);
    await mongoose.disconnect();
    await mongoose.connect(database.getUri('finance_tests'));
    const image = await request(app).get(result.body.transaction.imageUrl).set('Cookie', cookie);
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toContain('image/jpeg');
    expect(image.body).toEqual(photo);
    expect(fs.mkdir).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('keeps receipt images private', async () => {
    const url = `/api/transactions/${transactionId}/image`;
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set('Cookie', otherCookie)).status).toBe(404);
  });

  it('opens the linked bank transaction for its owner and replaces only its receipt image', async () => {
    const url = `/api/transactions/${transactionId}`;
    const imageUrl = `${url}/image`;
    const replacement = Buffer.from('replacement receipt image');
    const replace = (sessionCookie: string) => request(app).patch(imageUrl).set('Cookie', sessionCookie)
      .attach('image', replacement, { filename: 'new-receipt.png', contentType: 'image/png' });
    await TransactionModel.updateOne({ _id: transactionId }, { $set: { source: 'webhook_mbbank' } });
    const before = await request(app).get(url).set('Cookie', cookie);
    expect(before.status).toBe(200);
    expect(before.body.transaction.source).toBe('webhook_mbbank');
    expect((await request(app).get(url).set('Cookie', otherCookie)).status).toBe(404);
    expect((await replace(otherCookie)).status).toBe(404);
    const saved = await replace(cookie);
    expect(saved.status).toBe(200);
    expect(saved.body.imageUrl).not.toBe(before.body.transaction.imageUrl);

    const after = await request(app).get(url).set('Cookie', cookie);
    expect(after.body.transaction).toEqual({
      ...before.body.transaction, imageUrl: saved.body.imageUrl, imageMimeType: 'image/png',
      revision: before.body.transaction.revision + 1,
    });
    expect((await request(app).get(saved.body.imageUrl).set('Cookie', cookie)).body).toEqual(replacement);
    const calendar = await request(app).get(`/api/calendar/day/${after.body.transaction.dateKey}`).set('Cookie', cookie);
    expect(calendar.body.transactions).toContainEqual(expect.objectContaining({ id: transactionId, source: 'webhook_mbbank', imageUrl: saved.body.imageUrl }));
    expect((await WalletModel.findById(walletId).lean())!.balanceMinor).toBe(700000);
    expect(await mongoose.connection.db!.collection('transaction_images.files').countDocuments()).toBe(1);
  });

  it('deletes the receipt and restores the wallet balance with the transaction', async () => {
    expect((await request(app).delete(`/api/transactions/${transactionId}`).set('Cookie', cookie)).status).toBe(204);
    expect((await WalletModel.findById(walletId).lean())!.balanceMinor).toBe(1000000);
    expect(await mongoose.connection.db!.collection('transaction_images.files').countDocuments()).toBe(0);
    expect(await mongoose.connection.db!.collection('transaction_images.chunks').countDocuments()).toBe(0);
  });

  it('removes an uploaded image when the transaction fails', async () => {
    vi.spyOn(TransactionModel, 'create').mockRejectedValueOnce(new Error('simulated database write failure'));
    expect((await postReceipt()).status).toBe(500);
    expect((await WalletModel.findById(walletId).lean())!.balanceMinor).toBe(1000000);
    expect(await TransactionModel.countDocuments()).toBe(0);
    expect(await mongoose.connection.db!.collection('transaction_images.files').countDocuments()).toBe(0);
    expect(await mongoose.connection.db!.collection('transaction_images.chunks').countDocuments()).toBe(0);
  });

  it('moves an edited expense and its replacement photo to another wallet with exact balances', async () => {
    const originalWallet = (await WalletModel.findById(walletId).lean())!;
    const destination = await WalletModel.create({ userId: originalWallet.userId, name: 'Bank', type: 'bank', balanceMinor: 2000000, color: '#3c6684' });
    const created = await postReceipt();
    expect(created.status).toBe(201);
    const id = created.body.transaction.id;
    const replacement = Buffer.from('replacement album receipt');
    const edited = await request(app).put(`/api/transactions/${id}`).set('Cookie', cookie)
      .field('type', 'expense').field('amount', '3000').field('note', 'Updated receipt')
      .field('categoryId', 'bills').field('walletId', String(destination._id))
      .field('transactionDate', '2026-11-13').field('transactionTime', '00:50:00')
      .attach('image', replacement, { filename: 'album.jpg', contentType: 'image/jpeg' });
    expect(edited.status).toBe(200);
    expect(edited.body.transaction.walletId).toBe(String(destination._id));
    expect((await WalletModel.findById(walletId).lean())!.balanceMinor).toBe(originalWallet.balanceMinor);
    expect((await WalletModel.findById(destination._id).lean())!.balanceMinor).toBe(1700000);
    const image = await request(app).get(edited.body.transaction.imageUrl).set('Cookie', cookie);
    expect(image.body).toEqual(replacement);
    expect(await mongoose.connection.db!.collection('transaction_images.files').countDocuments()).toBe(1);
    const renamed = await request(app).patch(`/api/wallets/${destination._id}`).set('Cookie', cookie).send({ name: 'MB Bank' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.wallet).toMatchObject({ name: 'MB Bank', type: 'bank', color: '#3c6684', balanceMinor: 1700000 });
    expect((await request(app).delete(`/api/transactions/${id}`).set('Cookie', cookie)).status).toBe(204);
    expect((await WalletModel.findById(destination._id).lean())!.balanceMinor).toBe(2000000);
  });

  it('keeps AI provenance on a saved illustration until the image is replaced', async () => {
    const created = await postReceipt();
    expect(created.status).toBe(201);
    const id = created.body.transaction.id;
    const edit = () => request(app).put(`/api/transactions/${id}`).set('Cookie', cookie)
      .field('type', 'expense').field('amount', '3000').field('categoryId', 'food')
      .field('walletId', walletId).field('transactionDate', '2026-11-13');
    const saved = await edit().field('imageOrigin', 'ai')
      .attach('image', photo, { filename: 'minh-hoa.webp', contentType: 'image/webp' });
    expect(saved.status).toBe(200);
    expect(saved.body.transaction.imageOrigin).toBe('ai');
    expect((await edit().field('note', 'Bim bim')).body.transaction.imageOrigin).toBe('ai');
    const calendar = await request(app).get('/api/calendar/day/2026-11-13').set('Cookie', cookie);
    expect(calendar.body.transactions).toContainEqual(expect.objectContaining({ id, imageOrigin: 'ai' }));
    const row = await TransactionModel.findById(id).lean();
    const backup = await captureAccount(String(row!.userId), {});
    expect(backup.transactions).toContainEqual(expect.objectContaining({ id, imageOrigin: 'ai' }));

    const replaced = await request(app).patch(`/api/transactions/${id}/image`).set('Cookie', cookie)
      .attach('image', photo, { filename: 'receipt.jpg', contentType: 'image/jpeg' });
    expect(replaced.status).toBe(200);
    const after = await request(app).get(`/api/transactions/${id}`).set('Cookie', cookie);
    expect(after.body.transaction.imageOrigin).toBeUndefined();
    expect((await request(app).delete(`/api/transactions/${id}`).set('Cookie', cookie)).status).toBe(204);
  });

  it('transfers funds atomically and prevents concurrent transfers from overspending', async () => {
    const owner = (await WalletModel.findById(walletId).lean())!.userId;
    const [source, destination] = await WalletModel.create([
      { userId: owner, name: 'Transfer source', type: 'cash', balanceMinor: 1000000 },
      { userId: owner, name: 'Transfer destination', type: 'bank', balanceMinor: 0 },
    ]);
    const transfer = () => request(app).post('/api/transactions').set('Cookie', cookie)
      .field('type', 'transfer').field('amount', '7000').field('note', 'Internal transfer')
      .field('walletId', String(source._id)).field('toWalletId', String(destination._id))
      .field('transactionDate', '2026-11-13').field('idempotencyKey', randomUUID());
    const results = await Promise.all([transfer(), transfer()]);
    expect(results.map(result => result.status).sort()).toEqual([201, 400]);
    expect((await WalletModel.findById(source._id).lean())!.balanceMinor).toBe(300000);
    expect((await WalletModel.findById(destination._id).lean())!.balanceMinor).toBe(700000);
    expect(await TransactionModel.countDocuments({ walletId: source._id })).toBe(1);
    const created = results.find(result => result.status === 201)!;
    expect((await request(app).delete(`/api/transactions/${created.body.transaction.id}`).set('Cookie', cookie)).status).toBe(204);
    expect((await WalletModel.findById(source._id).lean())!.balanceMinor).toBe(1000000);
    expect((await WalletModel.findById(destination._id).lean())!.balanceMinor).toBe(0);
  });

  it('rejects an overdraft and concurrent edits based on the same transfer revision', async () => {
    const owner = (await WalletModel.findById(walletId).lean())!.userId;
    const [source, destination] = await WalletModel.create([
      { userId: owner, name: 'Edit source', type: 'cash', balanceMinor: 1000000 },
      { userId: owner, name: 'Edit destination', type: 'cash', balanceMinor: 0 },
    ]);
    const fields = {
      type: 'transfer', walletId: String(source._id), toWalletId: String(destination._id), transactionDate: '2026-11-13',
    };
    const created = await request(app).post('/api/transactions').set('Cookie', cookie).send({ ...fields, amount: 7000 });
    expect(created.status).toBe(201);
    const path = '/api/transactions/' + created.body.transaction.id;
    const edit = (amount: number, expectedRevision = 0) => request(app).put(path).set('Cookie', cookie).send({ ...fields, amount, expectedRevision });
    const overdraft = await edit(11000);
    expect(overdraft.body.error.code).toBe('INSUFFICIENT_BALANCE');
    expect((await WalletModel.findById(source._id).lean())!.balanceMinor).toBe(300000);
    expect((await WalletModel.findById(destination._id).lean())!.balanceMinor).toBe(700000);
    const competing = await Promise.all([edit(8000), edit(8500)]);
    expect(competing.map(result => result.status).sort()).toEqual([200, 409]);
    expect(competing.find(result => result.status === 409)?.body.error.code).toBe('TRANSACTION_CONFLICT');
    const saved = competing.find(result => result.status === 200)!.body.transaction;
    expect(saved.revision).toBe(1);
    expect((await WalletModel.findById(source._id).lean())!.balanceMinor).toBe(1000000 - saved.amountMinor);
    expect((await WalletModel.findById(destination._id).lean())!.balanceMinor).toBe(saved.amountMinor);
    expect((await edit(7500)).status).toBe(409);
    expect((await request(app).delete(path).set('Cookie', cookie).query({ expectedRevision: 0 })).status).toBe(409);
    expect((await request(app).delete(path).set('Cookie', cookie).query({ expectedRevision: 1 })).status).toBe(204);
  });
});

for (const layout of ['', 'frontend/']) {
  it(`routes nested receipt and delete requests through the ${layout || 'root/'} Vercel configuration`, async () => {
    const config = JSON.parse(await fs.readFile(new URL(`../../../${layout}vercel.json`, import.meta.url), 'utf8'));
    const matchingRewrite = (path: string) => config.rewrites.find((rule: { source: string }) => new RegExp(`^${rule.source}$`).test(path));
    expect(matchingRewrite('/app/settings')?.destination).toBe('/index.html');
    expect(matchingRewrite('/_vercel/insights/script.js')).toBeUndefined();
    const before = (await WalletModel.findById(walletId).lean())!.balanceMinor;
    const created = await postReceipt();
    expect(created.status).toBe(201);
    const id = created.body.transaction.id;
    const routed = async (path: string) => {
      const rewrite = matchingRewrite(path);
      const destination = path.replace(new RegExp(`^${rewrite.source}$`), rewrite.destination);
      // Import the function selected by the deployment config, preserving the public URL.
      const entry = `../../../${layout}${destination.slice(1)}.js`;
      const { default: handler } = await import(entry);
      return request((req: IncomingMessage, res: ServerResponse) => { void handler(req, res); });
    };
    const imagePath = `/api/transactions/${id}/image`;
    const image = await (await routed(imagePath)).get(imagePath).set('Cookie', cookie);
    expect(image.status).toBe(200);
    expect(image.body).toEqual(photo);
    const deletePath = `/api/transactions/${id}`;
    expect((await (await routed(deletePath)).delete(deletePath).set('Cookie', cookie)).status).toBe(204);
    expect(await TransactionModel.exists({ _id: id })).toBeNull();
    expect((await WalletModel.findById(walletId).lean())!.balanceMinor).toBe(before);
  });
}
