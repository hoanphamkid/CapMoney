import { waitUntil } from '@vercel/functions';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { emailPasswordResetFields, UserModel } from '../models/User.js';
import { ProfileModel } from '../models/Profile.js';
import { deleteOlderSessions, SessionModel } from '../models/Session.js';
import { AppError, logger } from '../middleware/error.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { hashToken, randomToken } from '../utils/crypto.js';
import { signAccessToken } from '../utils/jwt.js';
import { sendMail } from '../services/mailService.js';

const registerSchema = z.object({ name: z.string().trim().min(2, 'Họ tên cần ít nhất 2 ký tự').max(80), email: z.string().trim().email('Email không hợp lệ'), password: z.string().min(8, 'Mật khẩu cần ít nhất 8 ký tự').max(128), phone: z.string().trim().max(24).optional().or(z.literal('')) });
const loginSchema = z.object({ email: z.string().trim().email('Email không hợp lệ'), password: z.string().min(1, 'Vui lòng nhập mật khẩu'), remember: z.boolean().default(true) });
const avatarPrefix = 'data:image/jpeg;base64,';
const avatarBase64 = z.base64();
const profileSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().max(24).optional(),
  locale: z.string().trim().max(16).default('vi-VN'),
  currency: z.string().trim().length(3).default('VND'),
  timezone: z.string().trim().max(64).default('Asia/Ho_Chi_Minh'),
  avatarUrl: z.string().max(131_072).refine(value =>
    value.startsWith(`${avatarPrefix}/9j/`) && avatarBase64.safeParse(value.slice(avatarPrefix.length)).success,
  ).nullable().optional(),
});
const passwordSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(128) });
const temporaryPasswordSchema = passwordSchema.pick({ newPassword: true }).extend({
  email: loginSchema.shape.email,
  temporaryPassword: z.string().regex(/^[a-f0-9]{32}$/),
});
const forgotPasswordSchema = z.object({ email: z.string().trim().max(254).email('Email không hợp lệ') });
const resetPasswordSchema = passwordSchema.pick({ newPassword: true }).extend({ token: z.string().regex(/^[a-f0-9]{64}$/) });
const passwordResetLifetimeMs = 15 * 60 * 1000;
const passwordResetCooldownMs = 60 * 1000;
const consumedReset = { ...emailPasswordResetFields, temporaryPasswordExpiresAt: 1 };

const ACCESS_COOKIE = 'capmoney_access';
const REFRESH_COOKIE = 'capmoney_refresh';
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/' };

function publicUser(user: { _id: unknown; email: string; name: string; phone?: string | null; role?: string; emailVerifiedAt?: Date | null; proPayment?: { paidAt?: Date | null } | null }) {
  return { id: String(user._id), email: user.email, name: user.name, phone: user.phone ?? '', role: user.role ?? 'user', emailVerified: Boolean(user.emailVerifiedAt), proEnabled: Boolean(user.proPayment?.paidAt) };
}

async function createSession(request: Parameters<RequestHandler>[0], user: { _id: unknown; role?: string; sessionVersion?: number }, remember = true) {
  const refreshToken = randomToken();
  const maxAge = remember ? 1000 * 60 * 60 * 24 * 30 : 1000 * 60 * 60 * 24;
  await SessionModel.create({
    userId: user._id,
    tokenHash: hashToken(refreshToken),
    sessionVersion: user.sessionVersion ?? 0,
    deviceName: request.get('sec-ch-ua-platform')?.slice(0, 120) ?? 'Trình duyệt',
    userAgent: request.get('user-agent')?.slice(0, 500),
    ipAddress: request.ip,
    expiresAt: new Date(Date.now() + maxAge),
  });
  request.res?.cookie(REFRESH_COOKIE, refreshToken, { ...cookieOptions, maxAge });
  request.res?.cookie(ACCESS_COOKIE, signAccessToken({ sub: String(user._id), role: (user.role ?? 'user') as 'user' | 'admin', sessionVersion: user.sessionVersion ?? 0 }), { ...cookieOptions, maxAge: 1000 * 60 * 15 });
}

export const register: RequestHandler = async (request, response) => {
  const input = registerSchema.parse(request.body);
  const email = input.email.toLowerCase();
  const emailExists = () => new AppError(409, 'Email này đã được đăng ký', 'EMAIL_EXISTS');
  if (await UserModel.exists({ email })) throw emailExists();
  const passwordHash = await hashPassword(input.password);
  const user = await UserModel.create({ email, name: input.name, phone: input.phone || undefined, passwordHash }).catch((error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) throw emailExists();
    throw error;
  });
  const profile = await ProfileModel.create({ userId: user._id });
  await createSession(request, user, true);
  try {
    const verifyToken = randomToken(32);
    await sendMail({ to: email, subject: 'Xác minh email CapMoney', text: `Xin chào ${user.name},\n\nMã xác minh của bạn: ${verifyToken}\n\nBạn có thể xác minh email từ trang Cài đặt.` });
  } catch (err) {
    logger.warn({ err }, 'could not send registration verification email');
  }
  response.status(201).json({ user: publicUser(user), profile, message: 'Tạo tài khoản thành công.' });
};

