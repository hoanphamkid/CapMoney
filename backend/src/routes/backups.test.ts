import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createApp } from '../app.js';
import { signAccessToken } from '../utils/jwt.js';
import { UserModel } from '../models/User.js';
import { WalletModel } from '../models/Wallet.js';
import { TransactionModel } from '../models/Transaction.js';
import { CalendarReminderModel } from '../models/CalendarReminder.js';
import { ProfileModel } from '../models/Profile.js';
import { LoanModel } from '../models/Loan.js';
import { AccountBackupModel, BackupDeviceModel, BackupActivityModel } from '../models/AccountBackup.js';
import { deletePrivateImage, savePrivateImage } from '../services/storageService.js';
import { logger } from '../middleware/error.js';

const app = createApp();
const mobile = { deviceId: randomUUID(), deviceName: 'Điện thoại' };
const laptop = { deviceId: randomUUID(), deviceName: 'Laptop' };
const photo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>');
const preferences = { capmoney_budget_v1: '{"monthlyLimit":900000}', capmoney_savings_jar_v1: '{"savedAmount":123456}', capmoney_work_pay_v1: '{"selectedShift":"day-long","paymentCycle":"weekly"}', 'capmoney-theme': 'light' };
let database: MongoMemoryReplSet;
let owner: string;
let other: string;
let cookie: string;
let otherCookie: string;
let originalWallet: string;
let originalImage: string;
let backupId: string;
const asOwner = (call: request.Test) => call.set('Cookie', cookie);
const history = () => asOwner(request(app).get(`/api/backups?deviceId=${laptop.deviceId}`));

