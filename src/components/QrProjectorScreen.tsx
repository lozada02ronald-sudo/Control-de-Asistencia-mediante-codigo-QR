import React, { useEffect, useState } from 'react';
import {
  RefreshCw,
  Pause,
  Play,
  Copy,
  Check,
  Maximize2,
  Minimize2,
  MapPin,
  Clock,
  ScanLine,
  Radio,
  Globe,
  FileCode2,
  Download,
  Palette,
  QrCode,
  ShieldCheck,
  AlertTriangle,
  XCircle,
} from 'lucide-react';
import {
  ClassSession,
  ScanEventLog,
  SessionStatus,
} from '../types/attendance';
import { QrMatrix } from './QrMatrix';
import { SessionStatusBadge } from './StatusBadge';

type QrStyle = 'rounded' | 'dots' | 'gapped' | 'square';

interface QrProjectorScreenProps {
  sessions: ClassSession[];
  activeSession: ClassSession;
  onSelectSession: (sessionId: string) => void;
  currentToken: string;
  secondsRemaining: number;
  rotationInterval: number;
  isPaused: boolean;
  onTogglePause: () => void;
  onRotateNow: () => void;
  onChangeInterval: (seconds: number) => void;
  onUpdateSessionSettings: (
    sessionId: string,
    updates: Partial<Pick<ClassSession, 'geofenceRadiusMeters' | 'gracePeriodMinutes' | 'status'>>
  ) => void;
  scanLogs: ScanEventLog[];
  onSimulateScan: (mode: 'VALID' | 'LATE' | 'OUT_OF_BOUNDS') => void;
  onOpenScanner: () => void;
}

const COLOR_PRESETS = [
  { name: 'Esmeralda', fg: '#065f46', grad: '#0891b2' },
  { name: 'Cobalto', fg: '#1e3a8a', grad: '#0284c7' },
  { name: 'Índigo', fg: '#312e81', grad: '#7c3aed' },
  { name: 'Negro', fg: '#0f172a', grad: '' },
];

