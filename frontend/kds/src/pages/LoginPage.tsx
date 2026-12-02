import { useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage } from '../api/httpClient';
import { useAuth } from '../auth/AuthContext';

export default function LoginPage() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await signIn(username.trim(), password);
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <div className="login login--compact">
      <main className="login__entry">
        <form className="login__card" onSubmit={onSubmit}>
          <span className="kds-logo" aria-hidden="true">
            S·
          </span>
          <p className="login__product">SMART KITCHEN</p>
          <h1 className="login__title">Đăng nhập bếp</h1>
          <label className="login__field">
            <span>Tên đăng nhập</span>
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoFocus
              autoComplete="username"
              required
              placeholder="Nhập tên đăng nhập"
            />
          </label>
          <label className="login__field">
            <span>Mật khẩu</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
              placeholder="Nhập mật khẩu"
            />
          </label>
          {error && (
            <div className="login__error" role="alert">
              {error}
            </div>
          )}
          <button className="login__submit" type="submit" disabled={submitting}>
            {submitting ? 'Đang đăng nhập…' : 'Vào khu bếp'} <span aria-hidden="true">→</span>
          </button>
        </form>
      </main>
    </div>
  );
}
