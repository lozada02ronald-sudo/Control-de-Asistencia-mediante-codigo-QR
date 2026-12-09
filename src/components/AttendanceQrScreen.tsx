import { useEffect, useState } from 'react';
import { CheckCircle2, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { ApiError, apiClient } from '../services/apiClient';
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
  sessions, selectedSessionId, onSelectSession, role, connected, link, onAttendanceRecorded,
}: AttendanceQrScreenProps) {
  const isInstructor = role === 'INSTRUCTOR' && !link;
  const isLearner = role === 'APRENDIZ';
  const liveSessions = sessions.filter((session) => session.status === SessionStatus.LIVE);
  const session = link
    ? sessions.find((candidate) => candidate.id === link.sessionId)
    : liveSessions.find((candidate) => candidate.id === selectedSessionId) ?? liveSessions[0];
  const sessionId = link?.sessionId ?? session?.id;

  const [published, setPublished] = useState<{ sessionId: string; qr: PublishedQr } | null>(null);
  const [issue, setIssue] = useState<{ sessionId?: string; message: string } | null>(null);
  const [confirmation, setConfirmation] = useState<{ sessionId: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [originInput, setOriginInput] = useState(window.location.origin);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!connected || !sessionId || link || busy) return;
    let disposed = false;
    let timer: number | undefined;

    async function loadCode(id: string) {
      try {
        const result = await apiClient.qr.active(id);
        if (!disposed) setPublished(result.qr ? { sessionId: id, qr: result.qr } : null);
      } catch (error) {
        if (!disposed && error instanceof ApiError && error.status === 404) {
          setPublished((previous) => previous?.sessionId === id ? null : previous);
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
  const token = link?.token ?? activeQr?.token;
  let qrUrl: URL | undefined;
  if (sessionId && activeQr) {
    try {
      qrUrl = new URL('/', isInstructor ? originInput.trim() : window.location.origin);
      if (!['http:', 'https:'].includes(qrUrl.protocol)) qrUrl = undefined;
      qrUrl?.searchParams.set('session', sessionId);
      qrUrl?.searchParams.set('token', activeQr.token);
    } catch {
      qrUrl = undefined;
    }
  }

  const publish = async () => {
    if (!isInstructor || !sessionId || busy) return;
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
                <span>Sesión de clase</span>
                <select className="modern-input w-full" value={sessionId} disabled={busy} onChange={(event) => onSelectSession(event.target.value)}>
                  {liveSessions.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>{candidate.title} · {candidate.room}</option>
                  ))}
                </select>
              </label>
            )}
            {link && session && <p className="font-semibold">{session.title} · {session.room}</p>}
            {!sessionId && <p role="status" className="text-slate-700">No hay sesiones activas.</p>}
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
                <button type="button" onClick={() => void publish()} disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#00324d] px-4 text-sm font-bold !text-white hover:bg-[#124b69] disabled:opacity-60 cursor-pointer">
                  <QrCode className="size-4" aria-hidden="true" />
                  <span>{busy ? 'Generando…' : activeQr ? 'Generar un QR nuevo' : 'Generar código QR'}</span>
                </button>
              </div>
            )}
            {activeQr && qrUrl && (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white p-4">
                <AttendanceQrImage url={qrUrl.href} />
                <p className="text-sm font-medium text-slate-600">Vence a las {formatsTime.format(expiresAt)}</p>
              </div>
            )}
            {isInstructor && activeQr && !qrUrl && <p role="status">Escribe una dirección HTTP o HTTPS válida para mostrar el QR.</p>}
            {sessionId && !activeQr && !link && !isInstructor && (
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
