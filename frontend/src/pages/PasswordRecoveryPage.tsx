import { Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Field } from '../components/AuthForm';
import { AuthLayout } from '../components/AuthLayout';
import { api, ApiError } from '../services/api';

export function PasswordRecoveryPage({ reset = false }: { reset?: boolean }) {
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get('token') ?? '';
  const validLink = /^[a-f0-9]{64}$/.test(token);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setCompleted(false);
    if (reset && password !== confirmation) {
      setError('Mật khẩu nhập lại chưa trùng khớp.');
      return;
    }
    setSubmitting(true);
    try {
      if (reset) {
        await api.resetPassword({ token, newPassword: password });
        setPassword('');
        setConfirmation('');
      } else {
        await api.forgotPassword(email.trim());
      }
      setCompleted(true);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'PASSWORD_RESET_INVALID') setExpired(true);
      setError(caught instanceof ApiError ? caught.message : 'Không thể kết nối. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  }

  const unusableLink = reset && (!validLink || expired);
  const passwordChanged = reset && completed;

  return (
    <AuthLayout mode="login">
      <div className="auth-form-wrap">
        <div className="auth-heading">
          <h2>{reset ? 'Đặt mật khẩu mới' : 'Quên mật khẩu?'}</h2>
          {!reset && <p>Nhập email đã đăng ký CapMoney để nhận liên kết đặt lại mật khẩu.</p>}
        </div>

        {unusableLink ? (
          <div className="form-alert error" role="alert">
            {error || 'Liên kết đặt lại mật khẩu không hợp lệ.'}{' '}
            <Link to="/forgot-password">Yêu cầu liên kết mới</Link>
          </div>
        ) : !passwordChanged && (
          <form className="auth-form" onSubmit={event => void submit(event)}>
            {reset ? (
              <>
                <Field label="Mật khẩu mới" hint="Ít nhất 8 ký tự">
                  <input required minLength={8} maxLength={128} type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} />
                </Field>
                <Field label="Nhập lại mật khẩu">
                  <input required minLength={8} maxLength={128} type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} />
                </Field>
              </>
            ) : (
              <Field label="Email đã đăng ký" icon={<Mail size={17} />}>
                <input required type="email" autoComplete="email" maxLength={254} placeholder="ban@gmail.com" value={email} onChange={event => setEmail(event.target.value)} />
              </Field>
            )}
            {error && <div className="form-alert error" role="alert">{error}</div>}
            <button className="submit-button" type="submit" disabled={submitting}>
              {submitting ? 'Đang xử lý…' : reset ? 'Đặt lại mật khẩu' : 'Lấy lại mật khẩu'}
            </button>
          </form>
        )}

        {completed && <p className="form-alert success" role="status">{reset
          ? 'Mật khẩu đã được đặt lại. Hãy đăng nhập bằng mật khẩu mới.'
          : 'Nếu email đã đăng ký, bạn sẽ nhận được liên kết đặt lại mật khẩu trong hộp thư.'}</p>}
        <p className="switch-prompt"><Link to="/login" reloadDocument={passwordChanged}>Quay lại đăng nhập</Link></p>
      </div>
    </AuthLayout>
  );
}
