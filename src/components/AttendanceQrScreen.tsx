import { useEffect, useState } from 'react';
import { CheckCircle2, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { ApiError, apiClient, mapApiSessionToClassSession } from '../services/apiClient';
import { ClassSession, SessionStatus } from '../types/attendance';
import { QrMatrix } from './QrMatrix';

export interface AttendanceLink {
  sessionId: string;
  token: string;
}

interface AttendanceQrScreenProps {
  sessions: ClassSession[];
  selectedSessionId: string;
  onSelectSession: (id: string) => void;
  role: 'ADMIN' | 'INSTRUCTOR' | 'APRENDIZ';
  ficha?: string;
  onOpenProfile: () => void;
  onRefreshSessions: () => void;
  connected: boolean;
  link?: AttendanceLink | null;
  onAttendanceRecorded: (sessionId: string) => void;
}

type PublishedQr = { token: string; expira_en: string };

const formatsTime = new Intl.DateTimeFormat('es-CO', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const QR_IMAGE_SIZE = 200;

function AttendanceQrImage({ url }: { url: string }) {
  const [image, setImage] = useState<{ url: string; src: string }>();

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(url, {
      width: QR_IMAGE_SIZE,
      margin: 4,
      errorCorrectionLevel: 'M',
    }).then((src) => {
      if (!cancelled) setImage({ url, src });
    }).catch(() => {
      // The SVG stays available if the browser cannot render the PNG.
    });

    return () => { cancelled = true; };
  }, [url]);

  return image?.url === url ? (
    <img
      src={image.src}
      width={QR_IMAGE_SIZE}
      height={QR_IMAGE_SIZE}
      alt="QR Asistencia"
      className="h-auto max-w-full"
    />
  ) : (
    <QrMatrix value={url} size={QR_IMAGE_SIZE} className="h-auto max-w-full" />
  );
}

