import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Lock,
  Mail,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  User,
  UserPlus,
} from 'lucide-react';
import { ApiError, apiClient, setStoredJwtToken } from '../services/apiClient';
import type { ClassSession } from '../types/attendance';
import {
  getUserAvatar,
  resizeImageToDataUrl,
  saveUserAvatar,
} from '../utils/profileStorage';

export interface AuthUserSession {
  id: string;
  name: string;
  email: string;
  nationalId?: string;
  ficha?: string;
  role: 'APRENDIZ' | 'INSTRUCTOR' | 'ADMIN';
  companyName?: string;
  programId?: string;
  programName?: string;
  campus?: string;
  avatarUrl?: string;
}

interface AuthPortalScreenProps {
  portalType: 'public' | 'admin';
  sessions?: ClassSession[];
  onAuthenticated: (user: AuthUserSession) => void;
}

const USERS_STORAGE_KEY = 'acadeqr_registered_users_v1';
const LOCKOUT_STORAGE_KEY = 'acadeqr_auth_lockout_v1';
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 60;
const requireServerAccounts = import.meta.env.VITE_REQUIRE_SERVER_ACCOUNTS === 'true';

interface StoredAccount extends AuthUserSession {
  passwordHash?: string;
  password?: string; // Legacy compatibility
}

interface LockoutState {
  attempts: number;
  lockedUntil: number;
}