export const login: RequestHandler = async (request, response) => {
  const input = loginSchema.parse(request.body);
  const user = await UserModel.findOne({ email: input.email.toLowerCase() }).select('+passwordHash +proPayment +temporaryPasswordExpiresAt');
  if (!user || !(await verifyPassword(input.password, user.passwordHash))) throw new AppError(401, 'Email hoặc mật khẩu không đúng', 'INVALID_CREDENTIALS');
  if (user.status === 'deleted') throw new AppError(403, 'Tài khoản đã bị xóa.', 'ACCOUNT_DELETED');
  if (user.status !== 'active') throw new AppError(423, 'Tài khoản đang bị khóa. Vui lòng liên hệ hỗ trợ.', 'ACCOUNT_LOCKED');
  if (user.temporaryPasswordExpiresAt) {
    if (user.temporaryPasswordExpiresAt <= new Date()) {
      throw new AppError(403, 'Mật khẩu tạm đã hết hạn. Hãy liên hệ quản trị viên để lấy mật khẩu tạm mới.', 'TEMPORARY_PASSWORD_EXPIRED');
    }
    throw new AppError(403, 'Hãy đặt mật khẩu riêng để tiếp tục đăng nhập.', 'PASSWORD_CHANGE_REQUIRED');
  }
  user.lastLoginAt = new Date();
  await user.save();
  await createSession(request, user, input.remember);
  const profile = await ProfileModel.findOne({ userId: user._id }).lean();
  response.json({ user: publicUser(user), profile });
};

export const refresh: RequestHandler = async (request, response) => {
  const token = request.cookies?.[REFRESH_COOKIE];
  if (!token) throw new AppError(401, 'Phiên đăng nhập đã hết hạn', 'REFRESH_REQUIRED');
  const session = await SessionModel.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } });
  if (!session) throw new AppError(401, 'Phiên đăng nhập đã hết hạn', 'REFRESH_REQUIRED');
  const user = await UserModel.findById(session.userId).select('+proPayment');
  if (!user || user.status !== 'active' || (session.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)) {
    throw new AppError(401, 'Phiên đăng nhập không còn hợp lệ', 'SESSION_INVALID');
  }
  session.lastActiveAt = new Date(); await session.save();
  response.cookie(ACCESS_COOKIE, signAccessToken({ sub: String(user._id), role: user.role as 'user' | 'admin', sessionVersion: user.sessionVersion ?? 0 }), { ...cookieOptions, maxAge: 1000 * 60 * 15 });
  response.json({ user: publicUser(user) });
};

export const logout: RequestHandler = async (request, response) => {
  const token = request.cookies?.[REFRESH_COOKIE];
  if (token) await SessionModel.deleteOne({ tokenHash: hashToken(token) });
  response.clearCookie(ACCESS_COOKIE, cookieOptions); response.clearCookie(REFRESH_COOKIE, cookieOptions);
  response.status(204).send();
};

export const me: RequestHandler = async (request, response) => {
  const user = await UserModel.findById(request.user!.id).select('+proPayment').lean();
  if (!user) throw new AppError(404, 'Không tìm thấy tài khoản', 'USER_NOT_FOUND');
  const profile = await ProfileModel.findOne({ userId: user._id }).lean();
  response.json({ user: publicUser(user), profile });
};

export const updateMe: RequestHandler = async (request, response) => {
  const input = profileSchema.parse(request.body);
  const user = await UserModel.findByIdAndUpdate(request.user!.id, { $set: { name: input.name, phone: input.phone || undefined } }, { new: true, runValidators: true }).select('+proPayment');
  if (!user) throw new AppError(404, 'Không tìm thấy tài khoản', 'USER_NOT_FOUND');
  const profile = await ProfileModel.findOneAndUpdate({ userId: user._id }, {
    $set: {
      locale: input.locale,
      currency: input.currency.toUpperCase(),
      timezone: input.timezone,
      ...(input.avatarUrl ? { avatarUrl: input.avatarUrl } : {}),
    },
    ...(input.avatarUrl === null ? { $unset: { avatarUrl: 1 } } : {}),
  }, { new: true, upsert: true, runValidators: true }).lean();
  response.json({ user: publicUser(user), profile });
};

export const changePassword: RequestHandler = async (request, response) => {
  const input = passwordSchema.parse(request.body);
  const user = await UserModel.findById(request.user!.id).select('+passwordHash').lean();
  const invalidPassword = () => new AppError(400, 'Mật khẩu hiện tại không đúng', 'PASSWORD_INVALID');
  if (!user || !(await verifyPassword(input.currentPassword, user.passwordHash))) throw invalidPassword();
  const result = await UserModel.updateOne({ _id: user._id, passwordHash: user.passwordHash }, {
    $set: { passwordHash: await hashPassword(input.newPassword) },
    $unset: consumedReset,
  });
  if (!result.matchedCount) throw invalidPassword();
  response.status(204).send();
};

