import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { existsSync } from 'node:fs';
import request from 'supertest';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { logger } from '../middleware/error.js';
import { ProfileModel } from '../models/Profile.js';
import { SessionModel } from '../models/Session.js';
import { TransactionModel } from '../models/Transaction.js';
import { UserModel } from '../models/User.js';
import * as mailService from '../services/mailService.js';
import { saveBufferImage } from '../services/storageService.js';
import { signAccessToken } from '../utils/jwt.js';
import { hashPassword } from '../utils/password.js';

const app = createApp();
let database: MongoMemoryReplSet;
let ownerCookie: string;
let otherCookie: string;
let ownerId: string;
let otherId: string;

beforeAll(async () => {
  logger.level = 'silent';
  const systemBinary = [process.env.MONGOMS_SYSTEM_BINARY, 'C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe', 'C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe'].find(candidate => candidate && existsSync(candidate));
  database = await MongoMemoryReplSet.create({ binary: { ...(systemBinary ? { systemBinary } : {}), checkMD5: false }, replSet: { count: 1 } });
  await mongoose.connect(database.getUri('auth_tests'));
  await Promise.all([UserModel.init(), ProfileModel.init()]);
  const [owner, other] = await UserModel.create([
    { email: 'owner@example.test', name: 'Owner', passwordHash: 'test-only' },
    { email: 'other@example.test', name: 'Other', passwordHash: 'test-only' },
  ]);
  ownerId = String(owner._id);
  otherId = String(other._id);
  ownerCookie = `capmoney_access=${signAccessToken({ sub: ownerId, role: 'user' })}`;
  otherCookie = `capmoney_access=${signAccessToken({ sub: otherId, role: 'user' })}`;
}, 60000);

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await mongoose.disconnect();
  await database?.stop();
}, 30000);

describe('registration', () => {
  it('creates the account and signs in even when the verification email cannot be sent', async () => {
    const sendMail = vi.spyOn(mailService, 'sendMail').mockRejectedValueOnce(new Error('read-only file system'));
    const client = request.agent(app);
    const input = { name: 'New account', email: 'registration@example.test', password: 'test-password', role: 'admin' };
    const result = await client.post('/api/auth/register').send(input);

    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: input.email }));
    expect(result.status).toBe(201);
    expect(result.body.message).toBe('Tạo tài khoản thành công.');
    expect(result.body.user).toMatchObject({ email: input.email, emailVerified: false, role: 'user' });
    const account = await client.get('/api/auth/me');
    expect(account.status).toBe(200);
    expect(account.body.user.id).toBe(result.body.user.id);
    const duplicate = await client.post('/api/auth/register').send(input);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('EMAIL_EXISTS');
  });

  it('creates one account when the same email is registered concurrently', async () => {
    vi.spyOn(mailService, 'sendMail').mockResolvedValue({ mode: 'smtp' });
    const input = { name: 'Concurrent registration', email: 'concurrent@example.test', password: 'test-password' };
    const register = () => request(app).post('/api/auth/register').send(input);
    const results = await Promise.all([register(), register()]);

    expect(results.map(result => result.status).sort()).toEqual([201, 409]);
    expect(results.find(result => result.status === 409)?.body.error.code).toBe('EMAIL_EXISTS');
    expect(await UserModel.countDocuments({ email: input.email })).toBe(1);
  });
});

