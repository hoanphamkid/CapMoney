import { Router } from 'express';
import { changePassword, changeTemporaryPassword, login, logout, logoutOtherSessions, me, refresh, register, sessions, updateMe } from '../controllers/authController.js';
import { createProOrder, getProCheckout } from '../controllers/proPayments.js';
import { requireAuth } from '../middleware/auth.js';

export const authRouter = Router();
authRouter.post('/register', register);
authRouter.post('/login', login);
authRouter.post('/refresh', refresh);
authRouter.post('/logout', logout);
authRouter.get('/me', requireAuth, me);
authRouter.patch('/me', requireAuth, updateMe);
authRouter.get('/pro', requireAuth, getProCheckout);
authRouter.post('/pro', requireAuth, createProOrder);
authRouter.post('/password', requireAuth, changePassword);
authRouter.post('/password/temporary', changeTemporaryPassword);
authRouter.get('/sessions', requireAuth, sessions);
authRouter.delete('/sessions/others', requireAuth, logoutOtherSessions);
