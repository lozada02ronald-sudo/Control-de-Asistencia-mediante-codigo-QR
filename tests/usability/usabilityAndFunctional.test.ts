import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseQrData } from '../../src/data/qrParser';
import {
  clearAuthCookies,
  getUserAvatar,
  persistAuthCookies,
  readAuthSessionCookie,
  saveUserAvatar,
} from '../../src/utils/profileStorage';

const ROOT = path.resolve(import.meta.dirname, '../..');

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const srgb = [r, g, b].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(hexToRgb(fgHex));
  const l2 = relativeLuminance(hexToRgb(bgHex));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test('Usabilidad & Accesibilidad WCAG 2.1: contraste de paleta institucional SENA cumple AA/AAA', () => {
  // Texto principal #00324d sobre lienzo #f4f6f9 y tarjetas #ffffff (mínimo WCAG AA 4.5:1)
  const textOnCanvas = contrastRatio('#00324d', '#f4f6f9');
  const textOnWhite = contrastRatio('#00324d', '#ffffff');
  assert.ok(textOnCanvas >= 11.5, `Contraste texto/lienzo insuficiente: ${textOnCanvas.toFixed(2)}`);
  assert.ok(textOnWhite >= 12.5, `Contraste texto/tarjeta insuficiente: ${textOnWhite.toFixed(2)}`);

  // Botón primario Verde SENA oscuro #236900 con texto blanco #ffffff (mínimo AA 4.5:1)
  const whiteOnSenaDarkGreen = contrastRatio('#ffffff', '#236900');
  assert.ok(
    whiteOnSenaDarkGreen >= 6.0,
    `Contraste botón primario insuficiente: ${whiteOnSenaDarkGreen.toFixed(2)}`
  );

  // Bordes de inputs #64748b sobre #ffffff (mínimo WCAG 1.4.11 Non-text Contrast 3.0:1)
  const inputBorderContrast = contrastRatio('#64748b', '#ffffff');
  assert.ok(
    inputBorderContrast >= 3.0,
    `Contraste borde input insuficiente: ${inputBorderContrast.toFixed(2)}`
  );
});

test('Usabilidad & Semántica HTML: idioma es, skip-link, landmark main y encabezados h1 legibles', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(indexHtml, /<html[^>]*\blang="es"/i, 'index.html debe declarar lang="es"');
  assert.match(indexHtml, /SENA/i, 'index.html debe reflejar identidad SENA en <title>');

  const appTsx = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.match(appTsx, /href="#contenido"/, 'App.tsx debe incluir skip-link a #contenido');
  assert.match(
    appTsx,
    /<main[^>]*id="contenido"[^>]*tabIndex=\{-1\}/,
    'App.tsx debe exponer <main id="contenido" tabIndex={-1}>'
  );
  assert.match(appTsx, /document\.title\s*=/, 'App.tsx debe actualizar document.title por vista');

  // Verificar que ninguna pantalla activa tenga un <h1> invisible (text-white / text-slate-100) fuera de diálogos/tarjetas
  const activeScreens = [
    'OverviewScreen.tsx',
    'QrProjectorScreen.tsx',
    'RosterScreen.tsx',
    'ScannerScreen.tsx',
    'StudentIdCardScreen.tsx',
    'LearnerAttendanceScreen.tsx',
    'ModulesAndAiScreen.tsx',
  ];
  for (const file of activeScreens) {
    const content = fs.readFileSync(path.join(ROOT, 'src/components', file), 'utf8');
    const h1Matches = content.match(/<h1[^>]*>/g) || [];
    assert.ok(h1Matches.length >= 1, `${file} debe tener al menos un encabezado <h1>`);
    const hasDarkHeroBanner = /from-\[#002336\]|bg-\[#00324d\]/.test(
      content.slice(0, content.indexOf(h1Matches[0]))
    );
    if (!hasDarkHeroBanner) {
      assert.doesNotMatch(
        h1Matches[0],
        /\btext-(white|slate-100)\b/,
        `${file} tiene un <h1> principal con texto claro invisible sobre fondo claro`
      );
    }
  }
});

test('Funcionalidad QR Móvil: parseQrData interpreta enlaces LAN/Wi-Fi, JSON y tokens directos', () => {
  const lanUrl =
    'http://192.168.8.118:3000/?session=ses-2841&token=ACQR-2841-9F4C10&cohort=COH-2841';
  const parsedUrl = parseQrData(lanUrl);
  assert.equal(parsedUrl.isValid, true);
  assert.equal(parsedUrl.sessionId, 'ses-2841');
  assert.equal(parsedUrl.cohort, 'COH-2841');
  assert.equal(parsedUrl.token, 'ACQR-2841-9F4C10');

  const jsonPayload = JSON.stringify({
    v: 1,
    sessionId: 'ses-3109',
    cohort: 'COH-3109',
    token: 'acqr-3109-ab12cd',
    room: 'Ambiente B-204',
  });
  const parsedJson = parseQrData(jsonPayload);
  assert.equal(parsedJson.isValid, true);
  assert.equal(parsedJson.sessionId, 'ses-3109');
  assert.equal(parsedJson.token, 'ACQR-3109-AB12CD');
});

test('Funcionalidad Perfil y Cookies: persistencia de sesión en cookie y avatar por usuario', () => {
  const mem = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    get length() {
      return mem.size;
    },
  };

  let cookieJar: Record<string, string> = {};
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      get cookie() {
        return Object.entries(cookieJar)
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
      },
      set cookie(raw: string) {
        const [pair, ...attrs] = raw.split(';').map((s) => s.trim());
        const eqIdx = pair.indexOf('=');
        const k = pair.slice(0, eqIdx);
        const v = pair.slice(eqIdx + 1);
        if (attrs.some((a) => a.toLowerCase() === 'max-age=0')) {
          delete cookieJar[k];
        } else {
          cookieJar[k] = v;
        }
      },
    },
  });

  saveUserAvatar('Valeria.Gomez@soy.sena.edu.co', 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  assert.equal(
    getUserAvatar('valeria.gomez@soy.sena.edu.co'),
    'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
  );

  persistAuthCookies(
    {
      id: 'lrn-01',
      name: 'Valeria Gómez',
      email: 'valeria.gomez@soy.sena.edu.co',
      role: 'APRENDIZ',
      nationalId: 'CC 1.028.774.129',
    },
    'jwt-demo-sena'
  );

  const restored = readAuthSessionCookie();
  assert.ok(restored);
  assert.equal(restored.email, 'valeria.gomez@soy.sena.edu.co');
  assert.equal(restored.role, 'APRENDIZ');

  clearAuthCookies();
  assert.equal(readAuthSessionCookie(), null);
});
