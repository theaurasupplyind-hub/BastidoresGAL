// Helpers de formato y fechas para el prototipo de Estadísticas (lab).
// Nada de esto entra al build de la app: es el banco de pruebas visual.

export const DIA_MS = 86_400_000;

export const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const MESES_LARGOS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

export function startOfDay(d: Date): Date {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c;
}

export function endOfDay(d: Date): Date {
  const c = new Date(d);
  c.setHours(23, 59, 59, 999);
  return c;
}

export function addDays(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}

export function diffDays(a: Date, b: Date): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DIA_MS);
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseDayKey(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function lunesDe(d: Date): Date {
  const c = startOfDay(d);
  const offset = (c.getDay() + 6) % 7;
  c.setDate(c.getDate() - offset);
  return c;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function fmtDayShort(d: Date): string {
  return `${d.getDate()} ${MESES_CORTOS[d.getMonth()]}`;
}

export function fmtDayMonth(d: Date): string {
  return `${d.getDate()} ${cap(MESES_CORTOS[d.getMonth()])}`;
}

export function fmtMonthShort(d: Date): string {
  return `${cap(MESES_CORTOS[d.getMonth()])} ${d.getFullYear()}`;
}

export function fmtDateLong(d: Date): string {
  return `${d.getDate()} ${MESES_CORTOS[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtDateNumeric(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(-2)}`;
}

export function fmtRange(a: Date, b: Date): string {
  if (dayKey(a) === dayKey(b)) return fmtDateLong(a);
  const sameYear = a.getFullYear() === b.getFullYear();
  return sameYear ? `${fmtDayShort(a)} – ${fmtDateLong(b)}` : `${fmtDateLong(a)} – ${fmtDateLong(b)}`;
}

export function norm(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

// ── Números ────────────────────────────────────────────────────────────────

const NBSP = '\u00a0';

export function fmtInt(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return Math.round(n).toLocaleString('es-AR');
}

export function fmtDec(n: number, dec = 1): string {
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

export function fmtMoney(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return `$${NBSP}${Math.round(n).toLocaleString('es-AR')}`;
}

/** Para ejes y etiquetas donde el espacio manda. Ej: $ 4,2 M / $ 850 k. */
export function fmtMoneyCompact(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${NBSP}${fmtDec(n / 1_000_000, 1)}${NBSP}M`;
  if (abs >= 1_000) return `$${NBSP}${Math.round(n / 1_000)}${NBSP}k`;
  return `$${NBSP}${Math.round(n)}`;
}

/** Texto con signo y coma decimal: +12,4% / -3,1% / 0,0%. */
export function fmtSignedPct(n: number, dec = 1): string {
  if (!Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${sign}${fmtDec(Math.abs(n), dec)}%`;
}

export function fmtPct(n: number, dec = 1): string {
  if (!Number.isFinite(n)) return '—';
  return `${fmtDec(n, dec)}%`;
}

export function fmtDays(n: number | null, dec = 1): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${fmtDec(n, dec)}${NBSP}d`;
}

export function fmtSignedDays(n: number, dec = 1): string {
  if (!Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${sign}${fmtDec(Math.abs(n), dec)}${NBSP}d`;
}

export function pctChange(cur: number, prev: number | null | undefined): number | null {
  if (prev == null || !Number.isFinite(prev) || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

/** Promedio simple. */
export function media(vals: number[]): number {
  if (!vals.length) return 0;
  let s = 0;
  for (const v of vals) s += v;
  return s / vals.length;
}

/** Cuantil con interpolación lineal (q entre 0 y 1). */
export function cuantil(valsOrdenados: number[], q: number): number | null {
  const n = valsOrdenados.length;
  if (!n) return null;
  if (n === 1) return valsOrdenados[0];
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return valsOrdenados[lo];
  return valsOrdenados[lo] + (valsOrdenados[hi] - valsOrdenados[lo]) * (pos - lo);
}
