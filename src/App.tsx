import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  apiClient,
  getStoredJwtToken,
  mapApiSessionToClassSession,
  setStoredJwtToken,
  type ApiUser,
} from './services/apiClient';
import {
  clearAuthCookies,
  getUserAvatar,
  persistAuthCookies,
  readAuthSessionCookie,
} from './utils/profileStorage';
import {
  AdminSystemConfig,
  AppScreen,
  AttendanceStatus,
  CheckInMethod,
  ClassSession,
  Learner,
  ScanEventLog,
  SessionStatus,
} from './types/attendance';
import {
  INITIAL_SCAN_LOGS,
  INITIAL_SESSIONS,
  downloadAttendanceCsv,
  formatDateNow,
  formatTimeNow,
  playFeedbackTone,
} from './data/mockInstitution';
import { LandingPage } from './components/LandingPage';
import { PageSkeleton } from './components/PageSkeleton';
import { AuthPortalScreen, AuthUserSession } from './components/AuthPortalScreen';
import { AdminWorkspace } from './components/AdminWorkspace';
import { LearnerProfileScreen } from './components/LearnerProfileScreen';
import { AttendanceQrScreen, type AttendanceLink } from './components/AttendanceQrScreen';
import { CampusHome, CampusBrand } from './components/CampusHome';
import { Building2, ClipboardList, Download, GraduationCap, House, IdCard, LayoutDashboard, LogOut, PanelsTopLeft, QrCode, ShieldCheck, UserRound } from 'lucide-react';

const OverviewScreen = lazy(() =>
  import('./components/OverviewScreen').then((m) => ({ default: m.OverviewScreen })),
);
const RosterScreen = lazy(() =>
  import('./components/RosterScreen').then((m) => ({ default: m.RosterScreen })),
);
const AdminScreen = lazy(() =>
  import('./components/AdminScreen').then((m) => ({ default: m.AdminScreen })),
);
const LearnerAttendanceScreen = lazy(() =>
  import('./components/LearnerAttendanceScreen').then((m) => ({
    default: m.LearnerAttendanceScreen,
  })),
);
const StudentIdCardScreen = lazy(() =>
  import('./components/StudentIdCardScreen').then((m) => ({
    default: m.StudentIdCardScreen,
  })),
);
const ModulesAndAiScreen = lazy(() =>
  import('./components/ModulesAndAiScreen').then((m) => ({
    default: m.ModulesAndAiScreen,
  })),
);

const STORAGE_KEY = 'acadeqr_sessions_v4';
const SCAN_LOGS_STORAGE_KEY = 'acadeqr_scan_logs_v1';
const ADMIN_CONFIG_STORAGE_KEY = 'acadeqr_admin_config_v1';
const PUBLIC_AUTH_KEY = 'acadeqr_public_auth_v1';
const ADMIN_AUTH_KEY = 'acadeqr_admin_auth_v1';

const DEFAULT_ADMIN_CONFIG: AdminSystemConfig = {
  institutionName: 'SERVICIO NACIONAL DE APRENDIZAJE — SENA',
  cryptoAlgorithm: 'HMAC-SHA256 (FIPS-180-4)',
  defaultTtlSeconds: 20,
  maxGeofenceMeters: 60,
  strictGeofenceEnforced: true,
  hmacSecretKeyMasked: '••••••••••••••••••••••••••••••••9F4C',
  allowManualOverride: true,
  tamperProtectionActive: true,
};

interface ToastNotice {
  id: string;
  message: string;
  type?: 'default' | 'error';
}

interface ConfirmPrompt {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}