describe('admin expense access', () => {
  it('requires the current database role and returns paged expenses for the selected user only', async () => {
    const expensePath = `/api/admin/users/${ownerId}/expenses`;
    const staleAdminCookie = `capmoney_access=${signAccessToken({ sub: ownerId, role: 'admin' })}`;
    expect((await request(app).get('/api/admin/users')).status).toBe(401);
    expect((await request(app).get('/api/admin/users').set('Cookie', staleAdminCookie)).status).toBe(403);
    expect((await request(app).get(expensePath).set('Cookie', otherCookie)).status).toBe(403);

    const adminEmail = 'admin@example.test';
    const adminPassword = 'test-admin-password';
    const admin = await UserModel.create({ email: adminEmail, name: 'Admin', role: 'admin', passwordHash: await hashPassword(adminPassword) });
    const client = request.agent(app);
    const login = await client.post('/api/auth/login').send({ email: adminEmail, password: adminPassword });
    expect(login.body.user).toMatchObject({ role: 'admin' });

    const directory = await client.get('/api/admin/users').query({ q: 'owner@example.test' });
    expect(directory.status).toBe(200);
    expect(directory.headers['cache-control']).toBe('no-store');
    expect(directory.body.users).toEqual([{ id: ownerId, name: 'Owner', email: 'owner@example.test' }]);
    expect((await client.get('/api/admin/users').query({ q: '.*' })).body.total).toBe(0);

    const transaction = (userId: string, dateKey: string, key: string, extra = {}) => ({
      userId, dateKey, transactionDate: new Date(dateKey), idempotencyKey: `admin-test-${key}`, type: 'expense', amountMinor: 10_000,
      ...extra,
    });
    const bill = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGkQAAAAASUVORK5CYII=', 'base64');
    const { key: imageKey, mimetype: imageMimeType } = await saveBufferImage(bill, 'image/png', '.png');
    const externalImageUrl = 'https://example.test/receipt.png';
    const transactions = await TransactionModel.insertMany([
      ...Array.from({ length: 30 }, (_, index) => transaction(ownerId, '2026-08-30', String(index))),
      transaction(ownerId, '2026-08-31', 'first', { note: 'Đầu kỳ', imageKey, imageMimeType, transactionTime: '18:00:00', source: 'webhook_mbbank' }),
      transaction(ownerId, '2026-09-01', 'second', { amountMinor: 1250, currency: 'USD', externalImageUrl }),
      transaction(ownerId, '2026-09-01', 'planned', { amountMinor: 99_000, status: 'planned' }),
      transaction(ownerId, '2026-09-01', 'income', { type: 'income', imageKey, imageMimeType }),
      transaction(otherId, '2026-09-01', 'other-user'),
    ]);

    const first = await client.get(expensePath);
    expect(first.status).toBe(200);
    expect(first.body.expenses).toHaveLength(30);
    expect(first.body.total).toBe(33);
    const second = await client.get(expensePath).query({ page: 2 });
    expect(second.body.expenses).toHaveLength(3);
    expect(second.body.total).toBe(33);

    const range = await client.get(expensePath).query({ from: '2026-08-31', to: '2026-09-01' });
    expect(range.body.total).toBe(3);
    const emptyRange = await client.get(expensePath).query({ from: '2026-10-01' });
    expect(emptyRange.body).toMatchObject({ total: 0, canDelete: false });
    expect(range.body.expenses.map((row: { dateKey: string }) => row.dateKey)).toEqual(['2026-09-01', '2026-09-01', '2026-08-31']);
    const expenseWithBill = range.body.expenses.find((row: { note: string }) => row.note === 'Đầu kỳ');
    expect(expenseWithBill).toMatchObject({ transactionTime: '18:00:00', source: 'webhook_mbbank' });
    const imagePath = `${expensePath}/${expenseWithBill.id}/image`;
    expect(expenseWithBill.receipt).toEqual({ path: imagePath.slice('/api'.length) });
    expect(expenseWithBill).not.toHaveProperty('imageKey');
    expect(range.body.expenses.map((row: { receipt: unknown }) => row.receipt)).toContainEqual({ url: externalImageUrl });
    expect(range.body.expenses.map((row: { receipt: unknown }) => row.receipt)).toContain(null);

    const image = await client.get(imagePath);
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.headers['cache-control']).toBe('no-store');
    expect(image.body).toEqual(bill);
    expect((await request(app).get(imagePath)).status).toBe(401);
    expect((await request(app).get(imagePath).set('Cookie', staleAdminCookie)).status).toBe(403);
    expect((await client.get(imagePath.replace(ownerId, otherId))).status).toBe(404);
    const income = transactions.find(row => row.type === 'income')!;
    expect((await client.get(`${expensePath}/${income._id}/image`)).status).toBe(404);
    expect(range.body.summary).toEqual([
      { currency: 'USD', count: 1, spentMinor: 1250 },
      { currency: 'VND', count: 2, spentMinor: 10_000 },
    ]);
    expect((await client.get(expensePath).query({ from: '2026-09-02', to: '2026-09-01' })).status).toBe(400);

    await UserModel.updateOne({ _id: admin._id }, { $set: { role: 'user' } });
    expect((await client.get(expensePath)).status).toBe(403);
    expect((await client.get(imagePath)).status).toBe(403);
  });

  it('deletes only regular accounts without receipts and revokes their sessions', async () => {
    const password = 'test-delete-password';
    const passwordHash = await hashPassword(password);
    const [admin, target, attached] = await UserModel.create([
      { email: 'delete-admin@example.test', name: 'Admin', role: 'admin', passwordHash },
      { email: 'delete-target@example.test', name: 'Target', passwordHash },
      { email: 'delete-attached@example.test', name: 'Attached', passwordHash },
    ]);
    const adminCookie = `capmoney_access=${signAccessToken({ sub: String(admin._id), role: 'admin' })}`;
    const client = request(app);
    const accountPath = (userId: unknown) => `/api/admin/users/${userId}`;
    const adminGet = (path: string) => client.get(path).set('Cookie', adminCookie);
    const adminDelete = (userId: unknown) => client.delete(accountPath(userId)).set('Cookie', adminCookie);
    const userClient = request.agent(app);
    const userCredentials = { email: target.email, password };
    expect((await userClient.post('/api/auth/login').send(userCredentials)).status).toBe(200);
    expect((await userClient.delete(accountPath(target._id))).status).toBe(403);
    expect((await client.delete(accountPath(target._id))).status).toBe(401);
    expect((await adminDelete(admin._id)).body.error.code).toBe('ADMIN_ACCOUNT');

    const transaction = { amountMinor: 5000, dateKey: '2026-08-31', transactionDate: new Date('2026-08-31') };
    await TransactionModel.create({ ...transaction, userId: target._id, type: 'expense' });
    expect((await adminGet(`${accountPath(target._id)}/expenses`)).body).toMatchObject({ total: 1, canDelete: true });
    expect((await adminGet(`${accountPath(attached._id)}/expenses`)).body.canDelete).toBe(true);
    await TransactionModel.create({ ...transaction, userId: attached._id, type: 'income', externalImageUrl: 'https://example.test/receipt.jpg' });
    expect((await adminDelete(attached._id)).body.error.code).toBe('ACCOUNT_HAS_RECEIPTS');
    expect((await adminGet(`${accountPath(attached._id)}/expenses`)).body.canDelete).toBe(false);

    expect((await adminDelete(target._id)).status).toBe(204);
    expect((await adminDelete(target._id)).status).toBe(204);
    expect((await adminGet(`${accountPath(target._id)}/expenses`)).status).toBe(404);
    expect((await adminGet('/api/admin/users').query({ q: target.email })).body.total).toBe(0);
    expect((await userClient.get('/api/auth/me')).status).toBe(401);
    expect((await userClient.post('/api/auth/refresh')).status).toBe(401);
    expect((await userClient.post('/api/auth/login').send(userCredentials)).body.error.code).toBe('ACCOUNT_DELETED');
    expect(await SessionModel.countDocuments({ userId: target._id })).toBe(0);
    expect(await TransactionModel.countDocuments({ userId: target._id })).toBe(1);
  });
});

