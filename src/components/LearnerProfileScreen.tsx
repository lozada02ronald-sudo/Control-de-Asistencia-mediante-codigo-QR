import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LockKeyhole, Pencil, UserRound } from 'lucide-react';
import { ApiError, apiClient, type ApiUser } from '../services/apiClient';
import type { AuthUserSession } from './AuthPortalScreen';

interface LearnerProfileScreenProps {
  user: AuthUserSession;
  connected: boolean;
  onSaved: (profile: ApiUser) => void;
}

const fields = [
  { key: 'nombre', label: 'Nombre completo', maxLength: 120, autoComplete: 'name', required: true },
  { key: 'documento', label: 'Documento', maxLength: 40 },
  { key: 'ficha', label: 'Número de ficha', maxLength: 20 },
  { key: 'email', label: 'Correo electrónico', maxLength: 160, autoComplete: 'email', required: true },
  { key: 'programa', label: 'Programa de formación', maxLength: 160 },
  { key: 'sede', label: 'Sede', maxLength: 120 },
] as const;

function profileValues(user: AuthUserSession) {
  return {
    nombre: user.name,
    documento: user.nationalId ?? '',
    ficha: user.ficha ?? '',
    email: user.email,
    programa: user.programName ?? '',
    sede: user.campus ?? '',
  };
}

export function LearnerProfileScreen({ user, connected, onSaved }: LearnerProfileScreenProps) {
  const [draft, setDraft] = useState<ReturnType<typeof profileValues> | null>(null);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const mounted = useRef(false);
  const fieldsToShow = profileValues(user);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !password || !connected || saving) return;

    setError('');
    setSaving(true);
    setPassword('');
    try {
      const result = await apiClient.auth.updateMe({
        nombre: draft.nombre.trim(),
        documento: draft.documento.trim() || null,
        ficha: draft.ficha.trim() || null,
        email: draft.email.trim(),
        programa: draft.programa.trim() || null,
        sede: draft.sede.trim() || null,
        password_actual: password,
      });
      if (!mounted.current) return;
      onSaved(result.usuario);
      setDraft(null);
      setSaved(true);
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof ApiError && err.status === 401) {
        setError('Tu sesión venció. Vuelve a iniciar sesión antes de guardar.');
      } else if (err instanceof ApiError && (err.status === 403 || err.status === 409)) {
        setError(err.detail);
      } else {
        setError('No se pudo guardar el perfil. Revisa los datos y vuelve a ingresar tu contraseña.');
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  return (
    <section className="mx-auto max-w-3xl space-y-5" aria-labelledby="profile-title">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-3 flex size-11 items-center justify-center rounded-xl bg-blue-50 text-[#00324d]">
            <UserRound className="size-5" aria-hidden="true" />
          </div>
          <h1 id="profile-title" className="text-3xl font-extrabold text-[#142B49] sm:text-4xl">Mi perfil</h1>
          <p className="mt-2 text-sm text-slate-600">Revisa y corrige los datos de tu cuenta de aprendiz.</p>
        </div>
        {connected && !draft && (
          <button type="button" onClick={() => {
            setDraft(profileValues(user));
            setPassword('');
            setError('');
            setSaved(false);
          }} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#00324d] px-4 text-sm font-bold text-white hover:bg-[#124b69]">
            <Pencil className="size-4" aria-hidden="true" /> Editar mis datos
          </button>
        )}
      </header>

      {saved && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">Tus datos se guardaron correctamente.</p>}

      {!draft ? (
        <div className="glass-panel rounded-2xl p-5 sm:p-7">
          {!connected && (
            <p className="mb-4 rounded-lg bg-blue-50 p-3 text-sm text-[#00324d]">
              Inicia sesión con una cuenta del servidor para editar tus datos.
            </p>
          )}
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {fields.map(({ key, label }) => (
              <div key={key} className="min-w-0 border-b border-slate-200 pb-3">
                <dt className="text-sm font-semibold text-slate-500">{label}</dt>
                <dd className="mt-1 break-words text-base font-semibold text-[#142B49]">{fieldsToShow[key] || 'Sin registrar'}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <form onSubmit={saveProfile} className="glass-panel space-y-5 rounded-2xl p-5 sm:p-7">
          <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-3 font-bold text-[#142B49]">Datos de la cuenta</legend>
            {fields.map((field) => (
              <label key={field.key} className="block min-w-0 space-y-1.5 text-sm font-semibold text-slate-700">
                <span>{field.label}</span>
                <input
                  className="modern-input w-full"
                  type={field.key === 'email' ? 'email' : 'text'}
                  inputMode={field.key === 'ficha' ? 'numeric' : undefined}
                  pattern={field.key === 'ficha' ? '[0-9]{1,20}' : undefined}
                  autoComplete={'autoComplete' in field ? field.autoComplete : undefined}
                  required={'required' in field && field.required}
                  minLength={field.key === 'nombre' ? 3 : undefined}
                  maxLength={field.maxLength}
                  value={draft[field.key]}
                  onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })}
                />
              </label>
            ))}
          </fieldset>
          <div className="space-y-2 rounded-xl border border-blue-100 bg-blue-50 p-4">
            <label htmlFor="profile-password" className="flex items-center gap-2 text-sm font-bold text-[#142B49]">
              <LockKeyhole className="size-4" aria-hidden="true" /> Contraseña actual
            </label>
            <p id="profile-password-hint" className="text-sm text-slate-600">Confirma tu contraseña cada vez que guardes cambios.</p>
            <input
              id="profile-password"
              name="current-password"
              type="password"
              autoComplete="current-password"
              aria-describedby="profile-password-hint"
              className="modern-input w-full sm:max-w-sm"
              maxLength={72}
              required
              disabled={saving}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm font-semibold text-rose-800">{error}</p>}
          <div className="flex flex-wrap justify-end gap-3">
            <button type="button" disabled={saving} onClick={() => {
              setDraft(null);
              setPassword('');
              setError('');
            }} className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-[#142B49] hover:bg-slate-50">
              Cancelar
            </button>
            <button type="submit" disabled={!connected || saving} className="min-h-11 rounded-lg bg-[#00324d] px-4 text-sm font-bold text-white hover:bg-[#124b69] disabled:opacity-60">
              {saving ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
