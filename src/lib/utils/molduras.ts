import type { Factura, InvoiceItem } from '$lib/types';

const A4_W_PX = (210 / 25.4) * 96;
const A4_H_PX = (297 / 25.4) * 96;
const PAGE_MARGIN_PX = 5;
const CARD_GAP = 8;

export const PAGE_HEIGHT = Math.floor(A4_H_PX - 2 * PAGE_MARGIN_PX) - 1;
export const PDF_COLUMN_WIDTH_PX = Math.round((A4_W_PX - 2 * PAGE_MARGIN_PX - 10) / 2);

export interface CardItem {
  cantidad: number;
  medida: string;
  tipo: string;
  varilla?: string;
  larguero?: string;
  travesaño?: string;
  isNonMolding?: boolean;
  isTapacanto?: boolean;
  isCirculo?: boolean;
  hasCorrection?: boolean;
  correctionInherited?: boolean;
}

// ── Reglas "Sin materiales" (configurables por keyword) ──
export function normalizeMaterialText(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export type ExcludeRuleInput = string | { keyword?: string; normalized?: string } | null | undefined;

export function isExcludedByKeywords(desc: string, excludeKeywords?: ExcludeRuleInput[]): boolean {
  if (!excludeKeywords || excludeKeywords.length === 0) return false;
  const hay = normalizeMaterialText(desc);
  if (!hay) return false;
  for (const r of excludeKeywords) {
    if (!r) continue;
    const raw = typeof r === 'string' ? r : (r.normalized || r.keyword || '');
    const n = normalizeMaterialText(raw);
    if (!n) continue;
    if (hay.includes(n)) return true;
  }
  return false;
}

// ── Reglas "Ocultos en producción" ──
// Si la descripción matchea, el item no aparece ni en pantalla ni en PDF.
// hiddenKeywords viene del store (backend + local). El fallback cubre el
// caso de store aún no cargado o lista vaciada por el usuario.
const HIDDEN_FALLBACK = ['acrilic', 'descuento', 'rollo'];

export function isHiddenProductionItem(desc: string, hiddenKeywords?: ExcludeRuleInput[]): boolean {
  if (isExcludedByKeywords(desc, hiddenKeywords)) return true;
  const hay = normalizeMaterialText(desc);
  if (!hay) return false;
  for (const kw of HIDDEN_FALLBACK) {
    if (hay.includes(kw)) return true;
  }
  return false;
}

// ── Helpers materiales ──
export function hasMaterialItems(card: { items: CardItem[] }): boolean {
  return card.items.some(it => !it.isNonMolding && !it.isCirculo && !it.isTapacanto);
}
export function shouldHideMaterialsTable(card: { items: CardItem[] }): boolean {
  return !hasMaterialItems(card);
}

// Ítem "descripción sola": 0 unidades y sin medida A x B (ej. "Pitones y
// Alambre"). La fila del resumen ocupa todo el ancho, sin columnas de cantidad.
export function isDescriptionOnlyItem(it: CardItem): boolean {
  if (it.cantidad !== 0) return false;
  return !/^\d+(?:[.,]\d+)?\s*[xX×]\s*\d+(?:[.,]\d+)?/.test(it.medida || '');
}

// Un pedido "solo varilla" (sin largueros ni travesaños) no necesita las
// columnas LARGUERO/TRAV.: se muestran vacías y solo agregan ruido.
// Se ocultan ambos grupos solo si faltan los dos.
export function cardHasLargueroOTravesano(card: { items: CardItem[]; materials?: CardMaterial[] }): boolean {
  if ((card.materials || []).some(m => (m.qty || 0) > 0 && (m.type === 'L' || m.type === 'T'))) return true;
  return card.items.some(it => (it.larguero ?? '') !== '' || (it.travesaño ?? '') !== '');
}

// ── Círculos ──
export function isCirculoDesc(desc: string): boolean {
  return /c[ií]rcul[oa]s?\b/i.test(desc) || /circular/i.test(desc);
}

export function parseCirculoMedida(desc: string): string {
  const m = desc.match(/(\d+(?:[.,]\d+)?)/);
  return m ? `Ø${m[1].replace(',', '.')}` : 'Círculo';
}

// ── Promo ──
export function parsePromoBastidores(desc: string, itemCantidad: number): number | null {
  const m = desc.match(/promo[^0-9]*(\d+)\s*[xX×]\s*(\d+)/i);
  if (!m) return null;
  const perUnit = parseInt(m[1], 10);
  if (isNaN(perUnit) || perUnit <= 0) return null;
  return perUnit * (itemCantidad || 1);
}

// Formatos aceptados: "160 x 150" y "67 x 67 x 4". El tercer número es el
// grosor del perfil: es solo informativo, no entra en la fórmula de materiales.
const DIMS_3_RE = /(\d+(?:[.,]\d+)?)\s*[xX×]\s*(\d+(?:[.,]\d+)?)(?:\s*[xX×]\s*(\d+(?:[.,]\d+)?))?/;

export interface ParsedDims3 {
  w: number;
  h: number;
  grosor: number | null;
  raw: string;
}

function parseNum(v: string | undefined): number {
  const n = v === undefined ? NaN : parseFloat(v.replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

export function parseDims3(desc: string): ParsedDims3 | null {
  const m = (desc || '').match(DIMS_3_RE);
  if (!m) return null;
  const grosor = parseNum(m[3]);
  return {
    w: parseNum(m[1]),
    h: parseNum(m[2]),
    grosor: Number.isNaN(grosor) ? null : grosor,
    raw: m[0],
  };
}

export function formatMedida(w: number, h: number, grosor?: number | null): string {
  return grosor != null ? `${w}x${h}x${grosor}` : `${w}x${h}`;
}

// Quita la medida y el relleno habitual ("bastidor", "cm", comillas) del texto.
function stripDimsText(text: string, raw: string): string {
  return text
    .replace(raw, ' ')
    .replace(/bastidor|cm|["]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractBastidorDimsFromDesc(desc: string): { w: number; h: number; grosor: number | null } | null {
  // El par "N x M" de la promo no es la medida del bastidor: se lo excluye por
  // posición (el que viene tras "promo"), no por tamaño. El filtro anterior
  // (>= 15) descartaba bastidores chicos reales como 10x10.
  const promoM = desc.match(/promo[^0-9]*\d+\s*[xX×]\s*\d+/i);
  const promoStart = promoM?.index ?? -1;
  const promoEnd = promoM && promoM.index !== undefined ? promoM.index + promoM[0].length : -1;
  const all = [...desc.matchAll(new RegExp(DIMS_3_RE.source, 'g'))]
    .filter(c => !((c.index ?? -1) >= promoStart && (c.index ?? -1) < promoEnd));
  const real = all
    .map(c => {
      const grosor = parseNum(c[3]);
      return {
        w: parseNum(c[1]),
        h: parseNum(c[2]),
        grosor: Number.isNaN(grosor) ? null : grosor,
      };
    })
    .filter(d => Number.isFinite(d.w) && Number.isFinite(d.h) && d.w > 0 && d.h > 0);
  if (real.length > 0) return real[real.length - 1];
  return null;
}

export interface PromoConfirmInfo {
  descripcion: string;
  cantidad: number;
  n: number | null;
  m: number | null;
  effQty: number | null;
  dims: { w: number; h: number; grosor: number | null } | null;
}

// Por ahora la única promo aceptada sin preguntar es "Promo 2 x 1". Cualquier
// otra promo (o una sin N x M interpretable) devuelve la info para que
// Facturación pida confirmación mostrando el cálculo: en producción se hacen
// N bastidores por unidad (N x cantidad del ítem).
export function promoRequiereConfirmacion(desc: string, itemCantidad: number): PromoConfirmInfo | null {
  if (!/promo/i.test(desc)) return null;
  const m = desc.match(/promo[^0-9]*(\d+)\s*[xX×]\s*(\d+)/i);
  const n = m ? parseInt(m[1], 10) : null;
  const mm = m ? parseInt(m[2], 10) : null;
  if (n === 2 && mm === 1) return null;
  return {
    descripcion: desc,
    cantidad: itemCantidad || 1,
    n,
    m: mm,
    effQty: parsePromoBastidores(desc, itemCantidad),
    dims: extractBastidorDimsFromDesc(desc),
  };
}

export interface CardMaterial {
  type: string;
  qty: number;
  cm: number;
}

export const typeLabel: Record<string, string> = {
  V: 'Varilla',
  L: 'Larguero',
  T: 'Traves.',
};

export function syncItemStrings(item: CardItem, mats: CardMaterial[]): void {
  item.varilla = mats.filter(m => m.type === 'V').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined;
  item.larguero = mats.filter(m => m.type === 'L').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined;
  item.travesaño = mats.filter(m => m.type === 'T').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined;
}

export function parse2DItem(desc: string): { w: number; h: number; grosor: number | null; label: string } | null {
  const dims = parseDims3(desc);
  if (!dims) return null;
  const rest = stripDimsText(desc, dims.raw);
  return { w: dims.w, h: dims.h, grosor: dims.grosor, label: rest || 'Marco' };
}

// ── Fórmula de molduras configurable por el usuario ──
// Los defaults reproducen la regla histórica de taller. La config puede venir
// del backend compartido o de la caché local (stock molduraFormula.ts).
export interface MolduraLargueroRule {
  from: number;
  to: number | null;
  qty: number;
  shortMin?: number | null;
}
export interface MolduraFilaRule {
  from: number;
  to: number | null;
  filas: number;
}
export interface MolduraFormulaConfig {
  version: number;
  largueros: MolduraLargueroRule[];
  filas: MolduraFilaRule[];
  largueroOffset: number;
  travesanoOffset: number;
  grosorLarguero: number;
}

export const DEFAULT_MOLDURA_FORMULA: MolduraFormulaConfig = {
  version: 1,
  largueros: [
    { from: 75, to: 85, qty: 1, shortMin: 50 },
    { from: 85, to: 130, qty: 1 },
    { from: 130, to: 210, qty: 2 },
    { from: 210, to: null, qty: 3 },
  ],
  filas: [
    { from: 90, to: 130, filas: 1 },
    { from: 130, to: null, filas: 2 },
  ],
  largueroOffset: 5.2,
  // Descuento del travesaño = travesanoOffset + largueros × grosorLarguero.
  // Reproduce los valores históricos: 9.0 (1L) · 12.8 (2L) · 16.6 (3L).
  travesanoOffset: 5.2,
  grosorLarguero: 3.8,
};

function cfgNum(v: unknown, d: number): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : d;
}

function cfgTo(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

export function cloneMolduraFormula(cfg: MolduraFormulaConfig = DEFAULT_MOLDURA_FORMULA): MolduraFormulaConfig {
  return {
    version: cfg.version ?? 1,
    largueros: cfg.largueros.map(r => ({ from: r.from, to: r.to, qty: r.qty, shortMin: r.shortMin ?? null })),
    filas: cfg.filas.map(r => ({ from: r.from, to: r.to, filas: r.filas })),
    largueroOffset: cfg.largueroOffset,
    travesanoOffset: cfg.travesanoOffset,
    grosorLarguero: cfg.grosorLarguero,
  };
}

export function normalizeMolduraFormulaConfig(input: unknown): MolduraFormulaConfig {
  const d = DEFAULT_MOLDURA_FORMULA;
  const o = (input && typeof input === 'object') ? input as Record<string, any> : {};
  const def = cloneMolduraFormula(d);

  const largueros: MolduraLargueroRule[] = Array.isArray(o.largueros) && o.largueros.length
    ? o.largueros.map((r: any) => ({
        from: cfgNum(r?.from, 0),
        to: cfgTo(r?.to),
        qty: Math.max(0, Math.round(cfgNum(r?.qty, 0))),
        shortMin: cfgTo(r?.shortMin),
      }))
    : def.largueros;

  const filas: MolduraFilaRule[] = Array.isArray(o.filas) && o.filas.length
    ? o.filas.map((r: any) => ({
        from: cfgNum(r?.from, 0),
        to: cfgTo(r?.to),
        filas: Math.max(0, Math.round(cfgNum(r?.filas, 0))),
      }))
    : def.filas;

  return {
    version: Math.max(1, Math.round(cfgNum(o.version, 1))),
    largueros: largueros.length ? largueros : def.largueros,
    filas: filas.length ? filas : def.filas,
    largueroOffset: cfgNum(o.largueroOffset, d.largueroOffset),
    travesanoOffset: cfgNum(o.travesanoOffset, d.travesanoOffset),
    grosorLarguero: cfgNum(o.grosorLarguero, d.grosorLarguero),
  };
}

let molduraFormulaCfg: MolduraFormulaConfig = cloneMolduraFormula(DEFAULT_MOLDURA_FORMULA);

export function getMolduraFormulaConfig(): MolduraFormulaConfig {
  return molduraFormulaCfg;
}

export function setMolduraFormulaConfig(cfg: MolduraFormulaConfig | null | undefined): MolduraFormulaConfig {
  molduraFormulaCfg = normalizeMolduraFormulaConfig(cfg);
  return molduraFormulaCfg;
}

// Evaluadores puros (no tocan el estado global; sirven para el preview del editor).
export function evalLargueros(cfg: MolduraFormulaConfig, longer: number, shorter?: number): number {
  for (const r of cfg.largueros) {
    if (longer < r.from) continue;
    if (r.to != null && longer >= r.to) continue;
    if (r.shortMin != null && (shorter === undefined || shorter < r.shortMin)) continue;
    return Math.max(0, Math.round(r.qty));
  }
  return 0;
}

export function evalFilas(cfg: MolduraFormulaConfig, shorter: number): number {
  for (const r of cfg.filas) {
    if (shorter < r.from) continue;
    if (r.to != null && shorter >= r.to) continue;
    return Math.max(0, Math.round(r.filas));
  }
  return 0;
}

export function evalLarCm(cfg: MolduraFormulaConfig, shorter: number): number {
  return Math.round((shorter - cfg.largueroOffset) * 10) / 10;
}

export function evalTravCm(cfg: MolduraFormulaConfig, longer: number, largueros: number, filas: number): number {
  if (largueros <= 0 || filas <= 0) return 0;
  const divisiones = largueros + 1;
  const descuento = cfg.travesanoOffset + largueros * cfg.grosorLarguero;
  return Math.trunc(((longer - descuento) / divisiones) * 10) / 10;
}

function largueroCount(longer: number, shorter?: number): number {
  return evalLargueros(molduraFormulaCfg, longer, shorter);
}

function filaCount(shorter: number): number {
  return evalFilas(molduraFormulaCfg, shorter);
}

export function computeLarCm(shorter: number): number {
  return evalLarCm(molduraFormulaCfg, shorter);
}

export function computeTravCm(longer: number, largueros: number, filas: number): number {
  return evalTravCm(molduraFormulaCfg, longer, largueros, filas);
}

export interface MolduraFormula {
  varillas: CardMaterial[];
  largueros: CardMaterial[];
  travesanos: CardMaterial[];
  larguero_count: number;
  filas: number;
  larguero_cm: number;
  travesano_cm: number;
}

export function getMolduraFormula(w: number, h: number, qty: number = 1): MolduraFormula {
  const longer = Math.max(w, h);
  const shorter = Math.min(w, h);
  const largueros = largueroCount(longer, shorter);
  const filas = filaCount(shorter);
  const larguero_cm = computeLarCm(shorter);

  const varillas: CardMaterial[] = [
    { type: 'V', qty: 2 * qty, cm: w },
    { type: 'V', qty: 2 * qty, cm: h },
  ];

  const largueroMats: CardMaterial[] = [];
  const travesanoMats: CardMaterial[] = [];
  let travesano_cm = 0;

  if (largueros > 0) {
    largueroMats.push({ type: 'L', qty: largueros * qty, cm: larguero_cm });
    if (filas > 0) {
      travesano_cm = computeTravCm(longer, largueros, filas);
      travesanoMats.push({ type: 'T', qty: filas * (largueros + 1) * qty, cm: travesano_cm });
    }
  }

  return {
    varillas,
    largueros: largueroMats,
    travesanos: travesanoMats,
    larguero_count: largueros,
    filas,
    larguero_cm,
    travesano_cm,
  };
}

export function calcMaterials(w: number, h: number, qty: number): CardMaterial[] {
  const { varillas, largueros, travesanos } = getMolduraFormula(w, h, qty);
  return [...varillas, ...largueros, ...travesanos];
}

export interface MolduraCorrectionData {
  larguero_qty: number;
  larguero_cm: number;
  travesano_qty: number;
  travesano_cm: number;
}

export function applyCorrection(materials: CardMaterial[], correction: MolduraCorrectionData): CardMaterial[] {
  const filtered = materials.filter(m => m.type === 'V');
  if (correction.larguero_qty > 0) {
    filtered.push({ type: 'L', qty: correction.larguero_qty, cm: correction.larguero_cm });
  }
  if (correction.travesano_qty > 0) {
    filtered.push({ type: 'T', qty: correction.travesano_qty, cm: correction.travesano_cm });
  }
  return filtered;
}

export function consolidateMaterials(items: CardMaterial[]): CardMaterial[] {
  const keyed = new Map<string, CardMaterial>();
  for (const m of items) {
    const key = `${m.type}_${m.cm}`;
    const existing = keyed.get(key);
    if (existing) {
      existing.qty += m.qty;
    } else {
      keyed.set(key, { ...m });
    }
  }
  return Array.from(keyed.values());
}

export function groupMaterials(materials: CardMaterial[]): Array<Record<string, CardMaterial>> {
  const byType: Record<string, CardMaterial[]> = { V: [], L: [], T: [] };
  for (const m of materials) {
    if (byType[m.type]) byType[m.type].push(m);
  }
  const maxRows = Math.max(byType.V.length, byType.L.length, byType.T.length);
  const rows: Array<Record<string, CardMaterial>> = [];
  for (let i = 0; i < maxRows; i++) {
    const row: Record<string, CardMaterial> = {};
    for (const t of ['V', 'L', 'T'] as const) {
      row[t] = byType[t][i];
    }
    rows.push(row);
  }
  return rows;
}

export function colHeight(card: { items: CardItem[]; materials: CardMaterial[] }): number {
  const g = groupMaterials(card.materials).length;
  return 44 * card.items.length + 32 * g + 124;
}

export interface LayoutCard {
  item: MeasurableCard;
  idx: number;
}

export interface PagedPage {
  left: LayoutCard[];
  right: LayoutCard[];
}

function cardHeightAt(c: LayoutCard, heights: number[]): number {
  const m = heights[c.idx];
  return m !== undefined && m > 0 ? m : colHeight(c.item);
}

export function columnHeight(list: LayoutCard[], heights: number[]): number {
  const sum = list.reduce((s, c) => s + cardHeightAt(c, heights), 0);
  return sum + (list.length > 0 ? (list.length - 1) * CARD_GAP : 0);
}

export function buildPagedLayout(cards: MeasurableCard[], heights: number[]): PagedPage[] {
  const indexed: LayoutCard[] = cards
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => cardHeightAt(b, heights) - cardHeightAt(a, heights) || a.idx - b.idx);

  const pages: PagedPage[] = [];

  for (const c of indexed) {
    const cardH = cardHeightAt(c, heights);

    if (cardH > PAGE_HEIGHT) {
      pages.push({ left: [c], right: [] });
      continue;
    }

    let best: { page: PagedPage; col: 'left' | 'right'; leftover: number } | null = null;
    for (const page of pages) {
      for (const col of ['left', 'right'] as const) {
        const used = columnHeight(page[col], heights);
        const gap = page[col].length > 0 ? CARD_GAP : 0;
        const total = used + gap + cardH;
        if (total > PAGE_HEIGHT) continue;
        const leftover = PAGE_HEIGHT - total;
        if (!best || leftover < best.leftover || (leftover === best.leftover && col === 'left')) {
          best = { page, col, leftover };
        }
      }
    }

    if (best) {
      best.page[best.col].push(c);
    } else {
      pages.push({ left: [c], right: [] });
    }
  }

  return pages;
}

export function hasMolduraItems(f: Factura, _excludeKeywords?: ExcludeRuleInput[], hiddenKeywords?: ExcludeRuleInput[]): boolean {
  // Nota: la visibilidad de la factura no cambia por reglas exclude;
  // solo se suprimen sus materiales en parseCard. Así una factura solo
  // con Tapiz sigue apareciendo con su descripción en vez de
  // desaparecer silenciosamente.
  // En cambio las reglas "Ocultos en producción" sí quitan visibilidad:
  // esos items no cuentan como moldura.
  if (!f.items || f.items.length === 0) return false;
  const doneSet = new Set<number>();
  try {
    const parsed = JSON.parse(f.items_done || '[]');
    if (Array.isArray(parsed)) parsed.forEach((i: number) => doneSet.add(i));
  } catch {}
  for (let i = 0; i < f.items.length; i++) {
    if (doneSet.has(i)) continue;
    const it = f.items[i];
    const desc = it.descripcion || '';
    if (isHiddenProductionItem(desc, hiddenKeywords)) continue;
    if (isCirculoDesc(desc)) return true;
    if (/promo/i.test(desc) && /promo[^0-9]*\d+\s*[xX×]\s*\d+/i.test(desc)) return true;
    if (parse2DItem(desc)) return true;
  }
  return false;
}

// Tapacanto: la medida va sola a la columna MEDIDA y el resto de la
// descripción (ej. el color) acompaña al tipo.
// "TAPACANTO 160 X 160 BLANCO" -> medida "160x160", tipo "Tapacanto BLANCO"
function buildTapacantoItem(cantidad: number, desc: string): CardItem {
  const dims = parse2DItem(desc);
  if (!dims) {
    return {
      cantidad,
      medida: desc,
      tipo: 'Tapacanto',
      isNonMolding: true,
      isTapacanto: true,
    };
  }
  const extra = dims.label === 'Marco'
    ? ''
    : dims.label.replace(/tapacantos?/gi, ' ').replace(/\s+/g, ' ').trim();
  return {
    cantidad,
    medida: formatMedida(dims.w, dims.h, dims.grosor),
    tipo: extra ? `Tapacanto ${extra}` : 'Tapacanto',
    isNonMolding: true,
    isTapacanto: true,
  };
}

export function parseCard(f: Factura, excludeKeywords?: ExcludeRuleInput[], hiddenKeywords?: ExcludeRuleInput[]): {
  id: number;
  num: string;
  cliente: string;
  entrega: string;
  items: CardItem[];
  materials: CardMaterial[];
} {
  const items: CardItem[] = [];
  const allMats: CardMaterial[] = [];
  const doneSet = new Set<number>();
  try {
    const parsed = JSON.parse(f.items_done || '[]');
    if (Array.isArray(parsed)) parsed.forEach((i: number) => doneSet.add(i));
  } catch {}

  for (let i = 0; i < (f.items || []).length; i++) {
    if (doneSet.has(i)) continue;
    const it = f.items[i];
    const desc = it.descripcion || '';
    // "Ocultos en producción" gana sobre todo: ni fila ni materiales.
    if (isHiddenProductionItem(desc, hiddenKeywords)) continue;

    // Regla configurable "Sin materiales": gana sobre el patrón A x B.
    // Tapacanto/Círculo se conservan con su subtipo para no perder su display.
    if (isExcludedByKeywords(desc, excludeKeywords)) {
      if (/tapacanto/i.test(desc)) {
        items.push(buildTapacantoItem(it.cantidad, desc));
      } else if (isCirculoDesc(desc)) {
        items.push({
          cantidad: it.cantidad,
          medida: parseCirculoMedida(desc),
          tipo: 'Círculo',
          isCirculo: true,
        });
      } else {
        // Sin materiales por regla: se muestra el nombre del producto con su
        // medida, sin repetir datos. Si trae A x B, la medida va a WxH y el
        // tipo lleva solo el resto (ej. "CORTE DE TELA 165 X 400" ->
        // medida "165x400", tipo "CORTE DE TELA"). Sin medida, el tipo queda
        // vacío porque la medida ya es la descripción completa.
        const dims = parse2DItem(desc);
        if (dims && dims.label && dims.label !== 'Marco') {
          items.push({
            cantidad: it.cantidad,
            medida: formatMedida(dims.w, dims.h, dims.grosor),
            tipo: dims.label,
            isNonMolding: true,
          });
        } else if (dims) {
          items.push({
            cantidad: it.cantidad,
            medida: formatMedida(dims.w, dims.h, dims.grosor),
            tipo: desc,
            isNonMolding: true,
          });
        } else {
          items.push({
            cantidad: it.cantidad,
            medida: desc,
            tipo: '',
            isNonMolding: true,
          });
        }
      }
      continue;
    }

    if (/tapacanto/i.test(desc)) {
      items.push(buildTapacantoItem(it.cantidad, desc));
      continue;
    }

    if (isCirculoDesc(desc)) {
      items.push({
        cantidad: it.cantidad,
        medida: parseCirculoMedida(desc),
        tipo: 'Círculo',
        isCirculo: true,
      });
      continue;
    }

    // Promo: promo siempre es N x M + medida de bastidor en cualquier token de la descripción
    if (/promo/i.test(desc)) {
      const promoM = desc.match(/promo[^0-9]*(\d+)\s*[xX×]\s*(\d+)/i);
      const effQty = parsePromoBastidores(desc, it.cantidad);
      const dims = extractBastidorDimsFromDesc(desc);
      if (effQty !== null && dims) {
        const mats = calcMaterials(dims.w, dims.h, effQty);
        const promoLabel = promoM ? `Promo ${promoM[1]}x${promoM[2]}` : 'Promo';
        let cleaned = desc.replace(/promo[^0-9]*\d+\s*[xX×]\s*\d+/gi, ' ');
        const bastidorDims = parseDims3(cleaned);
        cleaned = bastidorDims
          ? stripDimsText(cleaned, bastidorDims.raw)
          : cleaned.replace(/bastidor|cm|["]/gi, ' ').replace(/\s+/g, ' ').trim();
        const tipoLabel = cleaned ? `${promoLabel} · ${cleaned}` : promoLabel;
        items.push({
          cantidad: effQty,
          medida: formatMedida(dims.w, dims.h, dims.grosor),
          tipo: tipoLabel,
          varilla: mats.filter(m => m.type === 'V').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined,
          larguero: mats.filter(m => m.type === 'L').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined,
          travesaño: mats.filter(m => m.type === 'T').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined,
        });
        allMats.push(...mats);
        continue;
      }
      if (effQty !== null) {
        // Promo sin medida bastidor válida: mostrar como producto a hacer sin materiales pero con cantidad efectiva
        const promoLabel2 = promoM ? `Promo ${promoM[1]}x${promoM[2]}` : 'Promo';
        items.push({
          cantidad: effQty,
          medida: desc,
          tipo: promoLabel2,
          isNonMolding: true,
        });
        continue;
      }
    }

    const parsed = parse2DItem(desc);
    if (parsed) {
      const mats = calcMaterials(parsed.w, parsed.h, it.cantidad);
      items.push({
        cantidad: it.cantidad,
        medida: formatMedida(parsed.w, parsed.h, parsed.grosor),
        tipo: parsed.label,
          varilla: mats.filter(m => m.type === 'V').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined,
          larguero: mats.filter(m => m.type === 'L').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined,
          travesaño: mats.filter(m => m.type === 'T').map(m => `${m.qty}x${m.cm}`).join(' ') || undefined,
      });
      allMats.push(...mats);
    } else {
      // Sin A x B: la medida ya es la descripción completa, el tipo queda
      // vacío para no repetir el texto en la fila.
      items.push({
        cantidad: it.cantidad,
        medida: desc,
        tipo: '',
        isNonMolding: true,
      });
    }
  }

  return {
    id: f.id,
    num: f.numero_factura || `ID:${f.id}`,
    cliente: f.cliente_nombre || '',
    entrega: f.estado_entrega || 'PENDIENTE',
    items,
    materials: consolidateMaterials(allMats).sort((a, b) => {
      const order = { V: 0, L: 1, T: 2 };
      return (order[a.type as keyof typeof order] || 0) - (order[b.type as keyof typeof order] || 0);
    }),
  };
}

function parseFirstQty(s?: string): number {
  if (!s) return 0;
  const first = s.split(' ')[0];
  const q = parseFloat(first.split('x')[0]);
  return isNaN(q) ? 0 : q;
}

export function getCortesVarilla(item: {
  medida: string;
  cantidad: number;
  larguero?: string;
  travesaño?: string;
}): { larga: number; corta: number } | null {
  const m = item.medida.match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const w = parseFloat(m[1]);
  const h = parseFloat(m[2]);
  const longer = Math.max(w, h);
  const shorter = Math.min(w, h);
  const qty = item.cantidad || 1;

  let largueros = largueroCount(longer, shorter);
  let filas = filaCount(shorter);

  if (item.larguero !== undefined) {
    largueros = Math.max(0, Math.round(parseFirstQty(item.larguero) / qty));
  }
  if (item.travesaño !== undefined) {
    filas = largueros > 0 ? Math.max(0, Math.round(parseFirstQty(item.travesaño) / (largueros + 1) / qty)) : 0;
  }

  return { larga: largueros, corta: filas };
}

export function calcLargueros(longer: number, shorter?: number): number {
  return largueroCount(longer, shorter);
}

export function calcFilas(shorter: number): number {
  return filaCount(shorter);
}

export function buildFrameSvgForDim(w: number, h: number): string {
  const longer = Math.max(w, h);
  const shorter = Math.min(w, h);
  const largueros = calcLargueros(longer, shorter);
  const filas = calcFilas(shorter);
  const sLarge = Math.max(largueros, 1);

  const base = 240;
  const pad = 24, mrg = 10, legH = 24;

  let iw: number, ih: number;
  if (w >= h) {
    iw = base;
    ih = Math.max(Math.round(base * h / w), 70);
  } else {
    iw = Math.max(Math.round(base * w / h), 70);
    ih = base;
  }

  const vbW = iw + pad * 2;
  const vbH = ih + pad * 2 + legH;

  let lines = '';

  lines += `<rect x="${pad}" y="${pad}" width="${iw}" height="${ih}" fill="none" stroke="#2c3e50" stroke-width="3" rx="4"/>`;

  const alongW = w <= h;

  if (alongW) {
    const segH = (ih - 2 * mrg) / sLarge;
    for (let i = 1; i <= largueros; i++) {
      const y = pad + mrg + i * segH;
      lines += `<line x1="${pad + mrg}" y1="${y}" x2="${pad + iw - mrg}" y2="${y}" stroke="#27ae60" stroke-width="2.5"/>`;
    }
    for (let i = 1; i <= filas; i++) {
      const x = pad + mrg + (i * (iw - 2 * mrg)) / (filas + 1);
      lines += `<line x1="${x}" y1="${pad + mrg}" x2="${x}" y2="${pad + ih - mrg}" stroke="#d35400" stroke-width="2" stroke-dasharray="4 3"/>`;
    }
  } else {
    const segW = (iw - 2 * mrg) / sLarge;
    for (let i = 1; i <= largueros; i++) {
      const x = pad + mrg + i * segW;
      lines += `<line x1="${x}" y1="${pad + mrg}" x2="${x}" y2="${pad + ih - mrg}" stroke="#27ae60" stroke-width="2.5"/>`;
    }
    for (let i = 1; i <= filas; i++) {
      const y = pad + mrg + (i * (ih - 2 * mrg)) / (filas + 1);
      lines += `<line x1="${pad + mrg}" y1="${y}" x2="${pad + iw - mrg}" y2="${y}" stroke="#d35400" stroke-width="2" stroke-dasharray="4 3"/>`;
    }
  }

  const dimText = `${w} × ${h} cm`;
  const legendY = vbH - 10;

  return `<svg viewBox="0 0 ${vbW} ${vbH}" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;max-width:300px;display:block;">
    <rect x="0" y="0" width="${vbW}" height="${vbH}" fill="#fafbfc" rx="6"/>
    ${lines}
    <text x="${pad + iw / 2}" y="${pad - 7}" text-anchor="middle" font-size="10" fill="#888" font-weight="700">${dimText}</text>
    <rect x="${pad}" y="${vbH - 20}" width="72" height="14" rx="4" fill="#eaeaea" opacity="0.95"/>
    <text x="${pad + 6}" y="${legendY}" font-size="9" fill="#2c3e50" font-weight="700">V</text>
    <line x1="${pad + 14}" y1="${legendY - 4}" x2="${pad + 20}" y2="${legendY - 4}" stroke="#2c3e50" stroke-width="2.2"/>
    <text x="${pad + 26}" y="${legendY}" font-size="9" fill="#27ae60" font-weight="700">L</text>
    <line x1="${pad + 34}" y1="${legendY - 4}" x2="${pad + 40}" y2="${legendY - 4}" stroke="#27ae60" stroke-width="2.2"/>
    <text x="${pad + 46}" y="${legendY}" font-size="9" fill="#d35400" font-weight="700">T</text>
    <line x1="${pad + 54}" y1="${legendY - 4}" x2="${pad + 60}" y2="${legendY - 4}" stroke="#d35400" stroke-width="2.2" stroke-dasharray="3 2"/>
  </svg>`;
}

export function buildFrameSvg(items: CardItem[]): string {
  for (const it of items) {
    const m = it.medida.match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/);
    if (m) return buildFrameSvgForDim(parseFloat(m[1]), parseFloat(m[2]));
  }
  return '';
}

const CARD_CSS = `
.card { break-inside: avoid; page-break-inside: avoid; border: 4px solid #000; background: #fff; font-family: Arial, sans-serif; line-height: normal; }
.header { background: #000; color: #fff; text-align: center; }
.client-name { font-size: 26px; font-weight: 900; line-height: 1; text-transform: uppercase; margin-bottom: 3px; }
.order-id { font-size: 14px; color: #ddd; }
.summary-table { width: 100%; border-collapse: collapse; background: #eee; border-bottom: 3px solid #000; }
.summary-table td { padding: 2px; border: 1px solid #444; vertical-align: middle; }
.sum-qty { font-size: 32px; font-weight: 900; text-align: center; display: block; }
.sum-dim { font-size: 24px; font-weight: 900; margin-right: 8px; }
.sum-type { font-size: 18px; font-weight: 900; text-transform: uppercase; color: #444; display: block; text-align: center; letter-spacing: 0.01em; }
.sum-cortes { font-size: 14px; font-weight: 600; color: #555; line-height: 1.2; }
.sum-c-l { color: #27ae60; font-weight: 700; }
.sum-c-c { color: #d35400; font-weight: 700; }
.mat-table { width: 100%; border-collapse: collapse; text-align: center; }
.mat-table th { border: 1px solid #000; padding: 2px; font-size: 18px; font-weight: 900; text-transform: uppercase; }
.mat-table td { border: 1px solid #000; padding: 0; height: 30px; }
.th-var { background: #2c3e50; color: #fff; }
.td-var { background: #ebf5fb; }
.th-lar { background: #27ae60; color: #fff; }
.td-lar { background: #e9f7ef; }
.th-tra { background: #d35400; color: #fff; }
.td-tra { background: #fdf2e9; }
.val-cell { font-weight: 900; font-size: 26px; line-height: 1; }
.tajos { color: #2c3e50; font-weight: 800; font-size: 15px; }
.tajos-cell { background: #ebf5fb; }
`;

const MEASURE_CSS = `
.mol-measure { font-family: Arial, sans-serif; font-size: 16px; line-height: normal; }
.mol-measure * { box-sizing: border-box; margin: 0; padding: 0; }
.mol-measure .card { break-inside: avoid; page-break-inside: avoid; border: 4px solid #000; background: #fff; font-family: Arial, sans-serif; line-height: normal; }
.mol-measure .header { background: #000; color: #fff; text-align: center; }
.mol-measure .client-name { font-size: 26px; font-weight: 900; line-height: 1; text-transform: uppercase; margin-bottom: 3px; }
.mol-measure .order-id { font-size: 14px; color: #ddd; }
.mol-measure .summary-table { width: 100%; border-collapse: collapse; background: #eee; border-bottom: 3px solid #000; }
.mol-measure .summary-table td { padding: 2px; border: 1px solid #444; vertical-align: middle; }
.mol-measure .sum-qty { font-size: 32px; font-weight: 900; text-align: center; display: block; }
.mol-measure .sum-dim { font-size: 24px; font-weight: 900; margin-right: 8px; }
.mol-measure .sum-type { font-size: 18px; font-weight: 900; text-transform: uppercase; color: #444; display: block; text-align: center; letter-spacing: 0.01em; }
.mol-measure .sum-cortes { font-size: 14px; font-weight: 600; color: #555; line-height: 1.2; }
.mol-measure .sum-c-l { color: #27ae60; font-weight: 700; }
.mol-measure .sum-c-c { color: #d35400; font-weight: 700; }
.mol-measure .mat-table { width: 100%; border-collapse: collapse; text-align: center; }
.mol-measure .mat-table th { border: 1px solid #000; padding: 2px; font-size: 18px; font-weight: 900; text-transform: uppercase; }
.mol-measure .mat-table td { border: 1px solid #000; padding: 0; height: 30px; }
.mol-measure .th-var { background: #2c3e50; color: #fff; }
.mol-measure .td-var { background: #ebf5fb; }
.mol-measure .th-lar { background: #27ae60; color: #fff; }
.mol-measure .td-lar { background: #e9f7ef; }
.mol-measure .th-tra { background: #d35400; color: #fff; }
.mol-measure .td-tra { background: #fdf2e9; }
.mol-measure .val-cell { font-weight: 900; font-size: 26px; line-height: 1; }
.mol-measure .tajos { color: #2c3e50; font-weight: 800; font-size: 15px; }
.mol-measure .tajos-cell { background: #ebf5fb; }
`;

export interface MatRow {
  varilla: { qty: number; cm: number };
  larguero?: { qty: number; cm: number };
  travesano?: { qty: number; cm: number };
  arrow?: boolean;
  tajos?: number;
}

export function buildMatRowsData(card: MeasurableCard, merged = false): MatRow[] {
  const rows: MatRow[] = [];
  const matItems = card.items.filter(it => (!it.isNonMolding && !it.isCirculo) || it.isTapacanto);
  for (const item of matItems) {
    const dims = item.medida.match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/);
    if (!dims) continue;
    const w = parseFloat(dims[1]), h = parseFloat(dims[2]);
    const parse = (s?: string) => (s ?? '').split(' ').filter(Boolean).map(x => {
      const [q, c] = x.split('x'); return { qty: parseInt(q), cm: parseFloat(c) };
    });
    const vs = parse(item.varilla);
    const ls = parse(item.larguero);
    const ts = parse(item.travesaño);
    const cortes = getCortesVarilla(item);
    const tajosLarga = cortes?.larga ?? 0;
    const tajosCorta = cortes?.corta ?? 0;
    vs.forEach((v, i) => {
      const isLongerVar = (w > h && i === 0) || (w < h && i === 1) || (w === h && i === 1);
      if (isLongerVar) {
        rows.push({ varilla: v, larguero: ls[0], tajos: tajosLarga });
      } else {
        rows.push({ varilla: v, travesano: ts[0], arrow: true, tajos: tajosCorta });
      }
    });
  }
  if (!merged) return rows;
  // V2: consolida por cm solo las filas que no llevan larguero ni travesaño.
  const out: MatRow[] = [];
  const byCm = new Map<number, number>();
  for (const r of rows) {
    if (!r.larguero && !r.travesano) {
      const existing = byCm.get(r.varilla.cm);
      if (existing !== undefined) {
        out[existing].varilla.qty += r.varilla.qty;
        continue;
      }
      byCm.set(r.varilla.cm, out.length);
    }
    out.push(r);
  }
  return out;
}

function buildMatRows(card: MeasurableCard, merged = false, showLT = true): string {
  const rows = buildMatRowsData(card, merged);
  if (rows.length === 0) {
    const hasOnlyCirculos = card.items.some(it => it.isCirculo) && card.items.filter(it => !it.isNonMolding || it.isTapacanto || it.isCirculo).every(it => it.isCirculo);
    if (hasOnlyCirculos) {
      return `<tr><td colspan='${showLT ? 6 : 2}' style='padding:6px;font-size:14px;color:#666;text-align:center;'>Círculo — sin materiales</td></tr>`;
    }
    return showLT
      ? '<tr><td class="td-var val-cell"></td><td class="td-var val-cell"></td><td class="td-lar val-cell"></td><td class="td-lar val-cell"></td><td class="td-tra val-cell"></td><td class="td-tra val-cell"></td></tr>'
      : '<tr><td class="td-var val-cell"></td><td class="td-var val-cell"></td></tr>';
  }
  if (!showLT) {
    return rows.map(r => `<tr>
      <td class='td-var val-cell'>${r.varilla.qty}</td><td class='td-var val-cell'>${r.varilla.cm}</td>
    </tr>`).join('');
  }
  const tajosCell = (n?: number) => (n !== undefined && n > 0 ? `<span class='tajos'>Tajos: ${n}</span>` : ``);
  const larRows = rows.filter(r => !r.arrow).map(r => `<tr>
      <td class='td-var val-cell'>${r.varilla.qty}</td><td class='td-var val-cell'>${r.varilla.cm}</td>
      <td class='td-lar val-cell'>${r.larguero ? r.larguero.qty : ''}</td><td class='td-lar val-cell'>${r.larguero ? r.larguero.cm : ''}</td>
      <td class='td-tra tajos-cell' colspan='2'>${tajosCell(r.tajos)}</td>
    </tr>`);
  const travRows = rows.filter(r => r.arrow).map(r => `<tr>
      <td class='td-var val-cell'>${r.varilla.qty}</td><td class='td-var val-cell'>${r.varilla.cm}</td>
      <td class='td-lar tajos-cell' colspan='2'>${tajosCell(r.tajos)}</td>
      <td class='td-tra val-cell'>${r.travesano ? r.travesano.qty : ''}</td><td class='td-tra val-cell'>${r.travesano ? r.travesano.cm : ''}</td>
    </tr>`);
  return [...larRows, ...travRows].join('');
}

export function renderSingleCardHtml(card: MeasurableCard, idx: number, side: 'left' | 'right' = 'left', merged = false): string {
  const cliente = card.cliente.length > 25 ? card.cliente.slice(0, 25) : card.cliente;
  // El resumen muestra TODOS los productos (incluidos los "Sin materiales",
  // que salen con su descripción, igual que en pantalla).
  // Solo la tabla de Varilla/Larguero/Travesaño se oculta (ver hideMaterials).
  // Los "Ocultos en producción" nunca llegan a card.items (parseCard los salta), así que no aparecen.
  const validItems = card.items;
  const summaryRows = validItems.map(it => {
    const medida = it.isTapacanto
      ? it.medida.replace(/tapacantos?/gi, ' ').replace(/\s+/g, ' ').trim()
      : it.medida;
    if (isDescriptionOnlyItem(it)) {
      const tipo = it.tipo ? `<span class='sum-type'>${it.tipo}</span>` : '';
      return `
        <tr>
          <td colspan='3' style='text-align:center;'><span class='sum-dim'>${medida}</span>${tipo}</td>
        </tr>`;
    }
    return `
        <tr>
          <td width='15%'><span class='sum-qty'>${it.cantidad === 0 ? '' : it.cantidad}</span></td>
          <td width='35%'><span class='sum-dim'>${medida}</span></td>
          <td width='50%'><span class='sum-type'>${it.tipo}</span></td>
        </tr>`;
  }).join('');

  const square = side === 'right'
    ? `<div style='flex:1;'><div class='client-name'>${cliente}</div><div class='order-id'>${card.num}</div></div><div style='background:#fff;width:54px;height:45px;border-radius:4px;flex-shrink:0;margin-left:10px;'></div>`
    : `<div style='background:#fff;width:54px;height:45px;border-radius:4px;flex-shrink:0;margin-right:10px;'></div><div style='flex:1;'><div class='client-name'>${cliente}</div><div class='order-id'>${card.num}</div></div>`;

  const hasOnlyCirculosForPdf = card.items.some(it => it.isCirculo) && card.items.filter(it => !it.isNonMolding || it.isTapacanto || it.isCirculo).every(it => it.isCirculo);
  const hideMaterials = shouldHideMaterialsTable(card) && !hasOnlyCirculosForPdf;
  const showLT = cardHasLargueroOTravesano(card);
  const matHeader = showLT
    ? `<tr><th colspan='2' class='th-var'>VARILLA</th><th colspan='2' class='th-lar'>LARGUERO</th><th colspan='2' class='th-tra'>TRAV.</th></tr>
      <tr><th width='12%' class='td-var'>#</th><th width='21%' class='td-var'>CM</th><th width='12%' class='td-lar'>#</th><th width='21%' class='td-lar'>CM</th><th width='12%' class='td-tra'>#</th><th width='21%' class='td-tra'>CM</th></tr>`
    : `<tr><th colspan='2' class='th-var'>VARILLA</th></tr>
      <tr><th width='50%' class='td-var'>#</th><th width='50%' class='td-var'>CM</th></tr>`;
  const matSection = hideMaterials
    ? ''
    : `<table class='mat-table'>
    <thead>
      ${matHeader}
    </thead>
    <tbody>${buildMatRows(card, merged, showLT)}</tbody>
  </table>`;

  return `
<div class='card' data-card-idx='${idx}'>
  <div class='header' style='display:flex;align-items:center;justify-content:space-between;padding:4px 8px;'>
    ${square}
  </div>
  <table class='summary-table'>
    <tbody>${summaryRows}</tbody>
  </table>
  ${matSection}
</div>`;
}

export interface MeasurableCard {
  cliente: string;
  num: string;
  items: CardItem[];
  materials: CardMaterial[];
}

export async function measureCardHeights(cards: MeasurableCard[], merged = false): Promise<number[]> {
  if (typeof document === 'undefined') return [];
  const host = document.createElement('div');
  host.style.cssText = `position:absolute;visibility:hidden;width:${PDF_COLUMN_WIDTH_PX}px;left:-9999px;top:0;z-index:-1;`;
  const style = document.createElement('style');
  style.textContent = MEASURE_CSS;
  host.appendChild(style);
  const wrap = document.createElement('div');
  wrap.className = 'mol-measure';
  wrap.innerHTML = cards.map((c, i) => renderSingleCardHtml(c, i, 'left', merged)).join('');
  host.appendChild(wrap);
  document.body.appendChild(host);
  try {
    await document.fonts.ready;
    await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
    const els = host.querySelectorAll('.card');
    const heights: number[] = [];
    els.forEach(el => {
      const idx = parseInt((el as HTMLElement).dataset.cardIdx ?? '-1');
      if (idx >= 0) heights[idx] = (el as HTMLElement).offsetHeight;
    });
    return heights;
  } finally {
    host.remove();
  }
}

const PDF_BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
@page { size: A4; margin: 0; }
html, body { margin: 0; padding: 0; }
body { font-family: Arial, sans-serif; font-size: 16px; line-height: normal; }
.page { width: 210mm; padding: 5px; page-break-after: always; break-after: page; }
.page:last-child { page-break-after: auto; break-after: auto; }
.grid { display: flex; gap: 10px; width: 100%; }
.col-left, .col-right { flex: 1; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
${CARD_CSS}
`;

function buildPagedMoldurasHtml(cards: MeasurableCard[], heights: number[], merged = false): string {
  const pages = buildPagedLayout(cards, heights);
  let pagesHtml = '';
  for (const page of pages) {
    const leftHtml = page.left.map(c => renderSingleCardHtml(c.item, c.idx, 'left', merged)).join('');
    const rightHtml = page.right.map(c => renderSingleCardHtml(c.item, c.idx, 'right', merged)).join('');
    pagesHtml += `<div class="page"><div class="grid"><div class="col-left">${leftHtml}</div><div class="col-right">${rightHtml}</div></div></div>`;
  }
  return `<html><head><meta charset='utf-8'><style>${PDF_BASE_CSS}</style></head><body>${pagesHtml}</body></html>`;
}

export function buildMoldurasHtmlPaged(cards: MeasurableCard[], heights?: number[], merged = false): string {
  return buildPagedMoldurasHtml(cards, heights ?? [], merged);
}