export function AttendanceQrScreen({
  sessions, selectedSessionId, onSelectSession, role, ficha, onOpenProfile, onRefreshSessions, connected, link, onAttendanceRecorded,
}: AttendanceQrScreenProps) {
  const isInstructor = role === 'INSTRUCTOR' && !link;
  const isLearner = role === 'APRENDIZ';
  const liveSessions = sessions.filter((session) => session.status === SessionStatus.LIVE);
  const [linkedClass, setLinkedClass] = useState<ClassSession>();
  const [linkedClassError, setLinkedClassError] = useState<string>();
  const [linkedClassRetry, setLinkedClassRetry] = useState(0);
  const linkedSessionId = link?.sessionId;
  useEffect(() => {
    setLinkedClass(undefined);
    setLinkedClassError(undefined);
    if (!connected || !isLearner || !ficha || !linkedSessionId) return;
    let cancelled = false;
    apiClient.sessions.detail(linkedSessionId).then(({ sesion }) => {
      if (!cancelled) setLinkedClass(mapApiSessionToClassSession(sesion));
    }).catch((error) => {
      if (!cancelled) setLinkedClassError(error instanceof Error ? error.message : 'No se pudo consultar la clase escaneada.');
    });
    return () => { cancelled = true; };
  }, [connected, ficha, isLearner, linkedSessionId, linkedClassRetry]);
  const session = link
    ? linkedClass?.id === link.sessionId ? linkedClass : undefined
    : liveSessions.find((candidate) => candidate.id === selectedSessionId) ?? liveSessions[0];
  const sessionId = link?.sessionId ?? session?.id;

  const [published, setPublished] = useState<{ sessionId: string; qr: PublishedQr } | null>(null);
  const [qrReadError, setQrReadError] = useState<string>();
  const [issue, setIssue] = useState<{ sessionId?: string; message: string } | null>(null);
  const [confirmation, setConfirmation] = useState<{ sessionId: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [originInput, setOriginInput] = useState(window.location.origin);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!isInstructor) return;
    if (!/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname)) return;
    let cancelled = false;
    fetch('/api/network-info')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.lan_ip || /^(localhost|127\.0\.0\.1)$/i.test(data.lan_ip)) return;
        const port = window.location.port ? `:${window.location.port}` : '';
        setOriginInput(`${window.location.protocol}//${data.lan_ip}${port}`);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
  }, [isInstructor]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setQrReadError(undefined);
    if (!connected || !sessionId || link || busy) return;
    let disposed = false;
    let timer: number | undefined;

    async function loadCode(id: string) {
      try {
        const result = await apiClient.qr.active(id);
        if (!disposed) {
          setPublished(result.qr ? { sessionId: id, qr: result.qr } : null);
          setQrReadError(undefined);
        }
      } catch (error) {
        if (!disposed) {
          if (error instanceof ApiError && error.status === 404) {
            setPublished((previous) => previous?.sessionId === id ? null : previous);
            setQrReadError(undefined);
          } else {
            setQrReadError(error instanceof ApiError && error.status === 403
              ? error.detail
              : 'No se pudo consultar el QR vigente. Comprueba la conexión.');
          }
        }
      } finally {
        if (!disposed && !isInstructor) timer = window.setTimeout(() => void loadCode(id), 2500);
      }
    }

    void loadCode(sessionId);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [busy, connected, isInstructor, link, sessionId]);

  const qr = published?.sessionId === sessionId ? published?.qr : undefined;
  const expiresAt = qr ? new Date(qr.expira_en.replace(' ', 'T')).getTime() : 0;
  const activeQr = qr && expiresAt > now ? qr : undefined;
  const token = link ? (session?.status === SessionStatus.LIVE ? link.token : undefined) : activeQr?.token;
  let qrUrl: URL | undefined;
  let accessUrl: URL | undefined;
  try {
    const candidate = new URL('/acceso', isInstructor ? originInput.trim() : window.location.origin);
    if (['http:', 'https:'].includes(candidate.protocol) && !candidate.username && !candidate.password) {
      accessUrl = candidate;
    }
  } catch {
    // Keep the publish button disabled until the address is valid.
  }
  if (sessionId && activeQr && accessUrl) {
    qrUrl = accessUrl;
    qrUrl.searchParams.set('session', sessionId);
    qrUrl.searchParams.set('token', activeQr.token);
  }

  const publish = async () => {
    if (!isInstructor || !sessionId || !accessUrl || busy) return;
    setBusy(true);
    setIssue(null);
    try {
      const result = await apiClient.qr.rotate(sessionId, 120);
      setNow(Date.now());
      setPublished({ sessionId, qr: result });
    } catch (error) {
      setIssue({ sessionId, message: error instanceof Error ? error.message : 'No se pudo generar el QR.' });
    } finally {
      setBusy(false);
    }
  };

  const markAttendance = async () => {
    if (!isLearner || !sessionId || !token || busy) return;
    setBusy(true);
    setIssue(null);
    try {
      const result = await apiClient.attendance.scan({ sesion_id: sessionId, token_qr: token });
      setConfirmation({ sessionId, message: result.mensaje });
      onAttendanceRecorded(sessionId);
    } catch (error) {
      setIssue({ sessionId, message: error instanceof Error ? error.message : 'No se pudo registrar la asistencia.' });
    } finally {
      setBusy(false);
    }
  };

  const confirmed = confirmation?.sessionId === sessionId ? confirmation : null;

  return (
    <section className="mx-auto max-w-3xl space-y-5" aria-labelledby="attendance-qr-title">
      <header>
        <p className="mb-1 text-sm font-semibold text-[#2d8700]">Asistencia en el aula</p>
        <h1 id="attendance-qr-title" className="text-3xl font-extrabold text-[#142B49] sm:text-4xl">
          {isInstructor ? 'Proyector QR' : 'Asistencia por QR'}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {isInstructor
            ? 'Genera el código de tu sesión y proyéctalo para que los aprendices marquen su asistencia.'
            : isLearner
            ? 'Consulta el código publicado por el instructor y registra tu propia asistencia.'
            : 'Consulta el código publicado para una sesión activa.'}
        </p>
      </header>

      <div className="glass-panel space-y-5 rounded-2xl p-5 sm:p-7">
        {link && !isLearner ? (
          <p role="status" className="text-slate-700">Este enlace es para registrar asistencia con una cuenta de aprendiz.</p>
        ) : !connected ? (
          <p role="status" className="text-slate-700">Inicia sesión con una cuenta del servidor para usar el QR de asistencia.</p>
        ) : (
          <>
            {!link && liveSessions.length > 0 && (
              <label className="block space-y-2 text-sm font-semibold">
                <span>{isLearner ? `Clases de la ficha ${ficha}` : 'Sesión de clase'}</span>
                <select className="modern-input w-full" value={sessionId} disabled={busy} onChange={(event) => onSelectSession(event.target.value)}>
                  {liveSessions.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.cohortCode} · {candidate.title} · {candidate.instructor} · {candidate.room}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {session && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="font-semibold text-[#142B49]">{session.title}</p>
                <p className="text-sm text-slate-700">
                  Ficha {session.cohortCode} · {session.instructor} · {session.room} · {session.startTime}–{session.endTime}
                </p>
              </div>
            )}
            {isLearner && !ficha && (
              <div className="space-y-2">
                <p role="status">Agrega tu número oficial de ficha para acceder a las clases de tu grupo.</p>
                <button type="button" onClick={onOpenProfile} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-[#00324d]">
                  Completar mi ficha
                </button>
              </div>
            )}
            {link && linkedClassError && (
              <div className="space-y-2">
                <p role="alert" className="text-rose-800">{linkedClassError}</p>
                <button type="button" onClick={() => setLinkedClassRetry((previous) => previous + 1)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-[#00324d]">
                  Volver a consultar la clase
                </button>
              </div>
            )}
            {link && isLearner && ficha && !session && !linkedClassError && <p role="status">Consultando la clase…</p>}
            {link && session?.status === SessionStatus.COMPLETED && <p role="status">Esta clase ya está cerrada.</p>}
            {!sessionId && (!isLearner || ficha) && (
              <p role="status" className="text-slate-700">
                {isLearner ? `No hay clases activas para la ficha ${ficha}.` : 'No hay sesiones activas.'}
              </p>
            )}
            {isLearner && ficha && !link && (
              <button type="button" onClick={onRefreshSessions} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-[#00324d]">
                Actualizar mis clases
              </button>
            )}
            {isInstructor && sessionId && (
              <div className="space-y-3">
                <label className="block space-y-2 text-sm font-semibold">
                  <span>Dirección del sitio para los celulares</span>
                  <input type="url" className="modern-input w-full" value={originInput} onChange={(event) => setOriginInput(event.target.value)} />
                </label>
                {/^(?:https?:\/\/)(?:localhost|127\.0\.0\.1)(?:[:/]|$)/i.test(originInput) && (
                  <p className="text-sm text-amber-800">
                    Para escanear desde otro dispositivo, introduce la dirección de red o HTTPS donde esté disponible AcadeQR.
                  </p>
                )}
                {!accessUrl && <p role="status" className="text-sm text-amber-800">Ingresa una dirección HTTP o HTTPS válida.</p>}
                <button type="button" onClick={() => void publish()} disabled={busy || !accessUrl} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#00324d] px-4 text-sm font-bold !text-white hover:bg-[#124b69] disabled:opacity-60 cursor-pointer">
                  <QrCode className="size-4" aria-hidden="true" />
                  <span>{busy ? 'Generando…' : activeQr ? 'Generar un QR nuevo' : 'Generar código QR'}</span>
                </button>
              </div>
            )}
            {activeQr && qrUrl && (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white p-4">
                <AttendanceQrImage url={qrUrl.href} />
                <p className="text-sm font-medium text-slate-600">
                  Vence a las {formatsTime.format(expiresAt)} · Quedan {Math.ceil((expiresAt - now) / 1000)} s
                </p>
                {isInstructor && (
                  <a href={qrUrl.href} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center text-sm font-semibold text-[#00324d] underline">
                    Abrir enlace del QR
                  </a>
                )}
              </div>
            )}
            {isInstructor && qr && !activeQr && (
              <p role="status" className="text-sm text-amber-800">El QR venció. Genera uno nuevo para continuar.</p>
            )}
            {qrReadError && <p role="status" className="text-sm text-rose-800">{qrReadError}</p>}
            {sessionId && !activeQr && !link && !isInstructor && !qrReadError && (
              <p role="status" className="text-slate-700">Esperando un QR vigente del instructor.</p>
            )}
            {isLearner && token && !confirmed && (
              <button type="button" onClick={() => void markAttendance()} disabled={busy} className="min-h-11 rounded-lg bg-[#00324d] px-4 text-sm font-bold text-white hover:bg-[#124b69] disabled:opacity-60">
                {busy ? 'Registrando…' : 'Marcar mi asistencia'}
              </button>
            )}
            {issue && issue.sessionId === sessionId && (
              <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{issue.message}</p>
            )}
            {confirmed && (
              <p role="status" className="flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
                <CheckCircle2 className="size-5" aria-hidden="true" />{confirmed.message}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