function loadAccounts(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredAccount[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function saveAccounts(accounts: StoredAccount[]): void {
  try {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(accounts));
  } catch {
    // ignore
  }
}

function loadLockout(key: string): LockoutState {
  try {
    const raw = localStorage.getItem(`${LOCKOUT_STORAGE_KEY}_${key}`);
    if (raw) return JSON.parse(raw) as LockoutState;
  } catch {
    // ignore
  }
  return { attempts: 0, lockedUntil: 0 };
}

function saveLockout(key: string, state: LockoutState): void {
  try {
    localStorage.setItem(`${LOCKOUT_STORAGE_KEY}_${key}`, JSON.stringify(state));
  } catch {
    // ignore
  }
}

function fallbackHash256(input: string): string {
  // Deterministic 256-bit mixing fallback when crypto.subtle is unavailable (e.g. HTTP LAN)
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ (ch << 3), 2246822519);
    h4 = Math.imul(h4 ^ (ch << 5), 3266489917);
  }
  return [h1, h2, h3, h4]
    .map((v) => (v >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

async function hashPasswordClient(plain: string, existingSalt?: string): Promise<string> {
  let salt = existingSalt;
  if (!salt) {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const saltBytes = new Uint8Array(16);
      salt = Array.from(crypto.getRandomValues(saltBytes))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } else {
      salt = `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
    }
  }

  const payload = `${salt}:${plain}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const data = new TextEncoder().encode(payload);
    const digest = await crypto.subtle.digest('SHA-256', data);
    const hashHex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `${salt}:${hashHex}`;
  }

  return `${salt}:${fallbackHash256(payload)}`;
}

async function verifyStoredPassword(plain: string, account: StoredAccount): Promise<boolean> {
  if (account.passwordHash) {
    const [salt] = account.passwordHash.split(':');
    if (!salt) return false;
    const computed = await hashPasswordClient(plain, salt);
    return computed === account.passwordHash;
  }
  if (account.password) {
    return account.password === plain;
  }
  return false;
}

function validateStrongPassword(pw: string): string | null {
  if (pw.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (!/[A-Z]/.test(pw)) return 'La contraseña debe incluir al menos una mayúscula.';
  if (!/[a-z]/.test(pw)) return 'La contraseña debe incluir al menos una minúscula.';
  if (!/[0-9]/.test(pw)) return 'La contraseña debe incluir al menos un número.';
  return null;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible =
    local.length <= 2
      ? local[0]
      : `${local[0]}${'*'.repeat(Math.min(local.length - 2, 5))}${local[local.length - 1]}`;
  return `${visible}@${domain}`;
}

export const AuthPortalScreen: React.FC<AuthPortalScreenProps> = ({
  portalType,
  sessions = [],
  onAuthenticated,
}) => {
  const isAdminPortal = portalType === 'admin';
  const rememberedEmailKey = 'acadeqr_remembered_email';
  const [rememberedEmail] = useState(() => {
    if (isAdminPortal) return '';
    try {
      return localStorage.getItem(rememberedEmailKey) ?? '';
    } catch {
      return '';
    }
  });
  const [rememberEmail, setRememberEmail] = useState(Boolean(rememberedEmail));
  const [mode, setMode] = useState<'login' | 'register' | 'recover'>('login');
  const [recoverTab, setRecoverTab] = useState<'password' | 'account'>('password');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Brute-force lockout state
  const [lockSecondsLeft, setLockSecondsLeft] = useState<number>(0);

  // Login / Register fields
  const [fullName, setFullName] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [ficha, setFicha] = useState('');
  const [email, setEmail] = useState(rememberedEmail);
  const [password, setPassword] = useState('');
  const [identifiedUser, setIdentifiedUser] = useState<{
    found: boolean;
    nombre?: string;
    rol?: 'ADMIN' | 'INSTRUCTOR' | 'APRENDIZ';
    activo?: boolean;
  } | null>(null);
  const [selectedProgramId, setSelectedProgramId] = useState<string>(sessions[0]?.id ?? '');
  const [avatarPreview, setAvatarPreview] = useState<string | undefined>(undefined);

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setError(null);
      const dataUrl = await resizeImageToDataUrl(file);
      setAvatarPreview(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar la foto de perfil.');
    }
  };

  useEffect(() => {
    if (!selectedProgramId && sessions.length > 0) {
      setSelectedProgramId(sessions[0].id);
    }
  }, [sessions, selectedProgramId]);

  useEffect(() => {
    if (mode !== 'login') {
      setIdentifiedUser(null);
      return;
    }
    const trimmed = email.trim().toLowerCase();
    if (!trimmed.includes('@') || !trimmed.includes('.')) {
      setIdentifiedUser(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/auth/identify?email=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) {
            setIdentifiedUser(data);
            return;
          }
        }
      } catch {
        // Fallback offline para entornos estáticos
      }
      if (cancelled) return;
      const localMatch = loadAccounts().find((acc) => acc.email.toLowerCase() === trimmed);
      if (localMatch) {
        setIdentifiedUser({ found: true, nombre: localMatch.name, rol: localMatch.role, activo: true });
        return;
      }
      const demoMap: Record<string, { nombre: string; rol: 'ADMIN' | 'INSTRUCTOR' | 'APRENDIZ' }> = {
        'mateo.restrepo@sena.edu.co': { nombre: 'Ing. Mateo Restrepo', rol: 'INSTRUCTOR' },
        'carolina.suarez@sena.edu.co': { nombre: 'Inst. Carolina Suárez', rol: 'INSTRUCTOR' },
        'camila.mendoza@soy.sena.edu.co': { nombre: 'Camila Mendoza Ruiz', rol: 'APRENDIZ' },
        'admin@acadeqr.edu.co': { nombre: 'Coordinador Académico General', rol: 'ADMIN' },
      };
      const demo = demoMap[trimmed];
      setIdentifiedUser(demo ? { found: true, ...demo, activo: true } : { found: false });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [email, mode]);

  // Recovery fields
  const [recoverEmail, setRecoverEmail] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [serverOtpMode, setServerOtpMode] = useState(false);
  const [recoverLoading, setRecoverLoading] = useState(false);
  const [generatedOtp, setGeneratedOtp] = useState<string | null>(null);
  const [otpExpiresAt, setOtpExpiresAt] = useState<number>(0);
  const [otpAttempts, setOtpAttempts] = useState<number>(0);
  const [otpInput, setOtpInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [lookupQuery, setLookupQuery] = useState('');
  const [foundHint, setFoundHint] = useState<{
    maskedEmail: string;
    role: string;
    name?: string;
    exactEmail?: string | null;
    matches?: Array<{ nombre: string; rol: string; masked_email: string; email?: string | null }>;
  } | null>(null);

  // Countdown for brute-force lockout
  useEffect(() => {
    const syncLock = () => {
      const state = loadLockout(portalType);
      const remaining = Math.ceil((state.lockedUntil - Date.now()) / 1000);
      setLockSecondsLeft(remaining > 0 ? remaining : 0);
    };
    syncLock();
    const timer = window.setInterval(syncLock, 1000);
    return () => window.clearInterval(timer);
  }, [portalType]);

  const registerFailedAttempt = () => {
    const current = loadLockout(portalType);
    const nextAttempts = current.attempts + 1;
    if (nextAttempts >= MAX_LOGIN_ATTEMPTS) {
      const lockedUntil = Date.now() + LOCKOUT_SECONDS * 1000;
      saveLockout(portalType, { attempts: 0, lockedUntil });
      setLockSecondsLeft(LOCKOUT_SECONDS);
      setError(`Demasiados intentos fallidos. Acceso bloqueado por ${LOCKOUT_SECONDS}s por seguridad.`);
    } else {
      saveLockout(portalType, { attempts: nextAttempts, lockedUntil: 0 });
      setError(
        `Credenciales inválidas. Intentos restantes antes de bloqueo: ${MAX_LOGIN_ATTEMPTS - nextAttempts}.`
      );
    }
  };

  const completeLogin = (user: AuthUserSession) => {
    const resolvedAvatar =
      user.avatarUrl ?? getUserAvatar(user.email) ?? getUserAvatar(user.id);
    if (!isAdminPortal) {
      try {
        if (rememberEmail) localStorage.setItem(rememberedEmailKey, user.email);
        else localStorage.removeItem(rememberedEmailKey);
      } catch {
        // The account can still sign in when browser storage is unavailable.
      }
    }
    onAuthenticated({
      ...user,
      avatarUrl: resolvedAvatar,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    try {
      if (lockSecondsLeft > 0) {
        setError(`Acceso temporalmente bloqueado. Espera ${lockSecondsLeft}s.`);
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      if (!normalizedEmail || !password) {
        setError('Por favor completa tu correo y contraseña.');
        return;
      }

      const accounts = loadAccounts();

      if (mode === 'register') {
        if (fullName.trim().length < 3) {
          setError('Ingresa tu nombre completo (mínimo 3 caracteres).');
          return;
        }
        const pwErr = validateStrongPassword(password);
        if (pwErr) {
          setError(pwErr);
          return;
        }
        if (!requireServerAccounts && accounts.some((acc) => acc.email === normalizedEmail)) {
          setError('No se pudo completar el registro. Si ya tienes cuenta, inicia sesión.');
          return;
        }

        const chosenSession =
          sessions.find((s) => s.id === selectedProgramId) ?? sessions[0];

        if (new TextEncoder().encode(password).length > 72) {
          setError('La contraseña admite hasta 72 bytes. Usa una clave más corta.');
          return;
        }

        try {
          let data: { access_token?: string; usuario?: any };
          if (isAdminPortal) {
            const res = await fetch('/api/auth/register-admin', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                nombre: fullName.trim(),
                documento: nationalId.trim() || undefined,
                email: normalizedEmail,
                password,
                rol: 'ADMIN',
                programa: 'Dirección de Formación',
                sede: 'Sede Central',
              }),
            });
            const body = await res.json().catch(() => null);
            if (!res.ok) {
              setError(body?.detail || 'No se pudo crear el usuario en el servidor.');
              return;
            }
            data = body;
          } else {
            data = await apiClient.auth.register({
              nombre: fullName.trim(),
              documento: nationalId.trim() || undefined,
              ficha: ficha.trim(),
              email: normalizedEmail,
              password,
              rol: 'APRENDIZ',
              programa: chosenSession?.title,
              sede: chosenSession?.campus,
            });
          }
          if (!data.access_token || !data.usuario) {
            setError('No se recibió la respuesta del servidor de cuentas.');
            return;
          }

          setStoredJwtToken(data.access_token);
          const user = data.usuario;
          completeLogin({
            id: user.id,
            name: user.nombre,
            email: user.email,
            nationalId: user.documento ?? undefined,
            ficha: user.ficha ?? undefined,
            role: user.rol,
            programId: chosenSession?.id,
            programName: user.programa ?? undefined,
            campus: user.sede ?? undefined,
          });
        } catch (error) {
          if (error instanceof ApiError && error.status === 422) {
            setError('Revisa el correo y los demás datos del formulario.');
          } else if (error instanceof ApiError && [400, 403, 409].includes(error.status)) {
            setError(error.detail);
          } else if (!requireServerAccounts && !isAdminPortal) {
            const passwordHash = await hashPasswordClient(password);
            const localAccount: StoredAccount = {
              id: `usr-${Date.now().toString().slice(-5)}`,
              name: fullName.trim(),
              email: normalizedEmail,
              nationalId: nationalId.trim() || undefined,
              ficha: ficha.trim() || undefined,
              role: 'APRENDIZ',
              programId: chosenSession?.id,
              programName: chosenSession?.title,
              campus: chosenSession?.campus,
              passwordHash,
            };
            saveAccounts([...accounts, localAccount]);
            saveLockout(portalType, { attempts: 0, lockedUntil: 0 });
            const { passwordHash: _, ...sessionUser } = localAccount;
            setStoredJwtToken(null);
            completeLogin(sessionUser);
          } else if (error instanceof ApiError && error.status === 500) {
            setError('El servidor no pudo guardar la cuenta. Intenta nuevamente.');
          } else {
            setError('No se pudo conectar con el servidor de cuentas. Intenta nuevamente.');
          }
        }
        return;
      }

      // Try live backend authentication with JWT
      try {
        const apiRes = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: normalizedEmail,
            password,
          }),
        });
        if (apiRes.ok) {
          const apiData = await apiRes.json();
          if (apiData.access_token && apiData.usuario) {
            const user = apiData.usuario;
            if (isAdminPortal && user.rol !== 'ADMIN') {
              registerFailedAttempt();
              return;
            }
            setStoredJwtToken(apiData.access_token);
            saveLockout(portalType, { attempts: 0, lockedUntil: 0 });
            completeLogin({
              id: user.id,
              name: user.nombre,
              email: user.email,
              role: user.rol,
              nationalId: user.documento ?? undefined,
              ficha: user.ficha ?? undefined,
              programName: user.programa ?? undefined,
              campus: user.sede ?? undefined,
            });
            return;
          }
        }
        if (isAdminPortal || requireServerAccounts) {
          if (apiRes.status >= 500) {
            setError('El servidor de cuentas no está disponible.');
            return;
          }
          if (apiRes.status === 403) {
            const errData = await apiRes.json().catch(() => null);
            setError(errData?.detail || 'Tu usuario se encuentra inactivo.');
            return;
          }
          if (identifiedUser && !identifiedUser.found) {
            setError('No existe una cuenta registrada con ese correo. Usa "Crear cuenta" para registrarte.');
            return;
          }
          if (identifiedUser?.found && identifiedUser.nombre && identifiedUser.rol) {
            setError(`Contraseña incorrecta para ${identifiedUser.nombre} (${identifiedUser.rol}).`);
            return;
          }
          registerFailedAttempt();
          return;
        }
      } catch {
        if (isAdminPortal || requireServerAccounts) {
          setError('El servidor de cuentas no está disponible.');
          return;
        }
      }

      // Login flow with anti-enumeration & salted hash verification (fallback)
      const existing = accounts.find((acc) => acc.email === normalizedEmail);
      if (existing) {
        const valid = await verifyStoredPassword(password, existing);
        if (!valid || existing.role === 'ADMIN') {
          registerFailedAttempt();
          return;
        }
        saveLockout(portalType, { attempts: 0, lockedUntil: 0 });
        const { passwordHash: _, password: __, ...sessionUser } = existing;
        setStoredJwtToken(null);
        completeLogin(sessionUser);
        return;
      }

      registerFailedAttempt();
    } catch {
      setError('Ocurrió un error al procesar el acceso. Intenta nuevamente.');
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const normalized = recoverEmail.trim().toLowerCase();
    if (!normalized) {
      setError('Ingresa tu correo electrónico.');
      return;
    }

    setRecoverLoading(true);
    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalized }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setServerOtpMode(true);
        setGeneratedOtp(null);
        setOtpExpiresAt(Date.now() + 10 * 60 * 1000);
        setOtpAttempts(0);
        setOtpSent(true);
        setNotice(data.mensaje || `Código de verificación enviado a ${normalized}.`);
        return;
      }
      if (res.status !== 404 || requireServerAccounts) {
        setError(data?.detail || 'No se pudo enviar el código de verificación.');
        return;
      }
    } catch {
      if (requireServerAccounts) {
        setError('No se pudo conectar con el servidor para enviar el código.');
        return;
      }
    } finally {
      setRecoverLoading(false);
    }

    if (requireServerAccounts || !loadAccounts().some((account) => account.email === normalized)) {
      setError('No encontramos una cuenta asociada a ese correo.');
      return;
    }

    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    setServerOtpMode(false);
    setGeneratedOtp(code);
    setOtpExpiresAt(Date.now() + 5 * 60 * 1000);
    setOtpAttempts(0);
    setOtpSent(true);
    setNotice('Código de recuperación local (válido por 5 min): ' + code);
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const pwErr = validateStrongPassword(newPassword);
    if (pwErr) {
      setError(pwErr);
      return;
    }

    const normalized = recoverEmail.trim().toLowerCase();

    if (serverOtpMode) {
      setRecoverLoading(true);
      try {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: normalized,
            code: otpInput.trim(),
            new_password: newPassword,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setError(data?.detail || 'No se pudo verificar el código OTP.');
          return;
        }

        saveLockout(portalType, { attempts: 0, lockedUntil: 0 });
        setOtpSent(false);
        setServerOtpMode(false);
        setGeneratedOtp(null);
        setOtpInput('');
        setNewPassword('');
        setEmail(normalized);
        setMode('login');
        setNotice(data?.mensaje || 'Contraseña actualizada. Ya puedes iniciar sesión.');
        return;
      } catch {
        setError('No se pudo conectar con el servidor para actualizar la contraseña.');
        return;
      } finally {
        setRecoverLoading(false);
      }
    }

    if (!generatedOtp || Date.now() > otpExpiresAt) {
      setError('El código OTP expiró. Solicita uno nuevo.');
      setOtpSent(false);
      return;
    }

    if (otpAttempts >= 3) {
      setError('Código bloqueado por demasiados intentos. Solicita uno nuevo.');
      setOtpSent(false);
      setGeneratedOtp(null);
      return;
    }

    if (otpInput.trim() !== generatedOtp) {
      setOtpAttempts((a) => a + 1);
      setError('Código OTP incorrecto.');
      return;
    }

    const accounts = loadAccounts();
    const idx = accounts.findIndex((a) => a.email === normalized);
    if (idx < 0) {
      setError('No se encontró la cuenta local.');
      return;
    }

    const passwordHash = await hashPasswordClient(newPassword);
    const updated = [...accounts];
    const { password: _, ...rest } = updated[idx];
    updated[idx] = { ...rest, passwordHash };
    saveAccounts(updated);

    saveLockout(portalType, { attempts: 0, lockedUntil: 0 });
    setOtpSent(false);
    setGeneratedOtp(null);
    setOtpInput('');
    setNewPassword('');
    setEmail(normalized);
    setMode('login');
    setNotice('Contraseña actualizada con hash seguro. Ya puedes iniciar sesión.');
  };

  const handleRecoverAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFoundHint(null);

    const q = lookupQuery.trim().toLowerCase();
    if (q.length < 3) {
      setError('Ingresa al menos 3 caracteres de tu nombre o documento.');
      return;
    }

    setRecoverLoading(true);
    try {
      const res = await fetch('/api/auth/recover-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: lookupQuery.trim(),
          portal: isAdminPortal ? 'admin' : 'public',
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        setFoundHint({
          maskedEmail: data.masked_email,
          role: data.rol,
          name: data.nombre,
          exactEmail: data.email ?? null,
          matches: Array.isArray(data.matches) ? data.matches : undefined,
        });
        return;
      }
      if (res.status !== 404 || requireServerAccounts) {
        setError(data?.detail || 'No se encontró ninguna cuenta asociada a ese nombre o documento.');
        return;
      }
    } catch {
      if (requireServerAccounts) {
        setError('No se pudo consultar la cuenta en el servidor.');
        return;
      }
    } finally {
      setRecoverLoading(false);
    }

    const accounts = loadAccounts();
    const match = accounts.find(
      (a) =>
        (!isAdminPortal || a.role === 'ADMIN') &&
        (a.name.toLowerCase().includes(q) ||
          (a.nationalId && a.nationalId.toLowerCase().includes(q)))
    );

    if (!match) {
      setError('No se encontró ninguna cuenta asociada a ese nombre o documento.');
      return;
    }

    setFoundHint({ maskedEmail: maskEmail(match.email), role: match.role, name: match.name });
  };

  const handleQuickDemo = async (role: 'APRENDIZ' | 'INSTRUCTOR') => {
    setError(null);
    const demoEmail =
      role === 'INSTRUCTOR' ? 'mateo.restrepo@sena.edu.co' : 'camila.mendoza@soy.sena.edu.co';
    try {
      const apiRes = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: demoEmail, password: '123456' }),
      });
      if (apiRes.ok) {
        const apiData = await apiRes.json();
        if (apiData.access_token && apiData.usuario) {
          setStoredJwtToken(apiData.access_token);
          const user = apiData.usuario;
          const first = sessions[0];
          onAuthenticated({
            id: user.id,
            name: user.nombre,
            email: user.email,
            nationalId: user.documento ?? undefined,
            ficha: user.ficha ?? undefined,
            role: user.rol,
            programId: first?.id,
            programName: user.programa ?? first?.title,
            campus: user.sede ?? first?.campus,
          });
          return;
        }
      }
    } catch {
      // Fallback offline si el servidor no responde
    }

    setStoredJwtToken(null);
    if (role === 'INSTRUCTOR') {
      const first = sessions[0];
      onAuthenticated({
        id: 'inst-demo-01',
        name: 'Ing. Mateo Restrepo',
        email: 'm.restrepo@acadeqr.edu',
        role: 'INSTRUCTOR',
        programId: first?.id,
        programName: first?.title,
        campus: first?.campus,
      });
      return;
    }
    const first = sessions[0];
    onAuthenticated({
      id: 'apr-demo-01',
      name: 'Valeria Gómez Ríos',
      email: 'valeria.gomez@acadeqr.edu',
      nationalId: 'CC 1.098.765.432',
      role: 'APRENDIZ',
      programId: first?.id,
      programName: first?.title,
      campus: first?.campus,
    });
  };

  return (
    <div className={isAdminPortal ? "mx-auto max-w-md" : "campus-auth-layout"}>
      {!isAdminPortal && <figure className="campus-auth-photo">
        <img
          src="/images/hero-classroom.webp"
          alt="Ambiente de formación SENA para el registro de asistencia"
        />
        <figcaption>
          <div className="campus-auth-photo-title">
            <GraduationCap size={22} aria-hidden="true" />
            <span>AcadeQR · SENA</span>
          </div>
          <p className="campus-auth-photo-sub">
            Sistema Institucional de Asistencia mediante Códigos QR Dinámicos. Optimización del tiempo formativo,
            geocerca de aula y carné digital con fotografía. Proyecto ADSO SENA.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 border border-white/25 text-[11px] font-bold text-white">
              <ShieldCheck className="w-3.5 h-3.5 text-[#91d85a]" /> JWT + Bcrypt
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 border border-white/25 text-[11px] font-bold text-white">
              <QrCode className="w-3.5 h-3.5 text-[#91d85a]" /> Carné Digital QR
            </span>
          </div>
        </figcaption>
      </figure>}

      <section
        id="acceso"
        aria-label="Acceso a la cuenta"
        className="campus-auth-card space-y-5"
      >
        <div className="space-y-1.5">
          <div className="campus-auth-badge">
            <QrCode size={16} />
            <span>{isAdminPortal ? 'Acceso privado' : 'Portal Institucional'}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#142B49] tracking-tight">
            {mode === 'recover'
              ? 'Recupera tu acceso'
              : mode === 'register'
              ? 'Crea tu cuenta institucional'
              : isAdminPortal ? 'Administración' : 'Iniciar sesión'}
          </h1>
          <p className="text-sm text-slate-500">
            {mode === 'recover'
              ? 'Restablece tu contraseña con tu código institucional.'
              : mode === 'register'
              ? 'Regístrate con tu documento y programa académico.'
              : isAdminPortal ? 'Ingresa con tu cuenta de administrador de AcadeQR.' : 'Ingresa para registrar o gestionar la asistencia a tus clases.'}
          </p>
        </div>

        {/* Mode Switch */}
        {mode !== 'recover' && (
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`h-10 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                mode === 'login'
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`h-10 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                mode === 'register'
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isAdminPortal ? 'Crear usuario' : 'Crear cuenta'}
            </button>
          </div>
        )}

        {lockSecondsLeft > 0 && (
          <div
            role="alert"
            className="rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 text-xs font-semibold text-amber-900 flex items-center gap-2"
          >
            <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600" />
            <span>Bloqueo temporal anti-fuerza bruta: {lockSecondsLeft}s restantes.</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-rose-50 border border-rose-300 px-4 py-3 text-xs font-semibold text-rose-800"
          >
            {error}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="rounded-xl bg-emerald-50 border border-emerald-300 px-4 py-3 text-xs font-semibold text-emerald-900"
          >
            {notice}
          </div>
        )}

        {/* Recovery Flow */}
        {mode === 'recover' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => {
                  setRecoverTab('password');
                  setError(null);
                }}
                className={`h-10 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  recoverTab === 'password'
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Restablecer Contraseña
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecoverTab('account');
                  setError(null);
                }}
                className={`h-10 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  recoverTab === 'account'
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Olvidé mi usuario
              </button>
            </div>

            {recoverTab === 'password' ? (
              !otpSent ? (
                <form onSubmit={handleRequestOtp} className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="recover-email" className="block text-sm font-semibold text-[#142B49]">
                      Correo electrónico registrado
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="recover-email"
                        type="email"
                        autoComplete="username"
                        spellCheck={false}
                        required
                        value={recoverEmail}
                        onChange={(e) => setRecoverEmail(e.target.value)}
                        placeholder={isAdminPortal ? 'admin@acadeqr.edu.co' : 'aprendiz@soy.sena.edu.co'}
                        className="modern-input w-full pl-10 text-sm"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={recoverLoading}
                    className="w-full h-11 rounded-xl bg-[#2563EB] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{recoverLoading ? 'Enviando código...' : 'Enviar Código al Correo'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleResetPassword} className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="otp-code" className="block text-sm font-semibold text-[#142B49]">
                      Código OTP de 6 dígitos
                    </label>
                    <input
                      id="otp-code"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value)}
                      placeholder="123456"
                      className="modern-input w-full text-center font-mono-tabular tracking-widest text-base"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="new-password" className="block text-sm font-semibold text-[#142B49]">
                      Nueva contraseña (mín. 8 caracteres, Mayús, minús y número)
                    </label>
                    <input
                      id="new-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••"
                      className="modern-input w-full text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={recoverLoading}
                    className="w-full h-11 rounded-xl bg-[#006948] hover:bg-[#00553a] disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
                  >
                    {recoverLoading ? 'Guardando...' : 'Verificar OTP y Guardar Contraseña'}
                  </button>
                </form>
              )
            ) : (
              <form onSubmit={handleRecoverAccount} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="lookup-account" className="block text-sm font-semibold text-[#142B49]">
                    Nombre completo, Documento o Correo parcial
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="lookup-account"
                      type="text"
                      required
                      value={lookupQuery}
                      onChange={(e) => setLookupQuery(e.target.value)}
                      placeholder={isAdminPortal ? 'Ej. Coordinador o 19845221' : 'Ej. Estefanía o 1025889102'}
                      className="modern-input w-full pl-10 text-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={recoverLoading}
                  className="w-full h-11 rounded-xl bg-[#2563EB] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
                >
                  {recoverLoading ? 'Buscando cuenta...' : 'Buscar Mi Usuario'}
                </button>
                {foundHint && (
                  <div className="rounded-xl bg-[#f4f6f9] border border-[#2563EB]/30 p-3.5 text-xs space-y-2">
                    {(foundHint.matches ?? [{ nombre: foundHint.name || 'Cuenta encontrada', rol: foundHint.role, masked_email: foundHint.maskedEmail, email: foundHint.exactEmail }]).map((m, i) => (
                      <div key={i} className="space-y-1 border-b last:border-b-0 border-slate-200 pb-2 last:pb-0">
                        <div className="text-[#142B49] font-bold">
                          {m.nombre} ({m.rol})
                        </div>
                        <div className="text-slate-700 font-mono-tabular">
                          Usuario / correo: <strong className="text-[#142B49]">{m.email || m.masked_email}</strong>
                        </div>
                        {m.email && (
                          <button
                            type="button"
                            onClick={() => {
                              setEmail(m.email!);
                              setRecoverEmail(m.email!);
                              setMode('login');
                              setError(null);
                              setNotice(`Usuario cargado: ${m.email}`);
                            }}
                            className="text-[#2563EB] hover:underline font-bold cursor-pointer mr-3"
                          >
                            Usar para iniciar sesión
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        if (foundHint.exactEmail) setRecoverEmail(foundHint.exactEmail);
                        setRecoverTab('password');
                        setOtpSent(false);
                        setError(null);
                      }}
                      className="text-[#006948] hover:underline font-semibold cursor-pointer block"
                    >
                      ¿También olvidaste la contraseña? Restablecer por correo →
                    </button>
                  </div>
                )}
              </form>
            )}

            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setNotice(null);
              }}
              className="w-full h-9 rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Volver a Iniciar sesión</span>
            </button>
          </div>
        ) : (
          /* Auth Form */
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <div className="size-14 rounded-2xl bg-white border border-slate-300 overflow-hidden flex items-center justify-center shrink-0">
                    {avatarPreview ? (
                      <img
                        src={avatarPreview}
                        alt="Vista previa de foto de perfil"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Camera className="w-6 h-6 text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <label
                      htmlFor="auth-avatar"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Foto de perfil (para reconocimiento en carné y aula)
                    </label>
                    <input
                      id="auth-avatar"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleAvatarFileChange}
                      className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#39a900] file:text-white hover:file:bg-[#2d8700] cursor-pointer"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="auth-fullname" className="block text-sm font-semibold text-slate-300">
                    {isAdminPortal ? 'Nombre del Administrador' : 'Nombre completo'}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-fullname"
                      name="fullname"
                      type="text"
                      autoComplete="name"
                      enterKeyHint="next"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={isAdminPortal ? 'Ej. Dr. Hernando Caldas' : 'Ej. Laura Sofía Martínez'}
                      className="modern-input w-full pl-10 text-sm"
                    />
                  </div>
                </div>
              </>
            )}

            {isAdminPortal && mode === 'register' && (
              <div className="space-y-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-[#142B49]">
                  Rol asignado: <span className="text-[#2563EB] font-bold">ADMINISTRADOR</span> (acceso exclusivo de administración)
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="admin-doc" className="block text-sm font-semibold text-slate-300">
                    Documento (opcional)
                  </label>
                  <input
                    id="admin-doc"
                    name="nationalId"
                    type="text"
                    value={nationalId}
                    onChange={(e) => setNationalId(e.target.value)}
                    placeholder="CC 1.095.442"
                    className="modern-input w-full text-sm"
                  />
                </div>
              </div>
            )}

            {!isAdminPortal && mode === 'register' && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="auth-doc" className="block text-sm font-semibold text-slate-300">
                    Documento
                  </label>
                  <input
                    id="auth-doc"
                    name="nationalId"
                    type="text"
                    enterKeyHint="next"
                    value={nationalId}
                    onChange={(e) => setNationalId(e.target.value)}
                    placeholder="CC 1.095.442"
                    className="modern-input w-full text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="auth-ficha" className="block text-sm font-semibold text-slate-300">
                    Número de ficha
                  </label>
                  <input
                    id="auth-ficha"
                    name="ficha"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{1,20}"
                    maxLength={20}
                    required
                    value={ficha}
                    onChange={(event) => setFicha(event.target.value)}
                    placeholder="Ej. 2879654"
                    className="modern-input w-full text-sm"
                  />
                </div>

                {sessions.length > 0 && (
                  <div className="space-y-1.5">
                    <label htmlFor="auth-program" className="block text-sm font-semibold text-slate-300">
                      Programa y sede
                    </label>
                    <div className="relative">
                      <GraduationCap className="w-4 h-4 text-emerald-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <select
                        id="auth-program"
                        required
                        value={selectedProgramId}
                        onChange={(e) => setSelectedProgramId(e.target.value)}
                        className="modern-input w-full pl-10 text-xs font-medium"
                      >
                        {sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.cohortCode} · {s.title} — {s.campus} ({s.room})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-sm font-semibold text-slate-300">
                {isAdminPortal ? 'Correo electrónico' : 'Correo institucional'}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  enterKeyHint="next"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={isAdminPortal ? 'admin@sena.edu.co' : 'tu-correo@soy.sena.edu.co'}
                  className="modern-input w-full pl-10 text-sm"
                />
              </div>
              {mode === 'login' && identifiedUser && (
                identifiedUser.found ? (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 flex items-center justify-between gap-2">
                    <span>
                      Usuario: <strong>{identifiedUser.nombre}</strong>
                    </span>
                    <span className="rounded-md bg-[#006948] px-2 py-0.5 text-[11px] font-bold text-white">
                      {identifiedUser.rol === 'APRENDIZ'
                        ? 'Aprendiz'
                        : identifiedUser.rol === 'INSTRUCTOR'
                        ? 'Instructor'
                        : 'Administrador'}
                    </span>
                  </div>
                ) : (
                  <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                    Este correo no está registrado todavía. Puedes crear tu cuenta en la pestaña{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError(null);
                      }}
                      className="font-bold text-[#2563EB] underline cursor-pointer"
                    >
                      {isAdminPortal ? 'Crear usuario' : 'Crear cuenta'}
                    </button>
                    .
                  </p>
                )
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <label htmlFor="auth-password" className="block text-sm font-semibold text-slate-300">
                  Contraseña
                </label>
                {mode === 'login' && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setRecoverTab('account');
                        setMode('recover');
                        setOtpSent(false);
                        setFoundHint(null);
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-xs font-semibold text-slate-600 hover:text-brand-700 hover:underline cursor-pointer"
                    >
                      ¿Olvidaste tu usuario?
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoverTab('password');
                        setMode('recover');
                        setOtpSent(false);
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-xs font-semibold text-brand-700 hover:underline cursor-pointer"
                    >
                      ¿Olvidaste tu contraseña?
                    </button>
                  </div>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  enterKeyHint="done"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="modern-input w-full pl-10 pr-11 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-100 cursor-pointer p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {mode === 'register' && (
                <p className="text-[11px] text-slate-400">
                  Mínimo 8 caracteres, con mayúscula, minúscula y número.
                </p>
              )}
            </div>

            {!isAdminPortal && mode === 'login' && (
              <label className="campus-remember">
                <input type="checkbox" checked={rememberEmail} onChange={(event) => setRememberEmail(event.target.checked)} />
                Recordar mi sesión en este dispositivo
              </label>
            )}

            <button
              type="submit"
              disabled={lockSecondsLeft > 0}
              className={`w-full h-12 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                lockSecondsLeft > 0
                  ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-md shadow-blue-500/25'
              }`}
            >
              {mode === 'register' ? (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>Crear cuenta e ingresar</span>
                </>
              ) : (
                <span>Ingresar al sistema</span>
              )}
            </button>
          </form>
        )}

        {/* Quick Demo Access */}
        {!requireServerAccounts && !isAdminPortal && mode !== 'recover' && (
          <div className="pt-4 border-t border-slate-200 space-y-2.5">
            <p className="text-[11px] text-center text-slate-500 uppercase tracking-wider font-bold">
              Acceso rápido a perfiles de prueba
            </p>
            <div className="campus-demo-role-grid">
              <button
                type="button"
                onClick={() => handleQuickDemo('APRENDIZ')}
                className="campus-demo-role-btn"
                title="Ingresar como aprendiz de prueba"
              >
                <GraduationCap className="size-4 text-[#39a900]" />
                <strong>Aprendiz</strong>
                <span>Valeria Gómez</span>
              </button>
              <button
                type="button"
                onClick={() => handleQuickDemo('INSTRUCTOR')}
                className="campus-demo-role-btn"
                title="Ingresar como instructor de prueba"
              >
                <User className="size-4 text-[#00324d]" />
                <strong>Instructor</strong>
                <span>Ing. Restrepo</span>
              </button>
            </div>
          </div>
        )}
        {!isAdminPortal && mode !== 'recover' && (
          <div className="pt-2 text-center">
            <a
              href="/"
              className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#2563EB] transition-colors"
            >
              <ArrowLeft className="size-3.5" />
              <span>Volver a la página principal</span>
            </a>
          </div>
        )}
      </section>
    </div>
  );
};