export default function App() {
  const [sessions, setSessions] = useState<ClassSession[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ClassSession[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Fallback
    }
    return INITIAL_SESSIONS;
  });

  const [scanLogs, setScanLogs] = useState<ScanEventLog[]>(() => {
    try {
      const raw = localStorage.getItem(SCAN_LOGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ScanEventLog[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Fallback
    }
    return INITIAL_SCAN_LOGS;
  });

  const [adminConfig, setAdminConfig] = useState<AdminSystemConfig>(() => {
    try {
      const raw = localStorage.getItem(ADMIN_CONFIG_STORAGE_KEY);
      if (raw) {
        return { ...DEFAULT_ADMIN_CONFIG, ...(JSON.parse(raw) as Partial<AdminSystemConfig>) };
      }
    } catch {
      // Fallback
    }
    return DEFAULT_ADMIN_CONFIG;
  });

  const portalType: 'public' | 'admin' =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')
      ? 'admin'
      : 'public';

  const authStorageKey = portalType === 'admin' ? ADMIN_AUTH_KEY : PUBLIC_AUTH_KEY;

  const [currentUser, setCurrentUser] = useState<AuthUserSession | null>(() => {
    try {
      const raw = localStorage.getItem(authStorageKey);
      const parsed = raw ? JSON.parse(raw) : readAuthSessionCookie();
      if (parsed && typeof parsed === 'object') {
        const name = parsed.name || parsed.fullName || parsed.nombre || parsed.email?.split('@')[0] || 'Usuario';
        const role = (parsed.role === 'ADMIN' || parsed.role === 'INSTRUCTOR') ? parsed.role : 'APRENDIZ';
        const id = parsed.id || 'usr-default';
        const email = parsed.email || 'usuario@soy.sena.edu.co';
        return {
          ...parsed,
          id,
          name,
          email,
          role,
          avatarUrl: parsed.avatarUrl ?? getUserAvatar(email) ?? getUserAvatar(id),
        } as AuthUserSession;
      }
    } catch {
      // Fallback
    }
    return null;
  });

  const [confirmPrompt, setConfirmPrompt] = useState<ConfirmPrompt | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement | null>(null);
  const isPublicAccessPage =
    portalType === 'public' &&
    typeof window !== 'undefined' &&
    /^\/acceso\/?$/.test(window.location.pathname);
  const [activeScreen, setActiveScreen] = useState<AppScreen>(() => {
    if (portalType === 'admin') return 'admin';
    if (!isPublicAccessPage) return 'landing';
    if (getStoredJwtToken() && currentUser?.role === 'INSTRUCTOR') return 'overview';
    if (getStoredJwtToken() && currentUser?.role === 'APRENDIZ') return 'scanner';
    return 'acceso';
  });
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () => sessions[0]?.id ?? 'ses-2841'
  );
  const [attendanceLink, setAttendanceLink] = useState<AttendanceLink | null>(null);
  const [verifiedAdmin, setVerifiedAdmin] = useState<{ id: string; token: string } | null>(null);
  const userId = currentUser?.id;
  const userFicha = currentUser?.ficha;
  const serverToken = getStoredJwtToken();
  const isPrivatePortal = portalType === 'admin';
  const isAdmin = isPrivatePortal && currentUser?.role === 'ADMIN' &&
    verifiedAdmin?.id === currentUser.id && verifiedAdmin.token === serverToken;

  useEffect(() => {
    window.scrollTo(0, 0);
    const titles: Record<AppScreen, string> = {
      landing: 'Portal Institucional | AcadeQR SENA',
      acceso: 'Ingreso y Registro | AcadeQR SENA',
      overview: 'Monitoreo de Fichas | AcadeQR SENA',
      projector: 'Proyector de Código QR | AcadeQR SENA',
      scanner: 'Asistencia por QR | AcadeQR SENA',
      roster: 'Bitácora de Asistencia | AcadeQR SENA',
      admin: 'Portal privado | AcadeQR',
      'admin-settings': 'Configuración | AcadeQR',
      'my-attendance': 'Mis Asistencias | AcadeQR SENA',
      'student-card': 'Carné Digital con QR | AcadeQR SENA',
      'my-profile': 'Mi perfil | AcadeQR SENA',
      modules: 'Gestión Académica | AcadeQR SENA',
    };
    document.title = titles[activeScreen] || 'AcadeQR · Control de Asistencia SENA';
  }, [activeScreen]);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [pythonOnline, setPythonOnline] = useState(false);
  const [sessionRefresh, setSessionRefresh] = useState(0);

  const showToast = (message: string, type: 'default' | 'error' = 'default') => {
    const id = `toast-${Date.now()}`;
    setToast({ id, message, type });
    window.setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 3600);
  };

  // Check Python FastAPI health and hydrate live session + courses when authenticated
  useEffect(() => {
    let cancelled = false;
    apiClient
      .health()
      .then(async (data) => {
        if (cancelled) return;
        if (data?.status === 'online' || data?.status === 'ok') {
          setPythonOnline(true);
          if (!serverToken) return;
          try {
            const me = await apiClient.auth.me();
            if (!cancelled && me?.usuario) {
              setVerifiedAdmin(me.usuario.rol === 'ADMIN' ? { id: me.usuario.id, token: serverToken } : null);
              if (portalType === 'admin' && me.usuario.rol !== 'ADMIN') {
                setCurrentUser(null);
                return;
              }
              setCurrentUser((prev) => ({
                id: me.usuario.id,
                name: me.usuario.nombre,
                email: me.usuario.email,
                nationalId: me.usuario.documento ?? prev?.nationalId,
                ficha: me.usuario.ficha ?? undefined,
                role: me.usuario.rol,
                programName: me.usuario.programa ?? prev?.programName,
                campus: me.usuario.sede ?? prev?.campus,
                companyName: prev?.companyName,
              }));
              if (isPublicAccessPage && me.usuario.rol !== 'ADMIN') {
                const screen = me.usuario.rol === 'INSTRUCTOR' ? 'overview' : 'scanner';
                setActiveScreen((previous) => previous === 'acceso' ? screen : previous);
              }
            }
          } catch (error) {
            if (!cancelled && error instanceof ApiError && [401, 403].includes(error.status)) {
              setStoredJwtToken(null);
              clearAuthCookies();
              try {
                localStorage.removeItem(authStorageKey);
              } catch {
                // Browser storage can be unavailable.
              }
              setVerifiedAdmin(null);
              setCurrentUser(null);
              if (isPublicAccessPage) setActiveScreen('acceso');
            }
            return;
          }
          try {
            const res = await apiClient.sessions.list();
            if (!cancelled && Array.isArray(res?.sesiones)) {
              const detailed = await Promise.all(
                res.sesiones.map(async (s) => {
                  try {
                    const detail = await apiClient.sessions.detail(s.id);
                    return mapApiSessionToClassSession(s, detail.asistencias, detail.aprendices);
                  } catch {
                    return mapApiSessionToClassSession(s);
                  }
                })
              );
              if (!cancelled) {
                setSessions(detailed);
                setActiveSessionId((cur) =>
                  detailed.some((d) => d.id === cur) ? cur : detailed[0]?.id ?? ''
                );
              }
            }
          } catch {
            // Session list failures do not invalidate the authenticated account.
          }
        }
      })
      .catch(() => {
        if (!cancelled) setPythonOnline(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authStorageKey, isPublicAccessPage, portalType, serverToken, sessionRefresh, userFicha, userId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    } catch {
      // Storage quota
    }
  }, [sessions]);

  useEffect(() => {
    try {
      localStorage.setItem(SCAN_LOGS_STORAGE_KEY, JSON.stringify(scanLogs));
    } catch {
      // Storage quota
    }
  }, [scanLogs]);

  useEffect(() => {
    try {
      localStorage.setItem(ADMIN_CONFIG_STORAGE_KEY, JSON.stringify(adminConfig));
    } catch {
      // Storage quota
    }
  }, [adminConfig]);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (confirmPrompt && !dialog.open) {
      dialog.showModal();
    } else if (!confirmPrompt && dialog.open) {
      dialog.close();
    }
  }, [confirmPrompt]);

  // Detector de parámetros URL generados por el código QR para escaneo externo móvil
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const sessionParam = params.get('session');
      const tokenParam = params.get('token');

      if (portalType === 'public' && sessionParam && tokenParam?.trim()) {
        setAttendanceLink({ sessionId: sessionParam, token: tokenParam.trim() });
        setActiveSessionId(sessionParam);
        setActiveScreen('scanner');
      }
    } catch {
      // URL parsing fallback
    }
  }, []);

  const activeSession = useMemo(() => {
    const available = currentUser?.role === 'INSTRUCTOR' && serverToken
      ? sessions.filter((session) => session.instructorId === currentUser.id)
      : sessions;
    return available.find((session) => session.id === activeSessionId) ?? available[0];
  }, [sessions, activeSessionId, currentUser, serverToken]);

  const handleCreateSession = async (newSession: ClassSession) => {
    if (!serverToken && import.meta.env.VITE_REQUIRE_SERVER_ACCOUNTS !== 'false') {
      showToast('Inicia sesión con tu cuenta institucional para crear una sesión con QR.', 'error');
      return false;
    }
    let session = newSession;
    if (serverToken) {
      try {
        const result = await apiClient.sessions.create({
          codigo_cohorte: newSession.cohortCode,
          nombre: newSession.title,
          departamento: newSession.department,
          sede: newSession.campus,
          aula: newSession.room,
          hora_inicio: newSession.startTime.slice(0, 5) + ':00',
          hora_fin: newSession.endTime.slice(0, 5) + ':00',
          geocerca_metros: newSession.geofenceRadiusMeters,
          gracia_minutos: newSession.gracePeriodMinutes,
        });
        session = { ...newSession, id: result.sesion_id, instructorId: currentUser?.id, instructor: currentUser?.name ?? newSession.instructor, learners: [], records: [] };
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'No se pudo crear la sesión.', 'error');
        return false;
      }
    }
    setSessions((previous) => [session, ...previous]);
    setActiveSessionId(session.id);
    setActiveScreen('projector');
    playFeedbackTone(true);
    showToast('Sesión creada.');
    return true;
  };

  const handleUpdateSessionSettings = (
    sessionId: string,
    updates: Partial<Pick<ClassSession, 'geofenceRadiusMeters' | 'gracePeriodMinutes' | 'status'>>
  ) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, ...updates } : s))
    );
    if (pythonOnline && getStoredJwtToken()) {
      apiClient.sessions
        .update(sessionId, {
          geocerca_metros: updates.geofenceRadiusMeters,
          gracia_minutos: updates.gracePeriodMinutes,
          activa:
            updates.status !== undefined
              ? updates.status === SessionStatus.LIVE
              : undefined,
        })
        .catch(() => {
          // Local state updated
        });
    }
    showToast('Parámetros de aula actualizados');
  };

  const handleUpdateAdminConfig = (
    updater: AdminSystemConfig | ((prev: AdminSystemConfig) => AdminSystemConfig)
  ) => {
    setAdminConfig(updater);
    showToast('Políticas de seguridad actualizadas');
  };

  const executeResetDemoData = () => {
    setSessions(INITIAL_SESSIONS);
    setScanLogs(INITIAL_SCAN_LOGS);
    setAdminConfig(DEFAULT_ADMIN_CONFIG);
    setActiveSessionId(INITIAL_SESSIONS[0].id);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(INITIAL_SESSIONS));
      localStorage.setItem(SCAN_LOGS_STORAGE_KEY, JSON.stringify(INITIAL_SCAN_LOGS));
      localStorage.setItem(ADMIN_CONFIG_STORAGE_KEY, JSON.stringify(DEFAULT_ADMIN_CONFIG));
    } catch {
      // ignore
    }
    playFeedbackTone(true);
    showToast('Datos institucionales restablecidos');
  };

  const handleResetDemoData = () => {
    setConfirmPrompt({
      title: '¿Restablecer datos institucionales?',
      description:
        'Se restaurarán las sesiones, asistencias, logs de auditoría y configuración de seguridad a sus valores iniciales.',
      confirmLabel: 'Sí, restablecer',
      onConfirm: executeResetDemoData,
    });
  };

  const handleSetLearnerStatus = (
    sessionId: string,
    learnerId: string,
    status: AttendanceStatus
  ) => {
    const timeStr = formatTimeNow();
    setSessions((prev) =>
      prev.map((session) => {
        if (session.id !== sessionId) return session;
        const updatedRecords = session.records.map((rec) => {
          if (rec.learnerId !== learnerId) return rec;
          if (status === AttendanceStatus.ABSENT) {
            return {
              ...rec,
              status: AttendanceStatus.ABSENT,
              checkedInAt: null,
              checkedInDate: null,
              method: CheckInMethod.NONE,
              distanceMeters: null,
              tokenSignature: null,
            };
          }
          return {
            ...rec,
            status,
            checkedInAt: rec.checkedInAt ?? timeStr,
            checkedInDate: rec.checkedInDate ?? formatDateNow(),
            method:
              rec.method === CheckInMethod.NONE
                ? CheckInMethod.INSTRUCTOR_OVERRIDE
                : rec.method,
          };
        });
        return { ...session, records: updatedRecords };
      })
    );
    playFeedbackTone(status !== AttendanceStatus.ABSENT);
  };

  const handleAddLearner = (sessionId: string, learner: Learner) => {
    let added = false;
    setSessions((prev) =>
      prev.map((session) => {
        if (session.id !== sessionId) return session;
        const alreadyExists = session.learners.some(
          (l) =>
            l.id === learner.id ||
            l.nationalId.trim().toLowerCase() === learner.nationalId.trim().toLowerCase() ||
            l.fullName.trim().toLowerCase() === learner.fullName.trim().toLowerCase()
        );
        if (alreadyExists) return session;
        added = true;
        return {
          ...session,
          learners: [...session.learners, learner],
          records: [
            ...session.records,
            {
              learnerId: learner.id,
              status: AttendanceStatus.ABSENT,
              checkedInAt: null,
              checkedInDate: null,
              method: CheckInMethod.NONE,
              distanceMeters: null,
              tokenSignature: null,
            },
          ],
        };
      })
    );
    if (added) {
      playFeedbackTone(true);
      showToast(`Aprendiz ${learner.fullName} inscrito`);
    } else {
      showToast(`${learner.fullName} ya está inscrito en esta ficha`, 'error');
    }
  };

  const handleExportCsv = () => {
    if (!activeSession) return;
    downloadAttendanceCsv(activeSession);
    playFeedbackTone(true);
    showToast(`CSV exportado para ${activeSession.cohortCode}`);
  };

  const handleClearLogs = () => {
    setConfirmPrompt({
      title: '¿Vaciar registro forense de auditoría?',
      description: 'Se eliminarán todos los eventos de escaneo almacenados en el historial actual.',
      confirmLabel: 'Vaciar logs',
      onConfirm: () => {
        setScanLogs([]);
        playFeedbackTone(true);
        showToast('Registro forense de auditoría vaciado');
      },
    });
  };

  const handleSimulateSecurityBreach = () => {
    const spoofLog: ScanEventLog = {
      id: `alert-${Date.now()}`,
      sessionId: activeSession?.id ?? '',
      learnerName: 'DISPOSITIVO NO AUTORIZADO',
      nationalId: 'IP 190.158.42.11',
      outcome: 'DENIED',
      reason: 'Falsificación de firma HMAC detectada a 420m fuera de geocerca',
      timestamp: formatTimeNow(),
      distanceMeters: 420,
      tokenUsed: 'ACQR-FAKE-HACK99',
    };
    setScanLogs((prev) => [spoofLog, ...prev]);
    playFeedbackTone(false);
    showToast('ALERTA: Intento de suplantación bloqueado', 'error');
  };

  const handleExportFullBackup = () => {
    const backupPayload = {
      institution: 'ACADEQR INSTITUTIONAL ENGINE',
      exportedAt: new Date().toISOString(),
      activeSessionId,
      sessions,
      scanLogs,
      version: '2.5.0',
    };
    const blob = new Blob([JSON.stringify(backupPayload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `acadeqr_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    playFeedbackTone(true);
    showToast('Backup JSON descargado con éxito');
  };

  useEffect(() => {
    const onStorageSync = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try {
          setSessions(JSON.parse(e.newValue) as ClassSession[]);
        } catch {
          // ignore
        }
      } else if (e.key === SCAN_LOGS_STORAGE_KEY && e.newValue) {
        try {
          setScanLogs(JSON.parse(e.newValue) as ScanEventLog[]);
        } catch {
          // ignore
        }
      } else if (e.key === ADMIN_CONFIG_STORAGE_KEY && e.newValue) {
        try {
          setAdminConfig(JSON.parse(e.newValue) as AdminSystemConfig);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorageSync);
    return () => window.removeEventListener('storage', onStorageSync);
  }, []);

  const handleAuthenticated = (user: AuthUserSession) => {
    const resolvedUser: AuthUserSession = {
      ...user,
      avatarUrl: user.avatarUrl ?? getUserAvatar(user.email) ?? getUserAvatar(user.id),
    };
    setCurrentUser(resolvedUser);
    try {
      localStorage.setItem(authStorageKey, JSON.stringify(resolvedUser));
    } catch {
      // ignore
    }
    persistAuthCookies(resolvedUser, getStoredJwtToken());

    if (user.programId && !attendanceLink && !getStoredJwtToken()) {
      setActiveSessionId(user.programId);
      if (user.role === 'APRENDIZ') {
        const target = sessions.find((s) => s.id === user.programId);
        if (target) {
          handleAddLearner(target.id, {
            id: user.id,
            fullName: user.name,
            nationalId: user.nationalId ?? `CC ${Math.floor(1000000000 + Math.random() * 89999999)}`,
            program: target.title,
            avatarColor: '#059669',
          });
        }
      }
    }

    if (attendanceLink) {
      setActiveScreen('scanner');
    } else if (portalType === 'admin') {
      if (user.companyName) {
        setAdminConfig((prev) => ({ ...prev, institutionName: user.companyName! }));
      }
      setActiveScreen('admin');
    } else if (user.role === 'ADMIN') {
      window.location.assign('/admin');
    } else if (user.role === 'INSTRUCTOR') {
      setActiveScreen('overview');
    } else {
      setActiveScreen(user.role === 'APRENDIZ' ? 'scanner' : 'landing');
    }
    playFeedbackTone(true);
    showToast(`Bienvenido, ${user.name}`);
  };

  const instructorSessions = useMemo(() => {
    if (currentUser?.role !== 'INSTRUCTOR') return sessions;
    if (serverToken) return sessions.filter((session) => session.instructorId === currentUser.id);
    const matched = sessions.filter(
      (s) =>
        (currentUser.programId && s.id === currentUser.programId) ||
        s.instructor.toLowerCase().includes(currentUser.name.trim().toLowerCase())
    );
    return matched.length > 0 ? matched : sessions;
  }, [sessions, currentUser, serverToken]);

  const handleLearnerProfileSaved = (profile: ApiUser) => {
    if (currentUser?.id !== profile.id || getStoredJwtToken() !== serverToken) return;

    const updated: AuthUserSession = {
      ...currentUser,
      name: profile.nombre,
      email: profile.email,
      nationalId: profile.documento ?? undefined,
      ficha: profile.ficha ?? undefined,
      programName: profile.programa ?? undefined,
      campus: profile.sede ?? undefined,
    };
    setCurrentUser(updated);
    try {
      localStorage.setItem(authStorageKey, JSON.stringify(updated));
      const rememberedEmailKey = 'acadeqr_remembered_email';
      if (localStorage.getItem(rememberedEmailKey) === currentUser.email) {
        localStorage.setItem(rememberedEmailKey, updated.email);
      }
    } catch {
      // The in-memory profile was already updated.
    }
    persistAuthCookies(updated, serverToken);
    if (attendanceLink && updated.ficha) setActiveScreen('scanner');
  };

  const handleLogout = () => {
    setCurrentUser(null);
    try {
      localStorage.removeItem(authStorageKey);
    } catch {
      // ignore
    }
    setStoredJwtToken(null);
    clearAuthCookies();
    setActiveScreen(portalType === 'admin' ? 'admin' : isPublicAccessPage ? 'acceso' : 'landing');
    setVerifiedAdmin(null);
    setAttendanceLink(null);
    if (attendanceLink) window.history.replaceState(null, '', '/');
    showToast('Sesión cerrada');
  };

  const navItems: { id: AppScreen; label: string; icon: typeof QrCode }[] = isPrivatePortal ? [
    { id: 'admin', label: 'Panel', icon: LayoutDashboard },
    { id: 'overview', label: 'Sesiones', icon: QrCode },
    { id: 'roster', label: 'Asistencias', icon: ClipboardList },
    { id: 'modules', label: 'Módulos', icon: PanelsTopLeft },
    { id: 'admin-settings', label: 'Configuración', icon: ShieldCheck },
  ] : [
    { id: 'landing', label: 'Inicio', icon: House },
    ...(currentUser?.role === 'APRENDIZ'
      ? [
          { id: 'scanner' as const, label: 'Asistencia QR', icon: QrCode },
          { id: 'my-attendance' as const, label: 'Mis asistencias', icon: ClipboardList },
          { id: 'student-card' as const, label: 'Carné QR', icon: IdCard },
          { id: 'my-profile' as const, label: 'Mi perfil', icon: UserRound },
        ]
      : [
          { id: 'overview' as const, label: 'Resumen', icon: LayoutDashboard },
          { id: 'projector' as const, label: currentUser?.role === 'INSTRUCTOR' ? 'Proyector QR' : 'Código QR', icon: QrCode },
          { id: 'roster' as const, label: 'Asistencias', icon: ClipboardList },
        ]),
  ];

  const refreshAttendance = (sessionId: string) => {
    apiClient.sessions.detail(sessionId).then((result) => {
      const updated = mapApiSessionToClassSession(result.sesion, result.asistencias, result.aprendices);
      setSessions((previous) => previous.some((session) => session.id === sessionId)
        ? previous.map((session) => session.id === sessionId ? updated : session)
        : [updated, ...previous]);
    }).catch(() => {
      showToast('Asistencia guardada. Actualiza el historial para ver el registro.');
    });
  };

  useEffect(() => {
    if (activeScreen !== 'roster' || !serverToken || !activeSession) return;
    let cancelled = false;
    apiClient.sessions.detail(activeSession.id).then((result) => {
      if (cancelled) return;
      const loaded = mapApiSessionToClassSession(result.sesion, result.asistencias, result.aprendices);
      setSessions((previous) => previous.map((session) => session.id === loaded.id ? loaded : session));
    }).catch(() => {
      if (!cancelled) showToast('No se pudo actualizar el listado desde el servidor.', 'error');
    });
    return () => { cancelled = true; };
  }, [activeScreen, activeSession?.id, serverToken]);

  if (activeScreen === 'landing') {
    return (
      <CampusHome
        currentUser={currentUser}
        onNavigateToDashboard={() => {
          if (!currentUser) return;
          if (currentUser.role === 'ADMIN') {
            window.location.assign('/admin');
            return;
          }
          setActiveScreen(currentUser.role === 'APRENDIZ' ? 'scanner' : 'overview');
        }}
        onLogout={handleLogout}
      />
    );
  }

  if (portalType === 'public' && (activeScreen === 'acceso' || (activeScreen === 'scanner' && !currentUser))) {
    return (
      <div className="campus-public campus-access">
        <header className="campus-header">
          <div className="campus-container campus-nav">
            <CampusBrand />
            <a href="/" className="campus-button campus-button-outline">
              Volver al inicio
            </a>
          </div>
        </header>
        <main className="campus-container campus-access-main">
          {attendanceLink && <p className="rounded-lg bg-blue-50 p-3 text-center text-sm font-semibold text-[#00324d]">Inicia sesión como aprendiz para marcar tu asistencia.</p>}
          <AuthPortalScreen
            portalType="public"
            sessions={sessions}
            onAuthenticated={handleAuthenticated}
          />
        </main>
      </div>
    );
  }

  return (
    <div className={isPrivatePortal ? 'min-h-screen flex flex-col bg-[#f7f1e6] text-[#2f2821]' : 'min-h-screen flex flex-col bg-canvas text-slate-800'}>

      {/* Toast Banner */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-8 z-50 rounded-xl px-4 py-3 flex items-center gap-3 text-xs font-semibold shadow-2xl border backdrop-blur-xl animate-fade-in ${
            toast.type === 'error'
              ? 'bg-rose-950/90 border-rose-500/50 text-rose-200'
              : 'bg-[#142B49]/95 border-blue-500/40 text-blue-100'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              toast.type === 'error' ? 'bg-rose-400' : 'bg-emerald-400'
            }`}
            aria-hidden="true"
          />
          <span>{toast.message}</span>
        </div>
      )}

      {/* Top Navigation Bar */}
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#2563EB] focus:text-white focus:px-4 focus:py-2 focus:font-bold"
      >
        Saltar al contenido
      </a>
      {isPrivatePortal ? (
        <header className="sticky top-0 z-40 bg-[#2f2821] text-[#fff9ef] shadow-sm">
          <div className="mx-auto flex min-h-16 max-w-[1360px] flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-8">
            <a href="/admin" className="inline-flex items-center gap-3 font-semibold">
              <span className="rounded-lg bg-[#f6c3a1] p-2 text-[#2f2821]"><ShieldCheck className="size-5" aria-hidden="true" /></span>
              <span><span className="block text-lg tracking-tight">AcadeQR</span><span className="block text-xs text-[#f4d8c2]">Portal privado de administración</span></span>
            </a>
            <div className="flex items-center gap-3">
              <a href="/" className="text-sm font-semibold text-[#f4d8c2] hover:underline">Portal académico</a>
              {isAdmin && (
                <button type="button" onClick={handleLogout} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/25 px-3 text-sm font-semibold hover:bg-white/10">
                  <LogOut className="size-4" aria-hidden="true" /> Cerrar sesión
                </button>
              )}
            </div>
          </div>
          {isAdmin && (
            <nav aria-label="Navegación administrativa" className="border-t border-white/15">
              <div className="mx-auto flex max-w-[1360px] gap-2 overflow-x-auto px-5 py-2 sm:px-8">
                {navItems.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveScreen(id)}
                    aria-current={activeScreen === id ? 'page' : undefined}
                    className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-semibold ${activeScreen === id ? 'bg-[#f6c3a1] text-[#2f2821]' : 'hover:bg-white/10'}`}
                  >
                    <Icon className="size-4" aria-hidden="true" /> {label}
                  </button>
                ))}
              </div>
            </nav>
          )}
        </header>
      ) : (
      <header className="sticky top-0 z-40 border-b border-white/15 bg-[#00324d] text-white shadow-lg shadow-[#00324d]/20">
        <div className="w-full max-w-[1360px] mx-auto px-4 sm:px-8 min-h-[4.5rem] flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              setAttendanceLink(null);
              if (attendanceLink) window.history.replaceState(null, '', '/');
              setActiveScreen('landing');
            }}
            className="flex shrink-0 items-center gap-3 text-white transition-opacity hover:opacity-95 group"
          >
            <div className="relative flex size-10 items-center justify-center rounded-xl bg-[#2563EB] text-white font-mono font-black shadow-md shadow-blue-600/30">
              <QrCode className="size-5 text-white" />
              <GraduationCap className="size-3.5 text-white absolute -bottom-1 -right-1 bg-[#142B49] rounded-md p-0.5 border border-[#2563EB]" />
            </div>
            <span className="flex flex-col leading-none">
              <span className="font-display text-lg font-extrabold tracking-tight text-white flex items-center gap-1.5">
                <span>Acade</span>
                <span className="text-[#60A5FA] font-black">QR</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-blue-200 font-bold uppercase tracking-wider ml-0.5">
                  SENA ADSO
                </span>
              </span>
              <span className="mt-1 text-[11px] tracking-wider text-slate-300 font-medium">
                Gestión de Asistencia
              </span>
            </span>
          </a>

          {/* Right Actions */}
          <div className="flex items-center gap-2">
            {currentUser ? (
              <>
                <div className="hidden min-[1260px]:flex items-center gap-2.5 mr-2 pl-3 border-l border-white/15">
                  {currentUser.avatarUrl ? (
                    <img
                      src={currentUser.avatarUrl}
                      alt={currentUser.name || 'Usuario'}
                      className="size-8 rounded-lg object-cover border border-blue-400/40"
                    />
                  ) : (
                    <div className="size-8 rounded-lg bg-blue-600/30 border border-blue-400/40 flex items-center justify-center font-bold text-xs text-white">
                      {((currentUser.name || 'US').trim() || 'US').slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="flex flex-col items-start leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className="max-w-[130px] truncate text-xs font-bold text-white">
                        {currentUser.name || 'Usuario'}
                      </span>
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-blue-500/25 text-blue-200 border border-blue-400/30">
                        {currentUser.role}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-300 truncate max-w-[150px]">
                      {currentUser.programName ?? 'Formación SENA'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setAttendanceLink(null);
                    if (attendanceLink) window.history.replaceState(null, '', '/');
                    setActiveScreen('landing');
                  }}
                  className="hidden h-8 px-3 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-medium sm:inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Ver portal público de inicio"
                >
                  <span>🌐 Portal Público</span>
                </button>

                {!attendanceLink && currentUser.role !== 'APRENDIZ' && (
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shadow-sm"
                  >
                    <Download className="w-3.5 h-3.5 text-blue-300" />
                    <span className="hidden sm:inline">Exportar CSV</span>
                    <span className="sm:hidden">CSV</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleLogout}
                  title="Cerrar sesión"
                  aria-label="Cerrar sesión"
                  className="h-8 px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-rose-100 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Salir</span>
                </button>

              </>
            ) : (
              <a
                href="/acceso"
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-bold text-white transition-all hover:bg-white/20 sm:px-4"
              >
                <Building2 className="size-4 shrink-0 text-blue-300" aria-hidden="true" />
                Acceso académico
              </a>
            )}
          </div>
        </div>

        {currentUser && !attendanceLink && (
          <div className="border-t border-white/15 bg-[#142b49]">
            <nav aria-label="Vistas del portal" className="mx-auto flex max-w-[1360px] gap-1.5 overflow-x-auto px-4 py-2 sm:px-8">
              {navItems.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-current={activeScreen === id ? 'page' : undefined}
                  onClick={() => {
                    setAttendanceLink(null);
                    if (attendanceLink) window.history.replaceState(null, '', '/');
                    setActiveScreen(id);
                  }}
                  className={`inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-white ${activeScreen === id ? 'bg-[#2563eb] text-white' : 'text-blue-100 hover:bg-white/10 hover:text-white'}`}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </nav>
          </div>
        )}
      </header>
      )}

      {/* Main Content */}
      <main id="contenido" tabIndex={-1} className="flex-1 w-full max-w-[1360px] mx-auto px-5 sm:px-8 py-8 sm:py-12">
        {!currentUser || (portalType === 'admin' && !isAdmin) ? (
          <AuthPortalScreen
            portalType={portalType}
            sessions={sessions}
            onAuthenticated={handleAuthenticated}
          />
        ) : (
          <Suspense fallback={<PageSkeleton />}>
            {activeScreen === 'overview' && currentUser.role === 'APRENDIZ' && (
              <LearnerAttendanceScreen
                currentUser={currentUser}
                sessions={sessions}
                scanLogs={scanLogs}
                onGoToScanner={() => setActiveScreen('scanner')}
              />
            )}

            {activeScreen === 'overview' && currentUser.role !== 'APRENDIZ' && (
              <OverviewScreen
                sessions={instructorSessions}
                instructorName={currentUser.role === 'INSTRUCTOR' && serverToken ? currentUser.name : undefined}
                onSelectSessionForProjector={(id) => {
                  setActiveSessionId(id);
                  setActiveScreen('projector');
                }}
                onSelectSessionForRoster={(id) => {
                  setActiveSessionId(id);
                  setActiveScreen('roster');
                }}
                onCreateSession={handleCreateSession}
                onUpdateSessionStatus={(id, status) => {
                  handleUpdateSessionSettings(id, { status });
                }}
                onResetDemoData={handleResetDemoData}
              />
            )}

            {(activeScreen === 'projector' || activeScreen === 'scanner') && (
              <AttendanceQrScreen
                sessions={currentUser.role === 'INSTRUCTOR' ? instructorSessions : sessions.filter((session) =>
                  currentUser.role !== 'APRENDIZ' ||
                  (currentUser.ficha && session.cohortCode.trim().split('-').at(-1) === currentUser.ficha)
                )}
                selectedSessionId={activeSessionId}
                onSelectSession={setActiveSessionId}
                role={currentUser.role}
                ficha={currentUser.ficha}
                onOpenProfile={() => setActiveScreen('my-profile')}
                onRefreshSessions={() => setSessionRefresh((previous) => previous + 1)}
                connected={Boolean(serverToken)}
                link={activeScreen === 'scanner' ? attendanceLink : null}
                onAttendanceRecorded={refreshAttendance}
              />
            )}

            {activeScreen === 'my-attendance' && (
              <LearnerAttendanceScreen
                currentUser={currentUser}
                sessions={sessions}
                scanLogs={scanLogs}
                onGoToScanner={() => setActiveScreen('scanner')}
              />
            )}

            {activeScreen === 'my-profile' && currentUser.role === 'APRENDIZ' && (
              <>
                {attendanceLink && (
                  <button type="button" onClick={() => setActiveScreen('scanner')} className="mb-4 min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-[#00324d]">
                    Volver a la clase del QR
                  </button>
                )}
                <LearnerProfileScreen
                  key={currentUser.id}
                  user={currentUser}
                  connected={Boolean(serverToken)}
                  onSaved={handleLearnerProfileSaved}
                />
              </>
            )}

            {activeScreen === 'student-card' && (
              <StudentIdCardScreen
                currentUser={currentUser}
                sessions={sessions}
                institutionName={adminConfig.institutionName}
                onUpdateAvatar={(avatarUrl) => {
                  setCurrentUser((prev) => {
                    if (!prev) return prev;
                    const updated = { ...prev, avatarUrl };
                    try {
                      localStorage.setItem(authStorageKey, JSON.stringify(updated));
                    } catch {
                      // ignore
                    }
                    return updated;
                  });
                  showToast('Foto de perfil actualizada');
                }}
              />
            )}

            {activeScreen === 'roster' && currentUser.role !== 'APRENDIZ' && activeSession && (
              <RosterScreen
                sessions={instructorSessions}
                activeSession={activeSession}
                onSelectSession={setActiveSessionId}
                onSetLearnerStatus={handleSetLearnerStatus}
                onAddLearner={handleAddLearner}
                allowManualOverride={adminConfig.allowManualOverride}
              />
            )}
            {activeScreen === 'roster' && currentUser.role !== 'APRENDIZ' && !activeSession && (
              <p role="status" className="glass-panel rounded-2xl p-5">Crea una clase en Resumen para consultar el listado de su ficha.</p>
            )}

            {activeScreen === 'modules' && isAdmin && (
              <ModulesAndAiScreen
                sessions={instructorSessions}
                scanLogs={scanLogs}
                onCreateSession={handleCreateSession}
                onAddLearner={handleAddLearner}
                onUpdateSessionStatus={(id, status) => {
                  handleUpdateSessionSettings(id, { status });
                }}
                onOpenProjector={(id) => {
                  setActiveSessionId(id);
                  setActiveScreen('projector');
                }}
                onOpenRoster={(id) => {
                  setActiveSessionId(id);
                  setActiveScreen('roster');
                }}
              />
            )}

            {activeScreen === 'admin' && isAdmin && <AdminWorkspace />}

            {activeScreen === 'admin-settings' && isAdmin && (
              <AdminScreen
                sessions={sessions}
                scanLogs={scanLogs}
                adminConfig={adminConfig}
                pythonOnline={pythonOnline}
                onUpdateAdminConfig={handleUpdateAdminConfig}
                onClearLogs={handleClearLogs}
                onSimulateSecurityBreach={handleSimulateSecurityBreach}
                onResetDemoData={handleResetDemoData}
                onExportFullBackup={handleExportFullBackup}
              />
            )}
          </Suspense>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-[1360px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-5 text-sm text-slate-600 sm:px-8">
          <span><strong className="text-[#142B49]">AcadeQR</strong> · Sistema de Gestión de Asistencia · ADSO SENA</span>
          {currentUser && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {activeScreen === 'projector' && activeSession && (
                <span className="font-mono-tabular text-slate-800 font-semibold">{activeSession.cohortCode} · {activeSession.room}</span>
              )}
              <span className="inline-flex items-center gap-2">
                <span
                  className={`size-2 rounded-full ${pythonOnline ? 'bg-emerald-500' : 'bg-amber-400'}`}
                  aria-hidden="true"
                />
                {pythonOnline ? 'Servicio QR conectado' : 'Servicio QR en modo local'}
              </span>
            </div>
          )}
        </div>
      </footer>

      {/* Confirmation Dialog (Native Top-Layer) */}
      <dialog
        ref={confirmDialogRef}
        aria-labelledby="confirm-dialog-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          const dialog = confirmDialogRef.current;
          if (!dialog) return;
          const action = dialog.returnValue;
          dialog.returnValue = '';
          if (action === 'confirm' && confirmPrompt) {
            confirmPrompt.onConfirm();
          }
          setConfirmPrompt(null);
        }}
      >
        {confirmPrompt && (
          <form method="dialog" className="p-6 space-y-5">
            <div className="space-y-2">
              <h2 id="confirm-dialog-title" className="text-lg font-bold text-slate-100">
                {confirmPrompt.title}
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                {confirmPrompt.description}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="submit"
                value="cancel"
                autoFocus
                className="h-10 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                value="confirm"
                className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                {confirmPrompt.confirmLabel}
              </button>
            </div>
          </form>
        )}
      </dialog>

    </div>
  );
}
