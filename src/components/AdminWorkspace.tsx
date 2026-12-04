import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, ClipboardCheck, Copy, GraduationCap, QrCode, RefreshCw, UserPlus, UsersRound } from 'lucide-react';
import { ApiError, apiClient, type AdminDashboard, type AdminInstructor } from '../services/apiClient';

const metrics = [
  { key: 'aprendices', label: 'Aprendices activos', icon: GraduationCap },
  { key: 'instructores', label: 'Instructores activos', icon: UsersRound },
  { key: 'sesiones_activas', label: 'Sesiones activas', icon: QrCode },
  { key: 'asistencias_hoy', label: 'Asistencias de hoy', icon: ClipboardCheck },
] as const;

const dateTime = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
const formatDate = (value: string) => dateTime.format(new Date(value.replace(' ', 'T')));

function requestError(error: unknown, fallback: string) {
  if (error instanceof ApiError && error.status === 401) return 'Tu sesión venció. Ingresa nuevamente al portal administrativo.';
  if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 422) return error.detail;
  return fallback;
}

export function AdminWorkspace() {
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [siteOrigin, setSiteOrigin] = useState(window.location.origin);
  const [invite, setInvite] = useState<{ url: string; expiresAt: string } | null>(null);
  const [formError, setFormError] = useState('');
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusId, setStatusId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState('');
  const inviteInput = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setLoadError('');
    try {
      const next = await apiClient.admin.dashboard();
      if (id === requestId.current) setDashboard(next);
    } catch (error) {
      if (id === requestId.current) setLoadError(requestError(error, 'No se pudo consultar el panel.'));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => { requestId.current += 1; };
  }, [refresh]);

  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;

    setFormError('');
    setCopied(false);
    let origin: string;
    try {
      const address = new URL(siteOrigin.trim());
      if (address.protocol !== 'http:' && address.protocol !== 'https:') throw new Error();
      origin = address.origin;
    } catch {
      setFormError('Escribe la dirección HTTP o HTTPS de AcadeQR.');
      return;
    }

    setSending(true);
    setInvite(null);
    try {
      const result = await apiClient.admin.inviteInstructor(name.trim(), email.trim());
      const url = new URL('/activar-instructor', origin);
      url.hash = new URLSearchParams({ token: result.token }).toString();
      setInvite({ url: url.href, expiresAt: result.vence_en });
      setName('');
      setEmail('');
      void refresh();
    } catch (error) {
      setFormError(requestError(error, 'No se pudo generar la invitación. Revisa el nombre y el correo.'));
    } finally {
      setSending(false);
    }
  }

  async function copyInvite() {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.url);
      setCopied(true);
    } catch {
      inviteInput.current?.select();
    }
  }

  async function setAccess(instructor: AdminInstructor) {
    setStatusId(instructor.id);
    setStatusError('');
    try {
      await apiClient.admin.setInstructorStatus(instructor.id, !instructor.activo);
      await refresh();
    } catch (error) {
      setStatusError(requestError(error, 'No se pudo cambiar el acceso.'));
    } finally {
      setStatusId(null);
    }
  }

  const loopback = (invite?.url ?? siteOrigin).match(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?:[/:]|$)/i);

  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-4xl font-semibold tracking-tight text-[#201e18] sm:text-5xl">Panel administrativo</h1>
          <p className="mt-2 text-sm leading-relaxed text-[#625a4e]">Consulta la actividad de AcadeQR y gestiona el acceso de los instructores.</p>
        </div>
        <button type="button" disabled={loading} onClick={() => void refresh()} className="flex min-h-10 items-center gap-2 rounded-lg border border-[#ded6c7] bg-white px-3 text-sm font-semibold text-[#3c352c] hover:bg-[#f5ebdd] disabled:opacity-50">
          <RefreshCw className="size-4" aria-hidden="true" /> Actualizar
        </button>
      </header>

      {loadError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900">{loadError}</p>}
      {loading && !dashboard && <p role="status" className="text-sm text-[#625a4e]">Cargando datos del sistema…</p>}

      {dashboard && (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {metrics.map(({ key, label, icon: Icon }) => (
            <div key={key} className="rounded-xl border border-[#e4dbca] bg-[#fffdfa] p-4 sm:p-5">
              <Icon className="mb-3 size-5 text-[#924027]" aria-hidden="true" />
              <dt className="text-sm font-semibold text-[#625a4e]">{label}</dt>
              <dd className="mt-1 text-3xl font-bold tabular-nums text-[#201e18]">{dashboard.metricas[key]}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="admin-instructors" className="overflow-hidden rounded-2xl border border-[#e4dbca] bg-[#fffdfa]">
          <div className="border-b border-[#ede5d8] p-5">
            <h2 id="admin-instructors" className="text-xl font-bold text-[#201e18]">Acceso de instructores</h2>
          </div>
          {statusError && <p role="alert" className="p-5 text-sm text-rose-900">{statusError}</p>}
          {dashboard?.instructores.length === 0 && <p className="p-5 text-sm text-[#625a4e]">Aún no hay instructores registrados.</p>}
          <ul className="divide-y divide-[#ede5d8]">
            {dashboard?.instructores.map((instructor) => (
              <li key={instructor.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
                <div className="min-w-0 space-y-1">
                  <p className="break-words font-semibold text-[#201e18]">{instructor.nombre}</p>
                  <p className="break-all text-sm text-[#625a4e]">{instructor.email}</p>
                  <p className="text-sm text-[#625a4e]">
                    {instructor.invitacion_vence
                      ? (new Date(instructor.invitacion_vence).getTime() > Date.now() ? 'Invitación pendiente' : 'Invitación vencida')
                      : (instructor.activo ? 'Acceso activo' : 'Acceso suspendido')}
                  </p>
                </div>
                {instructor.invitacion_vence ? (
                  <button type="button" onClick={() => {
                    setName(instructor.nombre);
                    setEmail(instructor.email);
                    document.getElementById('invite-email')?.focus();
                  }} className="min-h-10 rounded-lg border border-[#ded6c7] px-3 text-sm font-semibold text-[#3c352c] hover:bg-[#f5ebdd]">
                    Renovar enlace
                  </button>
                ) : (
                  <button type="button" disabled={statusId !== null} onClick={() => void setAccess(instructor)} className="min-h-10 rounded-lg border border-[#ded6c7] px-3 text-sm font-semibold text-[#3c352c] hover:bg-[#f5ebdd] disabled:opacity-50">
                    {statusId === instructor.id ? 'Guardando…' : instructor.activo ? 'Suspender acceso' : 'Restaurar acceso'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="admin-invite" className="rounded-2xl bg-[#2f2821] p-5 text-[#fff9ef] sm:p-6">
          <h2 id="admin-invite" className="flex items-center gap-2 text-xl font-bold">
            <UserPlus className="size-5 text-[#ffcfac]" aria-hidden="true" /> Invitar instructor
          </h2>
          <p className="mb-4 mt-2 text-sm leading-relaxed text-[#efe0d0]">Genera un enlace de un solo uso para que el instructor elija su contraseña.</p>
          <form onSubmit={createInvite} className="space-y-3.5">
            <label className="block space-y-1 text-sm font-semibold">
              <span>Nombre completo</span>
              <input className="modern-input w-full" value={name} onChange={(event) => setName(event.target.value)} minLength={3} maxLength={120} required />
            </label>
            <label htmlFor="invite-email" className="block space-y-1 text-sm font-semibold">
              <span>Correo del instructor</span>
              <input id="invite-email" className="modern-input w-full" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={160} required />
            </label>
            <label className="block space-y-1 text-sm font-semibold">
              <span>Dirección de AcadeQR para el instructor</span>
              <input className="modern-input w-full" type="url" value={siteOrigin} onChange={(event) => setSiteOrigin(event.target.value)} required />
            </label>
            {loopback && <p className="text-sm text-[#ffcfac]">Para compartir desde otro equipo, usa una dirección accesible para el instructor.</p>}
            {formError && <p role="alert" className="text-sm text-[#ffd7cf]">{formError}</p>}
            <button type="submit" disabled={sending} className="min-h-11 w-full rounded-lg bg-[#f6c3a1] px-4 text-sm font-bold text-[#2f2821] hover:bg-[#ffdbc4] disabled:opacity-60">
              {sending ? 'Generando enlace…' : 'Generar invitación'}
            </button>
          </form>

          {invite && (
            <div className="mt-5 space-y-2 border-t border-white/20 pt-4">
              <p role="status" className="text-sm text-[#ffcfac]">{copied ? 'Enlace copiado.' : 'Invitación lista para compartir en privado.'}</p>
              <input ref={inviteInput} className="modern-input w-full" aria-label="Enlace de invitación" readOnly value={invite.url} />
              <button type="button" onClick={() => void copyInvite()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/30 px-3 text-sm font-semibold hover:bg-white/10">
                <Copy className="size-4" aria-hidden="true" /> Copiar enlace
              </button>
              <p className="text-sm text-[#efe0d0]">Vence el {formatDate(invite.expiresAt)}.</p>
            </div>
          )}
        </section>
      </div>

      {dashboard && (
        <section aria-labelledby="admin-recent" className="overflow-hidden rounded-2xl border border-[#e4dbca] bg-[#fffdfa]">
          <div className="border-b border-[#ede5d8] p-5">
            <h2 id="admin-recent" className="flex items-center gap-2 text-xl font-bold text-[#201e18]">
              <ArrowUpRight className="size-5 text-[#924027]" aria-hidden="true" /> Asistencias recientes
            </h2>
          </div>
          {dashboard.asistencias_recientes.length === 0 ? <p className="p-5 text-sm text-[#625a4e]">Aún no hay registros de asistencia.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-[#625a4e]"><tr>
                  {['Aprendiz', 'Sesión', 'Estado', 'Fecha'].map((label) => <th scope="col" key={label} className="px-5 py-3 font-semibold">{label}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-[#ede5d8]">
                  {dashboard.asistencias_recientes.map((record) => (
                    <tr key={record.id}>
                      <td className="px-5 py-3 font-semibold">{record.aprendiz}</td>
                      <td className="px-5 py-3">{record.sesion}</td>
                      <td className="px-5 py-3">{record.estado}</td>
                      <td className="whitespace-nowrap px-5 py-3">{formatDate(record.registrado_en)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
