import { useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { ApiError, apiClient } from '../services/apiClient';

export function InstructorActivationScreen() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [activated, setActivated] = useState(false);
  const validLink = /^[A-Za-z0-9_-]{43}$/.test(token);

  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validLink || busy) return;
    setError('');
    if (password !== confirmation) {
      setError('Las contraseñas deben coincidir.');
      return;
    }
    setBusy(true);
    try {
      await apiClient.auth.activateInstructor(token, password);
      setPassword('');
      setConfirmation('');
      setActivated(true);
      window.history.replaceState(null, '', window.location.pathname);
    } catch (reason) {
      setError(reason instanceof ApiError && [400, 422].includes(reason.status) && !reason.detail.startsWith('[object')
        ? reason.detail
        : 'No se pudo activar el acceso. Revisa los datos e inténtalo nuevamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f5eee2] p-5 text-[#2f2821]">
      <section aria-labelledby="activation-title" className="w-full max-w-md space-y-5 rounded-2xl border border-[#e4dbca] bg-[#fffdfa] p-6 shadow-sm sm:p-8">
        <div className="space-y-2">
          <span className="inline-flex rounded-lg bg-[#f5e6d7] p-3 text-[#924027]"><KeyRound className="size-5" aria-hidden="true" /></span>
          <h1 id="activation-title" className="font-serif text-3xl font-semibold tracking-tight">Activar acceso de instructor</h1>
        </div>
        {activated ? (
          <>
            <p role="status">Tu cuenta está activa. Ya puedes ingresar con el correo de la invitación y tu contraseña.</p>
            <a href="/acceso" className="inline-flex min-h-11 items-center rounded-lg bg-[#2f2821] px-4 text-sm font-bold text-white">Iniciar sesión</a>
          </>
        ) : validLink ? (
          <form onSubmit={activate} className="space-y-4">
            <p className="text-sm text-[#625a4e]">Crea una contraseña de al menos 8 caracteres, con mayúscula, minúscula y número.</p>
            <label className="block space-y-1 text-sm font-semibold">
              <span>Contraseña nueva</span>
              <input className="modern-input w-full" type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <label className="block space-y-1 text-sm font-semibold">
              <span>Confirmar contraseña</span>
              <input className="modern-input w-full" type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
            </label>
            {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
            <button type="submit" disabled={busy} className="min-h-11 w-full rounded-lg bg-[#2f2821] px-4 text-sm font-bold text-white hover:bg-[#4a3a2f] disabled:opacity-60">
              {busy ? 'Activando…' : 'Activar mi cuenta'}
            </button>
          </form>
        ) : (
          <p role="alert">El enlace está incompleto. Solicita una invitación a Administración.</p>
        )}
      </section>
    </main>
  );
}