export const changeTemporaryPassword: RequestHandler = async (request, response) => {
  const { email, temporaryPassword, newPassword } = temporaryPasswordSchema.parse(request.body);
  response.set('Cache-Control', 'no-store');
  if (temporaryPassword === newPassword) throw new AppError(400, 'Hãy chọn mật khẩu khác với mật khẩu tạm.', 'PASSWORD_UNCHANGED');

  const activeCredential = () => ({ status: 'active', temporaryPasswordExpiresAt: { $gt: new Date() } });
  const invalidTemporaryPassword = () => new AppError(400, 'Mật khẩu tạm không hợp lệ hoặc đã hết hạn.', 'TEMPORARY_PASSWORD_INVALID');
  const user = await UserModel.findOne({ email: email.toLowerCase(), ...activeCredential() }).select('+passwordHash').lean();
  if (!user || !(await verifyPassword(temporaryPassword, user.passwordHash))) throw invalidTemporaryPassword();

  const passwordHash = await hashPassword(newPassword);
  const result = await UserModel.updateOne({ _id: user._id, passwordHash: user.passwordHash, ...activeCredential() }, {
    $set: { passwordHash },
    $unset: consumedReset,
  });
  if (!result.matchedCount) throw invalidTemporaryPassword();
  response.status(204).send();
};

export const forgotPassword: RequestHandler = (request, response) => {
  const { email } = forgotPasswordSchema.parse(request.body);
  const link = new URL('/reset-password', env.CLIENT_URL);
  if (env.NODE_ENV === 'production' && (env.MAIL_TRANSPORT !== 'smtp' || !env.SMTP_HOST || link.protocol !== 'https:')) {
    throw new AppError(503, 'Dịch vụ gửi email khôi phục chưa sẵn sàng.', 'PASSWORD_RESET_UNAVAILABLE');
  }

  waitUntil(sendPasswordResetLink(email.toLowerCase(), link).catch(err => {
    logger.warn({ err }, 'could not send password reset email');
  }));
  response.set('Cache-Control', 'no-store').status(204).send();
};

async function sendPasswordResetLink(email: string, link: URL) {
  const token = randomToken(32);
  const now = new Date();
  const user = await UserModel.findOneAndUpdate({ email, status: 'active', $or: [
    { passwordResetRequestedAt: { $exists: false } },
    { passwordResetRequestedAt: { $lte: new Date(now.getTime() - passwordResetCooldownMs) } },
  ] }, { $set: {
    passwordResetTokenHash: hashToken(token),
    passwordResetExpiresAt: new Date(now.getTime() + passwordResetLifetimeMs),
    passwordResetRequestedAt: now,
  } }).select('_id').lean();
  if (!user) return;

  link.hash = `token=${token}`;
  await sendMail({
    to: email,
    subject: 'Đặt lại mật khẩu CapMoney',
    text: `Bạn có thể đặt lại mật khẩu CapMoney trong vòng 15 phút bằng liên kết sau.\n\n${link.href}\n\nNếu bạn không gửi yêu cầu này, bạn có thể bỏ qua email.`,
  });
}

export const resetPassword: RequestHandler = async (request, response) => {
  const { token, newPassword } = resetPasswordSchema.parse(request.body);
  const passwordResetTokenHash = hashToken(token);
  const validReset = () => ({ passwordResetTokenHash, passwordResetExpiresAt: { $gt: new Date() }, status: 'active' });
  const invalidReset = () => new AppError(400, 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.', 'PASSWORD_RESET_INVALID');
  if (!await UserModel.exists(validReset())) throw invalidReset();

  const passwordHash = await hashPassword(newPassword);
  const user = await UserModel.findOneAndUpdate(validReset(), {
    $set: { passwordHash },
    $unset: consumedReset,
    $inc: { sessionVersion: 1 },
  }, { new: true }).select('email sessionVersion').lean();
  if (!user) throw invalidReset();

  waitUntil(Promise.all([
    deleteOlderSessions(user._id, user.sessionVersion),
    sendMail({ to: user.email, subject: 'Mật khẩu CapMoney đã thay đổi', text: 'Mật khẩu CapMoney của bạn đã được đặt lại. Nếu bạn không thực hiện thao tác này, hãy liên hệ hỗ trợ.' }),
  ]).catch(err => logger.warn({ err }, 'could not finish password reset follow-up')));
  response.set('Cache-Control', 'no-store').status(204).send();
};

export const sessions: RequestHandler = async (request, response) => {
  const rows = await SessionModel.find({ userId: request.user!.id }).sort({ lastActiveAt: -1 }).select('-tokenHash').lean();
  response.json({ sessions: rows.map(row => ({ ...row, id: String(row._id), current: row.tokenHash === hashToken(request.cookies?.[REFRESH_COOKIE] ?? '') })) });
};

export const logoutOtherSessions: RequestHandler = async (request, response) => {
  const token = request.cookies?.[REFRESH_COOKIE];
  await SessionModel.deleteMany({ userId: request.user!.id, tokenHash: { $ne: hashToken(token ?? '') } });
  response.status(204).send();
};