describe('account avatar and Pro', () => {
  it('updates, preserves and removes the current account avatar', async () => {
    const avatarUrl = 'data:image/jpeg;base64,/9j/2Q==';
    const profile = { name: 'Owner', phone: '', locale: 'vi-VN', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' };
    const patch = (input: object) => request(app).patch('/api/auth/me').set('Cookie', ownerCookie).send({ ...profile, ...input });
    expect((await patch({ avatarUrl: 'https://example.test/avatar.png' })).status).toBe(400);
    const saved = await patch({ avatarUrl, proEnabled: true });
    expect(saved.status).toBe(200);
    expect(saved.body.profile.avatarUrl).toBe(avatarUrl);
    expect(saved.body.user.proEnabled).toBe(false);
    expect((await patch({ currency: 'USD' })).body.profile.avatarUrl).toBe(avatarUrl);
    expect((await request(app).get('/api/auth/me').set('Cookie', otherCookie)).body.profile).toBeNull();
    expect((await patch({ avatarUrl: null })).body.profile.avatarUrl).toBeUndefined();
  });

  it('requires one matching incoming transfer before granting Pro and rejects replay across orders', async () => {
    const config = {
      PRO_PAYMENT_USE_MBBANK_SYNC: 'false',
      PRO_PRICE_VND: undefined,
      PRO_PAYMENT_BANK_NAME: 'MB Bank',
      PRO_PAYMENT_ACCOUNT_NUMBER: '00424242',
      PRO_PAYMENT_ACCOUNT_NAME: 'CAPMONEY TEST',
      PRO_SEPAY_WEBHOOK_SECRET: 'pro-test-webhook-secret',
    };
    const original = Object.fromEntries(Object.keys(config).map(key => [key, env[key as keyof typeof config]]));
    const checkout = (cookie: string) => request(app).get('/api/auth/pro').set('Cookie', cookie);
    const me = (cookie: string) => request(app).get('/api/auth/me').set('Cookie', cookie);
    const order = (cookie: string) => request(app).post('/api/auth/pro').set('Cookie', cookie).send({ userId: otherId, price: 1, proEnabled: true });
    const notify = (payload: object, secret = config.PRO_SEPAY_WEBHOOK_SECRET) => request(app).post('/api/webhooks/pro').set('Authorization', `Apikey ${secret}`).send(payload);

    try {
      Object.assign(env, config, { PRO_SEPAY_WEBHOOK_SECRET: undefined });
      expect((await order(ownerCookie)).body).toEqual({ status: 'unavailable', price: 5000 });
      Object.assign(env, config);
      expect((await request(app).post('/api/auth/pro')).status).toBe(401);
      expect((await checkout(ownerCookie)).body).toEqual({ status: 'available', price: 5000 });
      await UserModel.collection.updateOne({ _id: new mongoose.Types.ObjectId(ownerId) }, { $set: { proEnabled: true } });
      expect((await me(ownerCookie)).body.user.proEnabled).toBe(false);

      const [first, retry, second] = await Promise.all([order(ownerCookie), order(ownerCookie), order(otherCookie)]);
      expect(first.status).toBe(200);
      expect(first.body.status).toBe('pending');
      expect(first.body.order.amount).toBe(5000);
      expect(retry.body).toEqual(first.body);
      expect(second.body.order.code).not.toBe(first.body.order.code);
      expect((await me(ownerCookie)).body.user.proEnabled).toBe(false);

      const payment = { id: 9135, gateway: 'MBBank', accountNumber: config.PRO_PAYMENT_ACCOUNT_NUMBER, transferType: 'in', transferAmount: 5000, content: first.body.order.code };
      expect((await notify(payment, 'incorrect-secret')).status).toBe(401);
      for (const mismatch of [
        { transferAmount: 4999 },
        { accountNumber: '01500009' },
        { gateway: 'Vietcombank' },
        { transferType: 'out' },
        { content: `X${payment.content}` },
        { content: `${payment.content} ${second.body.order.code}` },
      ]) {
        expect((await notify({ ...payment, ...mismatch })).body).toEqual({ success: true });
      }
      expect((await checkout(ownerCookie)).body.status).toBe('pending');
      expect((await notify(payment)).body).toEqual({ success: true });
      expect((await notify(payment)).body).toEqual({ success: true });
      expect((await notify({ ...payment, content: second.body.order.code })).body).toEqual({ success: true });
      expect((await checkout(ownerCookie)).body).toEqual({ status: 'paid' });
      expect((await me(ownerCookie)).body.user.proEnabled).toBe(true);
      expect((await me(otherCookie)).body.user.proEnabled).toBe(false);
      expect((await checkout(otherCookie)).body.status).toBe('pending');
    } finally {
      Object.assign(env, original);
    }
  });
});

describe('administrator password reset', () => {
  it('issues a temporary password only for active user accounts and requires a private password before login', async () => {
    const previousPassword = 'previous-test-password';
    const passwordHash = await hashPassword(previousPassword);
    const [admin, target, locked] = await UserModel.create([
      { email: 'reset-admin@example.test', name: 'Admin', role: 'admin', passwordHash },
      { email: 'reset-target@example.test', name: 'Target', passwordHash },
      { email: 'reset-locked@example.test', name: 'Locked', passwordHash, status: 'locked' },
    ]);
    const adminCookie = `capmoney_access=${signAccessToken({ sub: String(admin._id), role: 'admin' })}`;
    const path = (id: unknown) => `/api/admin/users/${id}/password-reset`;
    const client = request.agent(app);
    const login = (password: string) => client.post('/api/auth/login').send({ email: target.email, password });
    const reset = (payload: object = { confirm: true }) => request(app).post(path(target._id)).set('Cookie', adminCookie).send(payload);
    expect((await login(previousPassword)).status).toBe(200);
    expect((await request(app).post(path(target._id)).send({ confirm: true })).status).toBe(401);
    expect((await request(app).post(path(target._id)).set('Cookie', ownerCookie).send({ confirm: true })).status).toBe(403);
    expect((await request(app).post(path(admin._id)).set('Cookie', adminCookie).send({ confirm: true })).status).toBe(403);
    expect((await request(app).post(path(locked._id)).set('Cookie', adminCookie).send({ confirm: true })).status).toBe(409);
    expect((await reset({})).status).toBe(400);

    const result = await reset();
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    const { temporaryPassword, expiresAt } = result.body;
    expect(temporaryPassword).toMatch(/^[a-f0-9]{32}$/);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    const account = await UserModel.findById(target._id).select('+passwordHash').lean();
    expect(account?.passwordHash).toMatch(/^scrypt\$/);
    expect(account?.passwordHash).not.toContain(temporaryPassword);
    expect((await client.get('/api/auth/me')).status).toBe(401);
    expect((await client.post('/api/auth/refresh')).status).toBe(401);
    expect((await login(previousPassword)).status).toBe(401);
    const temporaryLogin = await login(temporaryPassword);
    expect(temporaryLogin.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(temporaryLogin.headers['set-cookie']).toBeUndefined();

    const setPassword = (newPassword: string) => request(app).post('/api/auth/password/temporary')
      .send({ email: target.email, temporaryPassword, newPassword });
    expect((await setPassword(temporaryPassword)).body.error.code).toBe('PASSWORD_UNCHANGED');
    const newPassword = 'private-test-password';
    const changes = await Promise.all([setPassword(newPassword), setPassword(newPassword)]);
    expect(changes.map(response => response.status).sort()).toEqual([204, 400]);
    expect((await login(temporaryPassword)).status).toBe(401);
    expect((await login(newPassword)).status).toBe(200);
    expect((await client.get('/api/auth/me')).status).toBe(200);

    const renewed = await reset();
    expect(renewed.body.temporaryPassword).not.toBe(temporaryPassword);
    await UserModel.updateOne({ _id: target._id }, { $set: { temporaryPasswordExpiresAt: new Date(0) } });
    expect((await login(renewed.body.temporaryPassword)).body.error.code).toBe('TEMPORARY_PASSWORD_EXPIRED');
    expect((await request(app).post('/api/auth/password/temporary').send({
      email: target.email, temporaryPassword: renewed.body.temporaryPassword, newPassword,
    })).body.error.code).toBe('TEMPORARY_PASSWORD_INVALID');
  });
});

describe('password recovery', () => {
  it('verifies ownership by email, consumes the link once, and revokes old sessions', async () => {
    const sendMail = vi.spyOn(mailService, 'sendMail').mockResolvedValue({ mode: 'smtp' });
    const email = 'recovery@example.test';
    const previousPassword = 'old-test-password';
    const newPassword = 'new-test-password';
    const user = await UserModel.create({ email, name: 'Recovery', passwordHash: await hashPassword(previousPassword) });
    const client = request.agent(app);
    expect((await client.post('/api/auth/login').send({ email, password: previousPassword })).status).toBe(200);

    const forgot = (email: string) => request(app).post('/api/auth/forgot-password').send({ email });
    const [known, duplicate, unknown] = await Promise.all([forgot(email.toUpperCase()), forgot(email), forgot('unknown@example.test')]);
    for (const result of [known, duplicate, unknown]) {
      expect(result.status).toBe(204);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.text).toBe('');
    }
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
    expect(sendMail.mock.calls[0][0].to).toBe(email);
    const link = new URL(sendMail.mock.calls[0][0].text.match(/https?:\/\/\S+/)![0]);
    expect(link.origin).toBe(new URL(env.CLIENT_URL).origin);
    expect(link.pathname).toBe('/reset-password');
    const token = new URLSearchParams(link.hash.slice(1)).get('token');
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    const saved = await UserModel.findById(user._id).select('+passwordResetTokenHash +passwordResetExpiresAt').lean();
    expect(saved?.passwordResetTokenHash).not.toBe(token);
    expect(saved?.passwordResetExpiresAt?.getTime()).toBeGreaterThan(Date.now());

    const reset = (payload: object) => request(app).post('/api/auth/reset-password').send(payload);
    expect((await reset({ email, newPassword })).status).toBe(400);
    expect((await client.get('/api/auth/me')).status).toBe(200);
    const results = await Promise.all([reset({ token, newPassword }), reset({ token, newPassword })]);
    expect(results.map(result => result.status).sort()).toEqual([204, 400]);
    expect((await reset({ token, newPassword })).body.error.code).toBe('PASSWORD_RESET_INVALID');
    expect((await client.get('/api/auth/me')).status).toBe(401);
    expect((await client.post('/api/auth/refresh')).status).toBe(401);
    expect((await client.post('/api/auth/login').send({ email, password: previousPassword })).status).toBe(401);
    expect((await client.post('/api/auth/login').send({ email, password: newPassword })).status).toBe(200);
    expect((await client.post('/api/auth/refresh')).status).toBe(200);
    expect((await client.get('/api/auth/me')).status).toBe(200);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(2));
    expect(sendMail.mock.calls[1][0].text).not.toContain(newPassword);
  });

  it('rejects expired reset links and clears outstanding links when the password is changed', async () => {
    const sendMail = vi.spyOn(mailService, 'sendMail').mockResolvedValue({ mode: 'smtp' });
    const email = 'expiry@example.test';
    const password = 'old-test-password';
    const user = await UserModel.create({ email, name: 'Expiry', passwordHash: await hashPassword(password) });
    const tokenFromMail = async (index: number) => {
      expect((await request(app).post('/api/auth/forgot-password').send({ email })).status).toBe(204);
      await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(index + 1));
      return sendMail.mock.calls[index][0].text.match(/#token=([a-f0-9]{64})/)![1];
    };
    const reset = (token: string) => request(app).post('/api/auth/reset-password').send({ token, newPassword: 'reset-test-password' });

    const expiredToken = await tokenFromMail(0);
    await UserModel.updateOne({ _id: user._id }, { $set: { passwordResetExpiresAt: new Date(0), passwordResetRequestedAt: new Date(0) } });
    expect((await reset(expiredToken)).body.error.code).toBe('PASSWORD_RESET_INVALID');
    const token = await tokenFromMail(1);
    const client = request.agent(app);
    expect((await client.post('/api/auth/login').send({ email, password })).status).toBe(200);
    expect((await client.post('/api/auth/password').send({ currentPassword: password, newPassword: 'changed-test-password' })).status).toBe(204);
    expect((await reset(token)).body.error.code).toBe('PASSWORD_RESET_INVALID');
  });
});
