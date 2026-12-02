import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { config } from 'dotenv';
import { z } from 'zod';
import { projectRoot, startLocalDatabase } from './database.mjs';

config({ path: path.join(projectRoot, '.env'), quiet: true });

const email = z.email().safeParse(process.argv[2]?.trim().toLowerCase());
const providedPassword = process.env.CAPMONEY_ADMIN_PASSWORD;
const password = providedPassword ?? randomBytes(24).toString('base64url');
if (!email.success || password.length < 16 || password.length > 128) {
  console.error('Cách dùng: npm run admin:create -- <email>. Mật khẩu tự tạo hoặc lấy từ CAPMONEY_ADMIN_PASSWORD (16–128 ký tự).');
  process.exit(1);
}

const { connectDatabase, disconnectDatabase } = await import('../backend/src/config/database.ts');
const { UserModel } = await import('../backend/src/models/User.ts');
const { hashPassword } = await import('../backend/src/utils/password.ts');

let localDatabase;
try {
  let uri = process.env.MONGO_URI;
  if (!uri) {
    const local = await startLocalDatabase();
    localDatabase = local.database;
    uri = local.uri;
  }
  await connectDatabase(uri);
  await UserModel.init();
  const result = await UserModel.updateOne(
    { email: email.data },
    { $setOnInsert: { email: email.data, name: 'Quản trị viên CapMoney', passwordHash: await hashPassword(password), role: 'admin' } },
    { upsert: true, runValidators: true },
  );
  if (result.upsertedCount === 1) {
    console.log(`Email quản trị: ${email.data}`);
    if (!providedPassword) console.log(`Mật khẩu: ${password}`);
  } else {
    console.error('Email này đã có tài khoản. Quyền và mật khẩu của tài khoản hiện tại được giữ nguyên.');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Không tạo được tài khoản quản trị (${error instanceof Error ? error.name : 'DatabaseError'}).`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
  await localDatabase?.stop({ doCleanup: false });
}