beforeAll(async () => {
  logger.level = 'silent';
  const systemBinary = [process.env.MONGOMS_SYSTEM_BINARY, 'C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe', 'C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe'].find(candidate => candidate && existsSync(candidate));
  database = await MongoMemoryReplSet.create({ binary: { ...(systemBinary ? { systemBinary } : {}), checkMD5: false }, replSet: { count: 1 } });
  await mongoose.connect(database.getUri('backup_tests'));
  for (const model of [UserModel, WalletModel, TransactionModel, CalendarReminderModel, ProfileModel, LoanModel, AccountBackupModel, BackupDeviceModel, BackupActivityModel]) await model.init();
  const user = await UserModel.create({ email: 'backup-owner@example.test', name: 'Mobile Owner', passwordHash: 'untouched-password-hash' });
  const stranger = await UserModel.create({ email: 'stranger@example.test', name: 'Other User', passwordHash: 'other-hash' });
  owner = String(user._id); other = String(stranger._id);
  cookie = `capmoney_access=${signAccessToken({ sub: owner, role: 'user' })}`;
  otherCookie = `capmoney_access=${signAccessToken({ sub: other, role: 'user' })}`;
  await ProfileModel.create({ userId: owner, locale: 'vi-VN', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' });
  const wallet = await WalletModel.create({ userId: owner, name: 'Mobile Wallet', type: 'cash', balanceMinor: 9100000 });
  originalWallet = String(wallet._id);
  originalImage = await savePrivateImage({ buffer: photo, mimetype: 'image/svg+xml', originalname: 'test.svg' });
  await TransactionModel.create({ userId: owner, walletId: wallet._id, type: 'expense', amountMinor: 900000, categoryId: 'food', note: 'Mobile lunch', dateKey: '2026-11-12', transactionDate: new Date('2026-11-12T12:30:00Z'), transactionTime: '12:30:00', imageKey: originalImage, imageMimeType: 'image/svg+xml', imageSize: photo.length });
  await CalendarReminderModel.create({ userId: owner, title: 'Pay rent', dateKey: '2026-11-15', time: '08:00' });
  await WalletModel.create({ userId: other, name: 'Other wallet', type: 'cash', balanceMinor: 777 });
}, 60000);

afterAll(async () => {
  if (mongoose.connection.readyState) {
    const transactions = await TransactionModel.find().lean();
    await Promise.all([originalImage, ...transactions.map(t => t.imageKey)].filter(Boolean).map(key => deletePrivateImage(key)));
    await mongoose.disconnect();
  }
  await database?.stop();
}, 30000);

describe('account backup history and restore', () => {
  it('requires a real authenticated account and isolates histories', async () => {
    expect((await request(app).get(`/api/backups?deviceId=${mobile.deviceId}`)).status).toBe(401);
    expect((await request(app).get(`/api/backups?deviceId=${mobile.deviceId}`).set('Cookie', otherCookie)).body.backups).toEqual([]);
  });

  it('captures all data and images without credentials; laptop sees the same version', async () => {
    const result = await asOwner(request(app).post('/api/backups')).send({ ...mobile, label: 'Mobile complete', preferences });
    expect(result.status).toBe(201);
    backupId = result.body.backup.id;
    expect(result.body.backup).toMatchObject({ deviceName: 'Điện thoại', walletCount: 1, transactionCount: 1, reminderCount: 1 });
    expect(result.body.backup.payload).toBeUndefined();
    const snapshot = await AccountBackupModel.findById(backupId).select('+payload').lean();
    expect(snapshot!.payload.transactions[0].image).toBe(`data:image/svg+xml;base64,${photo.toString('base64')}`);
    expect(JSON.stringify(snapshot!.payload)).not.toMatch(/password|token|@example/);
    const list = await history();
    expect(list.body.backups[0].id).toBe(backupId);
    expect(list.body.lastApplied).toBeNull();
  });

  it('rejects another account, malformed links and invalid dates without changing live data', async () => {
    expect((await request(app).post(`/api/backups/${backupId}/restore`).set('Cookie', otherCookie).send({ ...laptop, preferences: {} })).status).toBe(404);
    const snapshot = (await AccountBackupModel.findById(backupId).select('+payload').lean())!.payload;
    for (const payload of [
      { ...snapshot, transactions: [{ ...snapshot.transactions[0], walletId: 'not-a-wallet' }] },
      { ...snapshot, transactions: [{ ...snapshot.transactions[0], dateKey: '2026-02-30' }] },
      { ...snapshot, wallets: [...snapshot.wallets, snapshot.wallets[0]] },
    ]) {
      expect((await asOwner(request(app).post('/api/backups')).send({ ...mobile, preferences, localData: payload })).status).toBe(400);
    }
    expect(await WalletModel.countDocuments({ userId: owner })).toBe(1);
  });

  it('restores the chosen version, preserves exact balances/images, and creates a reversible safety version', async () => {
    await WalletModel.updateOne({ _id: originalWallet }, { $set: { name: 'Changed on laptop', balanceMinor: 123 } });
    await TransactionModel.deleteMany({ userId: owner });
    await CalendarReminderModel.deleteMany({ userId: owner });
    await UserModel.updateOne({ _id: owner }, { $set: { name: 'Laptop Owner' } });
    // A backup is self-contained even after its original image has been removed.
    await deletePrivateImage(originalImage);
    const result = await asOwner(request(app).post(`/api/backups/${backupId}/restore`)).send({ ...laptop, preferences: { 'capmoney-theme': 'dark' } });
    expect(result.status).toBe(200);
    expect(result.body.preferences).toMatchObject(preferences);
    const wallet = await WalletModel.findOne({ userId: owner }).lean();
    expect(wallet).toMatchObject({ name: 'Mobile Wallet', balanceMinor: 9100000 });
    const tx = await TransactionModel.findOne({ userId: owner }).lean();
    expect(String(tx!.walletId)).toBe(String(wallet!._id));
    expect(tx!.transactionTime).toBe('12:30:00');
    const imageResponse = await asOwner(request(app).get(`/api/transactions/${tx!._id}/image`));
    expect(imageResponse.status).toBe(200);
    expect(imageResponse.headers['content-type']).toMatch(/image\/svg\+xml/);
    expect(imageResponse.body).toEqual(photo);
    expect(await CalendarReminderModel.countDocuments({ userId: owner })).toBe(1);
    const user = await UserModel.findById(owner).select('+passwordHash').lean();
    expect(user!.name).toBe('Mobile Owner');
    expect(user!.passwordHash).toBe('untouched-password-hash');
    expect((await WalletModel.findOne({ userId: other }).lean())!.balanceMinor).toBe(777);
    const list = await history();
    expect(list.body.backups).toHaveLength(2);
    expect(list.body.lastApplied.backupId).toBe(backupId);
    expect(list.body.activities[0].deviceName).toBe('Laptop');
    const safetyId = result.body.safetyBackupId;
    const undo = await asOwner(request(app).post(`/api/backups/${safetyId}/restore`)).send({ ...mobile, preferences });
    expect(undo.status).toBe(200);
    expect((await WalletModel.findOne({ userId: owner }).lean())!.balanceMinor).toBe(123);
    expect(await TransactionModel.countDocuments({ userId: owner })).toBe(0);
    expect((await history()).body.activities).toHaveLength(2);
  });

  it('accepts local UUIDs and large image payloads, paginates immutable versions, and rejects oversized requests', async () => {
    const localWallet = randomUUID();
    const payload = { version: 1, account: { name: 'Imported Mobile', phone: '' }, profile: { locale: 'vi-VN', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' },
      wallets: [{ id: localWallet, name: 'Offline cash', type: 'cash', balanceMinor: 987600, currency: 'VND', color: '#163e36', active: true }],
      transactions: [{ id: randomUUID(), walletId: localWallet, type: 'expense', amountMinor: 100, categoryId: 'food', note: 'Offline tx', dateKey: '2026-11-12', image: `data:image/png;base64,${Buffer.alloc(800000).toString('base64')}` },
        { id: randomUUID(), walletId: localWallet, type: 'income', amountMinor: 200, categoryId: 'salary', note: 'Offline income', dateKey: '2026-11-12' }], reminders: [], preferences };
    const created = await asOwner(request(app).post('/api/backups')).send({ ...mobile, localData: payload, preferences });
    expect(created.status).toBe(201);
    const restored = await asOwner(request(app).post(`/api/backups/${created.body.backup.id}/restore`)).send({ ...laptop, preferences });
    expect(restored.status).toBe(200);
    const wallet = await WalletModel.findOne({ userId: owner }).lean();
    const tx = await TransactionModel.findOne({ userId: owner }).lean();
    expect(wallet!.balanceMinor).toBe(987600);
    expect(String(tx!.walletId)).toBe(String(wallet!._id));
    expect(await TransactionModel.countDocuments({ userId: owner })).toBe(2);
    for (let i = 0; i < 21; i++) await AccountBackupModel.create({ userId: owner, ...mobile, label: `Version ${i}`, walletCount: 0, transactionCount: 0, reminderCount: 0, sizeBytes: 2, payload: {} });
    const first = await history();
    expect(first.body.backups).toHaveLength(20);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await asOwner(request(app).get(`/api/backups?deviceId=${laptop.deviceId}&before=${first.body.nextCursor}`));
    const ids = [...first.body.backups, ...second.body.backups].map(b => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect((await asOwner(request(app).post('/api/backups')).set('Content-Type', 'application/json').send(JSON.stringify({ data: 'x'.repeat(14 * 1024 * 1024) }))).status).toBe(413);
  });

  it('captures more than the regular transaction API limit and rolls back a failed restore', async () => {
    const wallet = await WalletModel.findOne({ userId: owner }).lean();
    await TransactionModel.insertMany(Array.from({ length: 505 }, (_, i) => ({ userId: owner, walletId: wallet!._id, type: 'expense', amountMinor: 100, note: `Older transaction ${i}`, categoryId: 'food', dateKey: '2026-10-10', transactionDate: new Date('2026-10-10T00:00:00Z'), idempotencyKey: `test:${i}` })));
    const created = await asOwner(request(app).post('/api/backups')).send({ ...mobile, preferences });
    expect(created.status).toBe(201);
    expect(created.body.backup.transactionCount).toBe(507);
    const originalCount = await AccountBackupModel.countDocuments({ userId: owner });
    const profileWrite = vi.spyOn(ProfileModel, 'updateOne').mockRejectedValueOnce(new Error('Simulated database write failure'));
    try {
      const failed = await asOwner(request(app).post(`/api/backups/${created.body.backup.id}/restore`)).send({ ...laptop, preferences });
      expect(failed.status).toBe(500);
      expect(await TransactionModel.countDocuments({ userId: owner })).toBe(507);
      expect(await AccountBackupModel.countDocuments({ userId: owner })).toBe(originalCount);
      expect(String((await WalletModel.findOne({ userId: owner }).lean())!._id)).toBe(String(wallet!._id));
    } finally { profileWrite.mockRestore(); }
  });

  it('keeps loan payments private, atomic and recoverable from account backups', async () => {
    const id = randomUUID();
    const loan = { id, kind: 'borrow', person: 'An', amount: 500000, openedOn: '2026-11-10', dueOn: '2026-11-15', note: '' };
    const path = '/api/loans/' + id;
    const payment = { id: randomUUID(), amount: 200000, date: '2026-11-12', note: 'Đợt 1' };
    expect((await request(app).get('/api/loans')).status).toBe(401);
    expect((await asOwner(request(app).post('/api/loans')).send(loan)).status).toBe(201);
    expect((await asOwner(request(app).post('/api/loans')).send(loan)).status).toBe(201);
    expect((await asOwner(request(app).get('/api/loans'))).body.loans).toHaveLength(1);
    expect((await request(app).post(path + '/payments').set('Cookie', otherCookie).send(payment)).status).toBe(404);
    expect((await request(app).get('/api/loans').set('Cookie', otherCookie)).body.loans).toEqual([]);
    expect((await asOwner(request(app).post(path + '/payments')).send(payment)).status).toBe(201);
    expect((await asOwner(request(app).post(path + '/payments')).send(payment)).body.loan.payments).toEqual([payment]);
    expect((await asOwner(request(app).patch(path)).send({ ...loan, amount: 199999 })).status).toBe(409);
    expect((await asOwner(request(app).delete(path))).status).toBe(409);
    const backup = await asOwner(request(app).post('/api/backups')).send({ ...mobile, preferences });
    expect(backup.status).toBe(201);

    const results = await Promise.all(Array.from({ length: 2 }, () =>
      asOwner(request(app).post(path + '/payments')).send({ ...payment, id: randomUUID(), amount: 300000 })));
    expect(results.map(result => result.status).sort()).toEqual([201, 409]);
    const restored = await asOwner(request(app).post('/api/backups/' + backup.body.backup.id + '/restore')).send({ ...laptop, preferences });
    expect(restored.status).toBe(200);
    expect((await asOwner(request(app).get('/api/loans'))).body.loans).toEqual([{ ...loan, payments: [payment] }]);
    expect((await asOwner(request(app).post(path + '/payments')).send({ ...payment, id: randomUUID(), amount: 300000 })).status).toBe(201);
  });

  it('accepts images at loan creation, keeps them private and restores their bytes from a backup', async () => {
    const id = randomUUID();
    const loan = { id, kind: 'lend', person: 'Lan', amount: 200000, openedOn: '2026-11-10', dueOn: null, note: '' };
    const path = `/api/loans/${id}/photos`;
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]).toString('base64');
    const first = { id: randomUUID(), jpeg };
    const second = { id: randomUUID(), jpeg };
    const third = { id: randomUUID(), jpeg };
    const invalid = await asOwner(request(app).post('/api/loans')).send({ ...loan, photos: [first, first] });
    expect(invalid.status).toBe(400);
    expect(await LoanModel.exists({ entryId: id })).toBeNull();
    const input = { ...loan, photos: [first, second] };
    const created = await asOwner(request(app).post('/api/loans')).send(input);
    expect(created.status).toBe(201);
    expect(created.body.loan.photos).toEqual([first, second].map(photo => ({ id: photo.id, url: path + '/' + photo.id })));
    expect((await asOwner(request(app).post('/api/loans')).send(input)).body).toEqual(created.body);
    const added = await asOwner(request(app).post(path)).send(third);
    expect(added.status).toBe(201);
    expect(added.body.loan.photos).toEqual([first, second, third].map(photo => ({ id: photo.id, url: path + '/' + photo.id })));
    expect((await asOwner(request(app).post(path)).send(first)).body.loan.photos).toHaveLength(3);
    expect((await request(app).get(path + '/' + first.id).set('Cookie', otherCookie)).status).toBe(404);
    expect((await request(app).delete(path + '/' + first.id).set('Cookie', otherCookie)).status).toBe(404);
    expect((await request(app).post(path).send({ id: randomUUID(), jpeg }).set('Cookie', otherCookie)).status).toBe(404);
    const original = await asOwner(request(app).get(path + '/' + first.id));
    expect(original.status).toBe(200);
    expect(original.headers['content-type']).toBe('image/jpeg');
    expect(original.headers['cache-control']).toBe('no-store');
    expect(original.body.toString('base64')).toBe(jpeg);

    const backup = await asOwner(request(app).post('/api/backups')).send({ ...mobile, preferences });
    expect(backup.status).toBe(201);
    const removed = await asOwner(request(app).delete(path + '/' + first.id));
    expect(removed.body.loan.photos).toHaveLength(2);
    expect((await asOwner(request(app).get(path + '/' + first.id))).status).toBe(404);
    const restored = await asOwner(request(app).post('/api/backups/' + backup.body.backup.id + '/restore')).send({ ...laptop, preferences });
    expect(restored.status).toBe(200);
    expect((await asOwner(request(app).get(path + '/' + first.id))).body.toString('base64')).toBe(jpeg);
    const rows = (await asOwner(request(app).get('/api/loans'))).body.loans;
    expect(rows.find((row: { id: string }) => row.id === id).photos).toHaveLength(3);
  });

  it('adds principal once and restores edited payment amounts and attachments', async () => {
    const id = randomUUID();
    const path = `/api/loans/${id}`;
    const loan = { id, kind: 'lend', person: 'Dung', amount: 500000, openedOn: '2026-11-10', dueOn: null, note: '' };
    expect((await asOwner(request(app).post('/api/loans')).send(loan)).status).toBe(201);

    const original = { id: randomUUID(), jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]).toString('base64') };
    const payment = { id: randomUUID(), amount: 200000, date: '2026-11-12', note: 'Đợt 1' };
    const first = await asOwner(request(app).post(path + '/payments')).send({ ...payment, addPhotos: [original] });
    expect(first.status).toBe(201);
    expect(first.body.loan.payments[0].photos).toEqual([{ id: original.id, url: path + '/photos/' + original.id }]);
    expect(first.body.loan.photos).toBeUndefined();

    const addition = { id: randomUUID(), amount: 70000 };
    const additions = await Promise.all(Array.from({ length: 2 }, () => asOwner(request(app).post(path + '/additions')).send(addition)));
    expect(additions.map(result => result.status).sort()).toEqual([200, 201]);
    expect(additions.map(result => result.body.loan.amount)).toEqual([570000, 570000]);
    expect((await asOwner(request(app).patch(path)).send({ ...loan, expectedAmount: 500000 })).body.error.code).toBe('LOAN_AMOUNT_CONFLICT');
    expect((await request(app).post(path + '/additions').set('Cookie', otherCookie).send(addition)).status).toBe(404);

    const editPath = path + '/payments/' + payment.id;
    const replacement = { id: randomUUID(), jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xd9]).toString('base64') };
    const details = { amount: 250000, date: '2026-11-14', note: 'Đã sửa', addPhotos: [replacement], removePhotoIds: [original.id] };
    expect((await request(app).patch(editPath).set('Cookie', otherCookie).send(details)).status).toBe(404);
    const edited = await asOwner(request(app).patch(editPath)).send(details);
    expect(edited.status).toBe(200);
    const recordedPayment = {
      id: payment.id, amount: 250000, date: '2026-11-14', note: 'Đã sửa',
      photos: [{ id: replacement.id, url: path + '/photos/' + replacement.id }],
    };
    expect(edited.body.loan.payments).toEqual([recordedPayment]);
    expect((await asOwner(request(app).get(path + '/photos/' + original.id))).status).toBe(404);
    expect((await request(app).get(recordedPayment.photos[0].url).set('Cookie', otherCookie)).status).toBe(404);

    const backup = await asOwner(request(app).post('/api/backups')).send({ ...mobile, preferences });
    expect(backup.status).toBe(201);
    const second = { ...payment, id: randomUUID(), amount: 300000 };
    expect((await asOwner(request(app).post(path + '/payments')).send(second)).status).toBe(201);
    expect((await asOwner(request(app).patch(editPath)).send({ ...details, amount: 300000 })).status).toBe(409);
    expect((await LoanModel.findOne({ userId: owner, entryId: id }).lean())?.paid).toBe(550000);
    expect((await request(app).delete(editPath).set('Cookie', otherCookie)).status).toBe(404);
    const removals = await Promise.all(Array.from({ length: 2 }, () => asOwner(request(app).delete(editPath))));
    for (const removal of removals) {
      expect(removal.status).toBe(200);
      expect(removal.body.loan).toMatchObject({ amount: 570000, payments: [second] });
    }
    expect((await LoanModel.findOne({ userId: owner, entryId: id }).lean())?.paid).toBe(300000);
    expect((await asOwner(request(app).get(recordedPayment.photos[0].url))).status).toBe(404);

    const restored = await asOwner(request(app).post(`/api/backups/${backup.body.backup.id}/restore`)).send({ ...laptop, preferences });
    expect(restored.status).toBe(200);
    const replay = await asOwner(request(app).post(path + '/additions')).send(addition);
    expect(replay.body.loan).toMatchObject({ amount: 570000, payments: [recordedPayment] });
    expect((await asOwner(request(app).get(recordedPayment.photos[0].url))).body.toString('base64')).toBe(replacement.jpeg);
  });

  it('keeps budget, savings, and challenge settings separate by account and restores their server state', async () => {
    const values = {
      budget: { monthlyLimit: 500000, dailyLimit: 50000, categoryLimits: { food: 200000 } },
      savings: { goalName: 'Quỹ cá nhân', targetAmount: 700000, savedAmount: 10000, history: [] },
      challenge30: [1, 3],
    };
    let challengeRevision = 0;
    for (const [tool, value] of Object.entries(values)) {
      const path = '/api/tools/' + tool;
      const state = await asOwner(request(app).get(path));
      const { revision } = state.body;
      const changes = await Promise.all(Array.from({ length: 2 }, () =>
        asOwner(request(app).put(path)).send({ value, revision, expectedUserId: owner })));
      expect(changes.map(result => result.status).sort()).toEqual([200, 409]);
      expect((await request(app).get(path).set('Cookie', otherCookie)).body).toMatchObject({ userId: other, value: null, revision: 0 });
      expect((await request(app).put(path).set('Cookie', otherCookie).send({ value, revision: 0, expectedUserId: owner })).status).toBe(409);
      expect((await asOwner(request(app).get(path))).body).toMatchObject({ userId: owner, value, revision: revision + 1 });
      if (tool === 'challenge30') challengeRevision = revision + 1;
    }
    const backup = await asOwner(request(app).post('/api/backups')).send({ ...mobile, preferences });
    expect(backup.status).toBe(201);
    expect((await asOwner(request(app).put('/api/tools/challenge30')).send({ value: [5], revision: challengeRevision })).status).toBe(200);
    expect((await asOwner(request(app).post(`/api/backups/${backup.body.backup.id}/restore`)).send({ ...laptop, preferences })).status).toBe(200);
    expect((await asOwner(request(app).get('/api/tools/challenge30'))).body).toMatchObject({ value: [1, 3], revision: challengeRevision + 2 });
  });

  it('posts and edits loan cash flows in selected wallets and remaps their links on restore', async () => {
    const wallet = await WalletModel.create({ userId: owner, name: 'Ví vay mượn', type: 'cash', balanceMinor: 10_000_000 });
    const walletId = String(wallet._id);
    const date = '2026-11-13';
    const details = { person: 'Lan', openedOn: date, dueOn: null, note: '', walletId };
    const borrowing = { ...details, id: randomUUID(), kind: 'borrow', amount: 500000 };
    const lending = { ...details, id: randomUUID(), kind: 'lend', amount: 200000 };
    for (const loan of [borrowing, lending, borrowing]) {
      expect((await asOwner(request(app).post('/api/loans')).send(loan)).status).toBe(201);
    }
    expect((await WalletModel.findById(walletId).lean())?.balanceMinor).toBe(40_000_000);
    const repayment = { id: randomUUID(), date, amount: 100000, walletId };
    const path = `/api/loans/${borrowing.id}/payments`;
    expect((await asOwner(request(app).post(path)).send(repayment)).status).toBe(201);
    expect((await asOwner(request(app).patch(`${path}/${repayment.id}`)).send({ date, amount: 150000 })).status).toBe(200);
    const collection = { ...repayment, id: randomUUID(), amount: 20000 };
    const collectionsPath = `/api/loans/${lending.id}/payments`;
    expect((await asOwner(request(app).post(collectionsPath)).send(collection)).status).toBe(201);
    expect((await WalletModel.findById(walletId).lean())?.balanceMinor).toBe(27_000_000);
    const rejectedTopUp = await asOwner(request(app).post(`/api/loans/${lending.id}/additions`))
      .send({ id: randomUUID(), amount: 300000, date, walletId });
    expect(rejectedTopUp.body.error.code).toBe('INSUFFICIENT_BALANCE');
    expect((await LoanModel.findOne({ entryId: lending.id }).lean())?.amount).toBe(lending.amount);
    const linked = await TransactionModel.findOne({ userId: owner, loanId: borrowing.id, loanOperation: 'principal' }).lean();
    expect(linked).toMatchObject({ type: 'income', amountMinor: 50_000_000, categoryId: 'loan' });
    expect((await asOwner(request(app).delete('/api/transactions/' + linked!._id))).body.error.code).toBe('LOAN_TRANSACTION');

    const backup = await asOwner(request(app).post('/api/backups')).send({ ...mobile, preferences });
    expect(backup.status).toBe(201);
    expect((await asOwner(request(app).post(`/api/backups/${backup.body.backup.id}/restore`)).send({ ...laptop, preferences })).status).toBe(200);
    const restoredWallet = await WalletModel.findOne({ userId: owner, name: wallet.name }).lean();
    expect(restoredWallet?.balanceMinor).toBe(27_000_000);
    const restoredLoan = await LoanModel.findOne({ userId: owner, entryId: borrowing.id }).lean();
    expect(restoredLoan).toMatchObject({ walletId: String(restoredWallet!._id), payments: [{ walletId: String(restoredWallet!._id), amount: 150000 }] });
    expect((await asOwner(request(app).patch(`${path}/${repayment.id}`)).send({ date, amount: 100000 })).status).toBe(200);
    expect((await WalletModel.findById(restoredWallet!._id).lean())?.balanceMinor).toBe(32_000_000);

    expect((await asOwner(request(app).post('/api/transactions')).send({ type: 'expense', amount: 310000, walletId: String(restoredWallet!._id), transactionDate: date })).status).toBe(201);
    const rejectedRemoval = await asOwner(request(app).delete(`${collectionsPath}/${collection.id}`));
    expect(rejectedRemoval.body.error.code).toBe('INSUFFICIENT_BALANCE');
    expect((await LoanModel.findOne({ userId: owner, entryId: lending.id }).lean())?.paid).toBe(20000);
    expect((await WalletModel.findById(restoredWallet!._id).lean())?.balanceMinor).toBe(1_000_000);

    const removedRepayment = await asOwner(request(app).delete(`${path}/${repayment.id}`));
    expect(removedRepayment.body.loan).toMatchObject({ amount: borrowing.amount, payments: [] });
    expect((await WalletModel.findById(restoredWallet!._id).lean())?.balanceMinor).toBe(11_000_000);
    const removedCollection = await asOwner(request(app).delete(`${collectionsPath}/${collection.id}`));
    expect(removedCollection.body.loan).toMatchObject({ amount: lending.amount, payments: [] });
    expect((await WalletModel.findById(restoredWallet!._id).lean())?.balanceMinor).toBe(9_000_000);
    expect(await TransactionModel.countDocuments({ userId: owner, loanId: { $in: [borrowing.id, lending.id] }, loanOperation: /^payment:/ })).toBe(0);
  }, 15_000);
});
