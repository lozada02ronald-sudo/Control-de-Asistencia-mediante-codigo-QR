const AVATARS_STORAGE_KEY = 'acadeqr_user_avatars_v1';
export const SESSION_COOKIE_NAME = 'acadeqr_session_user';
export const JWT_COOKIE_NAME = 'acadeqr_jwt_token';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export async function resizeImageToDataUrl(
  file: File,
  maxSize = 240,
  quality = 0.82
): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Formato no compatible. Usa una imagen JPG, PNG o WebP.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('La imagen supera el límite de 5 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
      image.src = objectUrl;
    });

    const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo inicializar el procesador de imagen.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function loadAvatarMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(AVATARS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return {};
}

export function saveUserAvatar(key: string, dataUrl: string): void {
  const normalized = key.trim().toLowerCase();
  if (!normalized || !dataUrl) return;
  try {
    const map = loadAvatarMap();
    map[normalized] = dataUrl;
    localStorage.setItem(AVATARS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

export function getUserAvatar(key?: string | null): string | undefined {
  if (!key) return undefined;
  const normalized = key.trim().toLowerCase();
  if (!normalized) return undefined;
  const map = loadAvatarMap();
  return map[normalized];
}

export function setCookie(name: string, value: string, maxAgeSeconds = 86400): void {
  if (typeof document === 'undefined') return;
  const secure =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
}

export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${encodeURIComponent(name)}=`;
  const parts = document.cookie.split(';');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (part.startsWith(prefix)) {
      return decodeURIComponent(part.slice(prefix.length));
    }
  }
  return null;
}

export function deleteCookie(name: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${encodeURIComponent(name)}=; Path=/; Max-Age=0; SameSite=Lax`;
}

export interface CookieUserPayload {
  id: string;
  name: string;
  email: string;
  role: 'APRENDIZ' | 'INSTRUCTOR' | 'ADMIN';
  nationalId?: string;
  ficha?: string;
  programId?: string;
  programName?: string;
  campus?: string;
}

export function persistAuthCookies(user: CookieUserPayload, jwtToken?: string | null): void {
  const compact: CookieUserPayload = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    nationalId: user.nationalId,
    ficha: user.ficha,
    programId: user.programId,
    programName: user.programName,
    campus: user.campus,
  };
  setCookie(SESSION_COOKIE_NAME, JSON.stringify(compact), 86400);
  if (jwtToken) {
    setCookie(JWT_COOKIE_NAME, jwtToken, 86400);
  }
}

export function readAuthSessionCookie(): CookieUserPayload | null {
  try {
    const raw = getCookie(SESSION_COOKIE_NAME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CookieUserPayload;
    if (parsed && parsed.id && parsed.email) {
      return parsed;
    }
  } catch {
    // Ignore malformed cookie
  }
  return null;
}

export function clearAuthCookies(): void {
  deleteCookie(SESSION_COOKIE_NAME);
  deleteCookie(JWT_COOKIE_NAME);
}