export const QrProjectorScreen: React.FC<QrProjectorScreenProps> = ({
  sessions,
  activeSession,
  onSelectSession,
  currentToken,
  secondsRemaining,
  rotationInterval,
  isPaused,
  onTogglePause,
  onRotateNow,
  onChangeInterval,
  onUpdateSessionSettings,
  scanLogs,
  onSimulateScan,
  onOpenScanner,
}) => {
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [payloadMode, setPayloadMode] = useState<'URL' | 'JSON'>('URL');

  // QR Appearance State (clean, unobstructed QR by default for reliable scanning)
  const [qrStyle, setQrStyle] = useState<QrStyle>('square');
  const [fgColor, setFgColor] = useState('#0f172a');
  const [gradientColor, setGradientColor] = useState('');
  const [badgeText, setBadgeText] = useState('');
  const [pythonQrImage, setPythonQrImage] = useState<string | null>(null);
  const [pythonLoading, setPythonLoading] = useState(false);
  const [pythonEngineActive, setPythonEngineActive] = useState(false);

  const progressRatio = Math.max(0, Math.min(1, secondsRemaining / rotationInterval));
  const ringRadius = 24;
  const circumference = 2 * Math.PI * ringRadius;
  const strokeDashoffset = circumference * (1 - progressRatio);

  const defaultOrigin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const [mobileBaseUrl, setMobileBaseUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('acadeqr_mobile_origin') || defaultOrigin;
    } catch {
      return defaultOrigin;
    }
  });

  const cleanBaseUrl = (mobileBaseUrl.trim() || defaultOrigin).replace(/\/+$/, '');
  const isLocalhostOrigin =
    cleanBaseUrl.includes('localhost') || cleanBaseUrl.includes('127.0.0.1');

  const qrUrlPayload = `${cleanBaseUrl}/?session=${encodeURIComponent(
    activeSession.id
  )}&token=${encodeURIComponent(currentToken)}&cohort=${encodeURIComponent(
    activeSession.cohortCode
  )}`;

  const qrJsonPayload = JSON.stringify({
    v: 1,
    sessionId: activeSession.id,
    cohort: activeSession.cohortCode,
    token: currentToken,
    room: activeSession.room,
  });

  const qrPayload = payloadMode === 'URL' ? qrUrlPayload : qrJsonPayload;

  // Fetch QR PNG from backend when available, with automatic local SVG fallback
  useEffect(() => {
    const controller = new AbortController();
    setPythonLoading(true);

    fetch('/api/qr/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        data: qrPayload,
        style: qrStyle,
        fg_color: fgColor,
        bg_color: '#ffffff',
        gradient_color: gradientColor || null,
        badge_text: badgeText.trim() || null,
        size: 420,
      }),
    })
      .then((res) => {
        if (!res.ok) throw new Error('QR API error');
        return res.json();
      })
      .then((data) => {
        if (data?.image_base64) {
          setPythonQrImage(data.image_base64);
          setPythonEngineActive(true);
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setPythonEngineActive(false);
          setPythonQrImage(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setPythonLoading(false);
        }
      });

    return () => controller.abort();
  }, [qrPayload, qrStyle, fgColor, gradientColor, badgeText]);

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(currentToken);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadQr = () => {
    if (!pythonQrImage) return;
    const link = document.createElement('a');
    link.href = pythonQrImage;
    link.download = `qr_${activeSession.cohortCode.toLowerCase()}_${currentToken}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const sessionLogs = scanLogs.filter((l) => l.sessionId === activeSession.id);

  if (isFullscreen) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-50 text-slate-900 flex flex-col items-center justify-between p-6 sm:p-10">
        <div className="w-full max-w-4xl flex items-center justify-between border-b border-slate-200 pb-5">
          <div>
            <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider">
              {activeSession.cohortCode} · {activeSession.room} · {activeSession.instructor}
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 mt-1">
              {activeSession.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setIsFullscreen(false)}
            className="h-11 px-4 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer shadow-sm"
          >
            <Minimize2 className="w-4 h-4" aria-hidden="true" />
            <span>Salir de Pantalla Completa</span>
          </button>
        </div>

        <div className="flex flex-col items-center my-auto">
          <div className="p-6 rounded-3xl bg-white shadow-xl border border-slate-200">
            {pythonQrImage ? (
              <img
                src={pythonQrImage}
                alt={`QR dinámico ${currentToken}`}
                className="w-[320px] h-[320px] object-contain rounded-xl"
              />
            ) : (
              <QrMatrix value={qrPayload} size={320} />
            )}
          </div>
          <div className="mt-6 flex items-center gap-4">
            <span className="font-mono-tabular text-2xl font-bold tracking-wider text-slate-900">
              {currentToken}
            </span>
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3.5 py-1 text-xs font-mono-tabular font-bold text-emerald-800">
              Actualiza en {String(secondsRemaining).padStart(2, '0')}s
            </span>
          </div>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 text-center">
          Escanea con la cámara de tu teléfono o desde el escáner dentro de {activeSession.geofenceRadiusMeters} m de {activeSession.room}.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Session Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#2d8700] uppercase tracking-wider mb-1">
            Control de Asistencia en Aula · SENA
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#00324d]">
            Proyector de Código QR
          </h1>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <select
            aria-label="Seleccionar sesión activa"
            value={activeSession.id}
            onChange={(e) => onSelectSession(e.target.value)}
            className="h-11 px-3.5 rounded-xl bg-white border border-slate-300 text-slate-900 text-sm font-semibold min-w-[260px] shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.cohortCode} — {s.title}
              </option>
            ))}
          </select>

          {activeSession.status !== SessionStatus.LIVE && (
            <button
              type="button"
              onClick={() =>
                onUpdateSessionSettings(activeSession.id, { status: SessionStatus.LIVE })
              }
              className="h-11 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs"
            >
              <Radio className="w-4 h-4" aria-hidden="true" />
              <span>Activar en Vivo</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Two-Column Projector Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: QR Token Display Card */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-3xl shadow-md overflow-hidden">
          <div className="bg-gradient-to-r from-[#002336] via-[#00324d] to-[#236900] px-6 sm:px-8 py-5 text-white flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-emerald-100 mb-1">
                <span className="font-mono-tabular font-bold px-2 py-0.5 rounded bg-white/15 border border-white/20 text-white">
                  {activeSession.cohortCode}
                </span>
                <span aria-hidden="true">·</span>
                <span>{activeSession.room}</span>
                <span aria-hidden="true">·</span>
                <span>{activeSession.instructor}</span>
              </div>
              <h2 className="text-xl font-extrabold text-white">{activeSession.title}</h2>
            </div>

            <div className="flex items-center gap-2.5">
              <SessionStatusBadge status={activeSession.status} />
              <button
                type="button"
                onClick={() => setIsFullscreen(true)}
                title="Pantalla completa"
                aria-label="Pantalla completa en aula"
                className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Center QR Display */}
          <div className="p-6 sm:p-8 flex flex-col items-center">
            {/* Format + Service Status */}
            <div className="w-full flex flex-wrap items-center justify-between gap-2 mb-5">
              <div className="inline-flex rounded-xl bg-slate-100 border border-slate-200 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setPayloadMode('URL')}
                  className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer ${
                    payloadMode === 'URL'
                      ? 'bg-[#39a900] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Enlace directo</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPayloadMode('JSON')}
                  className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer ${
                    payloadMode === 'JSON'
                      ? 'bg-[#39a900] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>Formato JSON</span>
                </button>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border ${
                  pythonEngineActive
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                {pythonLoading
                  ? 'Actualizando QR...'
                  : pythonEngineActive
                  ? 'Servicio QR activo'
                  : 'Generación local'}
              </span>
            </div>

            <div className="relative p-5 rounded-2xl bg-white border-2 border-slate-200 shadow-sm">
              {pythonQrImage ? (
                <img
                  src={pythonQrImage}
                  alt={`QR dinámico ${currentToken}`}
                  className="w-[250px] h-[250px] object-contain rounded-lg"
                />
              ) : (
                <QrMatrix value={qrPayload} size={250} />
              )}
            </div>

            {/* Token Readout + Dynamic Countdown Ring */}
            <div className="mt-6 w-full max-w-md rounded-xl bg-slate-50 border border-slate-200 px-4 py-3.5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Código de sesión vigente
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="font-mono-tabular text-lg font-bold text-slate-900 truncate">
                    {currentToken}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyToken}
                    aria-label="Copiar token activo"
                    className="w-8 h-8 rounded-lg hover:bg-slate-200 text-slate-600 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                  >
                    {copied ? (
                      <Check className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div className="relative w-13 h-13 flex items-center justify-center shrink-0">
                <svg className="w-13 h-13 -rotate-90" viewBox="0 0 60 60">
                  <circle
                    cx="30"
                    cy="30"
                    r={ringRadius}
                    fill="none"
                    stroke="#e2e8f0"
                    strokeWidth="4.5"
                  />
                  <circle
                    cx="30"
                    cy="30"
                    r={ringRadius}
                    fill="none"
                    stroke={secondsRemaining <= 5 ? '#d97706' : '#16a34a'}
                    strokeWidth="4.5"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeDashoffset}
                    className="transition-all duration-300"
                  />
                </svg>
                <span className="absolute font-mono-tabular text-xs font-bold text-slate-900">
                  {secondsRemaining}s
                </span>
              </div>
            </div>

            {/* Rotation & Download Controls */}
            <div className="mt-4 w-full max-w-md flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                {[15, 20, 30].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => onChangeInterval(sec)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono-tabular font-semibold cursor-pointer transition-colors ${
                      rotationInterval === sec
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {sec}s
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onTogglePause}
                  className="h-9 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  <span>{isPaused ? 'Reanudar' : 'Pausar'}</span>
                </button>

                <button
                  type="button"
                  onClick={onRotateNow}
                  className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Rotar</span>
                </button>

                {pythonQrImage && (
                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    title="Descargar imagen QR"
                    className="h-9 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PNG</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Right: Appearance + Rules + Live Feed */}
        <aside className="lg:col-span-5 space-y-5">
          {/* QR Appearance Panel */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
              <Palette className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-bold text-[#142b49]">
                Apariencia del código QR
              </h3>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-2">
                Estilo de módulos
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { id: 'square', label: 'Clásico' },
                    { id: 'rounded', label: 'Redondeado' },
                    { id: 'dots', label: 'Puntos' },
                    { id: 'gapped', label: 'Mosaico' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setQrStyle(st.id)}
                    className={`h-9 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                      qrStyle === st.id
                        ? 'bg-blue-50 border-blue-600 text-blue-800'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-2">
                Color
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {COLOR_PRESETS.map((preset) => {
                  const active = fgColor === preset.fg && gradientColor === preset.grad;
                  return (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => {
                        setFgColor(preset.fg);
                        setGradientColor(preset.grad);
                      }}
                      className={`h-9 px-2.5 rounded-lg text-xs font-semibold border flex items-center gap-2 transition-all cursor-pointer ${
                        active
                          ? 'bg-blue-50 border-blue-600 text-blue-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full shrink-0 border border-black/10"
                        style={{ backgroundColor: preset.fg }}
                      />
                      <span className="truncate">{preset.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="qr-badge-input"
                  className="block text-xs font-semibold text-slate-600 mb-1.5"
                >
                  Etiqueta central (opcional)
                </label>
                <input
                  id="qr-badge-input"
                  type="text"
                  maxLength={8}
                  value={badgeText}
                  onChange={(e) => setBadgeText(e.target.value)}
                  placeholder="Sin etiqueta"
                  className="h-10 px-3 rounded-lg bg-white border border-slate-300 text-slate-900 w-full text-xs font-mono-tabular uppercase focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="qr-color-picker"
                  className="block text-xs font-semibold text-slate-600 mb-1.5"
                >
                  Color personalizado
                </label>
                <div className="flex items-center gap-2 h-10 px-3 rounded-lg bg-white border border-slate-300">
                  <input
                    id="qr-color-picker"
                    type="color"
                    value={fgColor}
                    onChange={(e) => {
                      setFgColor(e.target.value);
                      setGradientColor('');
                    }}
                    aria-label="Color principal del QR"
                    className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                  />
                  <span className="font-mono-tabular text-xs text-slate-700 uppercase">
                    {fgColor}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Geofence & Scanner Link */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#142b49]">
              Parámetros de la clase
            </h3>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="projector-geofence"
                  className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-1.5"
                >
                  <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Radio de geocerca</span>
                </label>
                <select
                  id="projector-geofence"
                  value={activeSession.geofenceRadiusMeters}
                  onChange={(e) =>
                    onUpdateSessionSettings(activeSession.id, {
                      geofenceRadiusMeters: Number(e.target.value),
                    })
                  }
                  className="h-10 px-3 rounded-lg bg-white border border-slate-300 text-slate-900 w-full text-xs font-mono-tabular font-semibold"
                >
                  <option value={25}>25 metros</option>
                  <option value={40}>40 metros</option>
                  <option value={50}>50 metros</option>
                  <option value={100}>100 metros</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="projector-grace"
                  className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-1.5"
                >
                  <Clock className="w-3.5 h-3.5 text-amber-600" />
                  <span>Margen de gracia</span>
                </label>
                <select
                  id="projector-grace"
                  value={activeSession.gracePeriodMinutes}
                  onChange={(e) =>
                    onUpdateSessionSettings(activeSession.id, {
                      gracePeriodMinutes: Number(e.target.value),
                    })
                  }
                  className="h-10 px-3 rounded-lg bg-white border border-slate-300 text-slate-900 w-full text-xs font-mono-tabular font-semibold"
                >
                  <option value={5}>5 minutos</option>
                  <option value={10}>10 minutos</option>
                  <option value={15}>15 minutos</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenScanner}
              className="w-full h-11 rounded-xl bg-[#39a900] hover:bg-[#2d8700] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
            >
              <ScanLine className="w-4 h-4" />
              <span>Abrir escáner de cámara</span>
            </button>

            <div className="pt-3 border-t border-slate-200 space-y-1.5">
              <label
                htmlFor="mobile-base-url"
                className="block text-xs font-semibold text-slate-600"
              >
                Dirección base del enlace QR (para celulares en la misma red)
              </label>
              <div className="flex gap-2">
                <input
                  id="mobile-base-url"
                  type="url"
                  value={mobileBaseUrl}
                  onChange={(e) => {
                    setMobileBaseUrl(e.target.value);
                    try {
                      localStorage.setItem('acadeqr_mobile_origin', e.target.value);
                    } catch {
                      // ignore
                    }
                  }}
                  placeholder="http://192.168.x.x:3000"
                  className="h-9 px-3 rounded-lg bg-white border border-slate-300 text-slate-900 flex-1 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <a
                  href={qrUrlPayload}
                  className="h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-semibold inline-flex items-center shrink-0"
                >
                  Probar QR
                </a>
              </div>
              {isLocalhostOrigin && (
                <p className="text-[11px] text-amber-700">
                  Estás usando <code>localhost</code>. Para escanear desde un celular, cambia <code>localhost</code> por la IP de tu PC en Wi-Fi (ej. <code>http://192.168.8.211:3000</code>).
                </p>
              )}
            </div>
          </div>

          {/* Live Check-In Feed */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-[#142b49]">Registros recientes</h3>
              <span className="text-xs font-mono-tabular text-slate-500">
                {sessionLogs.length} eventos
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5 mb-4">
              <button
                type="button"
                onClick={() => onSimulateScan('VALID')}
                className="h-8 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-semibold cursor-pointer"
              >
                + Simular presente
              </button>
              <button
                type="button"
                onClick={() => onSimulateScan('LATE')}
                className="h-8 px-3 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-semibold cursor-pointer"
              >
                + Simular tardanza
              </button>
              <button
                type="button"
                onClick={() => onSimulateScan('OUT_OF_BOUNDS')}
                className="h-8 px-3 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 text-xs font-semibold cursor-pointer"
              >
                + Fuera de rango
              </button>
            </div>

            {sessionLogs.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Esperando lecturas de aprendices en aula...
              </p>
            ) : (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {sessionLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {log.outcome === 'VERIFIED' && (
                        <ShieldCheck className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                      )}
                      {log.outcome === 'LATE' && (
                        <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                      )}
                      {log.outcome === 'DENIED' && (
                        <XCircle className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {log.learnerName}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">{log.reason}</div>
                        <div className="text-[10px] font-mono-tabular text-slate-500 mt-0.5">
                          {log.nationalId} · {log.distanceMeters}m GPS
                        </div>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono-tabular text-slate-500 shrink-0">
                      {log.timestamp}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
