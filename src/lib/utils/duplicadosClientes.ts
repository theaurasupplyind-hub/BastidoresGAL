import type { Cliente } from '$lib/types';

// ── Detección de posibles clientes duplicados ───────────────────────────────
// Un mismo cliente cargado con otro nombre o teléfono termina con una sola
// compra. Acá solo se generan CANDIDATOS con su motivo; la decisión final
// (fusionar o descartar) siempre la toma el usuario.

export interface ClienteCandidato {
  cliente: Cliente;
  motivos: string[];
  score: number;
}

const TITULOS = new Set(['sr', 'sra', 'srta', 'dr', 'dra']);

export function parKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/** Normaliza un teléfono argentino a dígitos sin prefijo país/9/0. '' si es inválido. */
export function normalizarTelefono(raw: string | null | undefined): string {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  d = d.replace(/^0+/, '');
  if (d.startsWith('54') && d.length >= 11) {
    d = d.slice(2);
    if (d.startsWith('9') && d.length >= 11) d = d.slice(1);
  }
  d = d.replace(/^0+/, '');
  return d.length >= 8 ? d : '';
}

export function normalizarNombre(raw: string | null | undefined): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñü]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t && !TITULOS.has(t))
    .join(' ');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array<number>(n + 1);
  let cur = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

export function similitud(a: string, b: string): number {
  if (!a && !b) return 1;
  const max = Math.max(a.length, b.length);
  if (!max) return 1;
  return 1 - levenshtein(a, b) / max;
}

function tokenCompatible(a: string, b: string): boolean {
  if (a === b) return true;
  // Iniciales: "Silvia U" vs "Silvia O" (o "Silvia Ochoa").
  if (a.length === 1 || b.length === 1) {
    if (a.length === 1 && b.length === 1) return true;
    const short = a.length === 1 ? a : b;
    const long = a.length === 1 ? b : a;
    return long.startsWith(short);
  }
  return similitud(a, b) >= 0.78;
}

/** true si los dos nombres normalizados parecen la misma persona. */
export function nombresParecidos(aRaw: string, bRaw: string): boolean {
  const a = normalizarNombre(aRaw);
  const b = normalizarNombre(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;
  const ca = a.replace(/\s+/g, '');
  const cb = b.replace(/\s+/g, '');
  if (ca.length >= 4 && cb.length >= 4 && similitud(ca, cb) >= 0.82) return true;

  const ta = a.split(' ');
  const tb = b.split(' ');
  const minLen = Math.min(ta.length, tb.length);
  if (minLen === 0) return false;
  // El primer nombre debe coincidir (no alcanza con que sean parecidos).
  if (ta[0] !== tb[0] || ta[0].length < 3) return false;
  for (let i = 1; i < minLen; i++) {
    if (!tokenCompatible(ta[i], tb[i])) return false;
  }
  // "Silvia" vs "Silvia U": el nombre corto es prefijo del largo.
  return true;
}

export function telefonosIguales(aRaw: string, bRaw: string): boolean {
  const a = normalizarTelefono(aRaw);
  const b = normalizarTelefono(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;
  const min = Math.min(a.length, b.length);
  return min >= 8 && (a.endsWith(b) || b.endsWith(a));
}

/** IDs de clientes que tienen otro cliente con nombre parecido (para el filtro). */
export function clientesConNombreParecido(todos: Cliente[]): Set<number> {
  const out = new Set<number>();
  const buckets = new Map<string, Cliente[]>();
  for (const c of todos) {
    const norm = normalizarNombre(c.nombre);
    if (!norm) continue;
    const key = norm.replace(/\s+/g, '')[0] ?? '';
    const arr = buckets.get(key);
    if (arr) arr.push(c);
    else buckets.set(key, [c]);
  }
  for (const arr of buckets.values()) {
    if (arr.length < 2) continue;
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        if (nombresParecidos(arr[i].nombre, arr[j].nombre)) {
          out.add(arr[i].id);
          out.add(arr[j].id);
        }
      }
    }
  }
  return out;
}

export function motivosCoincidencia(a: Cliente, b: Cliente): string[] {
  const motivos: string[] = [];
  if (telefonosIguales(a.telefono, b.telefono)) motivos.push('Mismo teléfono');
  if (nombresParecidos(a.nombre, b.nombre)) motivos.push('Nombre parecido');
  return motivos;
}

export function buscarCandidatosDuplicado(
  cliente: Cliente,
  todos: Cliente[],
  descartados: Set<string>,
): ClienteCandidato[] {
  const out: ClienteCandidato[] = [];
  for (const otro of todos) {
    if (otro.id === cliente.id) continue;
    if (descartados.has(parKey(cliente.id, otro.id))) continue;
    const motivos = motivosCoincidencia(cliente, otro);
    if (motivos.length === 0) continue;
    const score = (motivos.includes('Mismo teléfono') ? 2 : 0) +
      (motivos.includes('Nombre parecido') ? 1 : 0);
    out.push({ cliente: otro, motivos, score });
  }
  return out.sort((a, b) => b.score - a.score || a.cliente.nombre.localeCompare(b.cliente.nombre));
}
