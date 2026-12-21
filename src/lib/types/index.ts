export interface UserState {
  user_id: number;
  user_name: string;
}

export interface AppConfig {
  theme: string;
  font_size: number;
  hotkey_save: string;
  hotkey_new: string;
  selected_template_name: string;
  selected_template_file: string;
  selected_printer?: string | null;
  print_agent_enabled?: boolean;
  station_id?: number | null;
  station_api_key?: string | null;
  station_name?: string | null;
  sort_dims_enabled?: boolean;
  moldura_merged?: boolean;
}

export interface ClientAddress {
  id: number;
  client_id: number;
  address: string;
  extra: string;
  label: string;
  lat?: number | null;
  lng?: number | null;
  is_default: boolean;
}

export interface Cliente {
  id: number;
  nombre: string;
  domicilio: string;
  telefono: string;
  taller: string;
  estudiante: string;
  lat?: number | null;
  lng?: number | null;
  ultimo_tipo_entrega?: string;
  addresses?: ClientAddress[];
}

export interface TallerDireccion {
  id: number;
  taller: string;
  direccion: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface Producto {
  id: string;
  descripcion: string;
  precio_unitario: number;
  categoria: string;
  medida: string;
  variante: string;
  stock: number;
}

/** Descripción histórica que se agrupa bajo otro producto en estadísticas. */
export interface ProductoAlias {
  alias_norm: string;
  producto_id: string;
  descripcion: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ProductoMerge {
  id: number;
  target_id: string;
  target_descripcion: string;
  sources: string[];
  alias_count: number;
  created_at?: string | null;
  undone_at?: string | null;
  can_undo: boolean;
}

export interface PrecioReferencia {
  id?: number;
  categoria: string;
  medida: string;
  variante: string;
  precio: number;
}

export interface InvoiceItem {
  cantidad: number;
  descripcion: string;
  precio_unitario: number;
  total: number;
}

export interface FechasEntrega {
  desde: string;
  hasta: string;
  extras: string[];
}

export function defaultFechasEntrega(): FechasEntrega {
  return { desde: '', hasta: '', extras: [] };
}

export function parseFechasEntrega(val: string | undefined | null): FechasEntrega {
  if (!val) return defaultFechasEntrega();
  try {
    const parsed = JSON.parse(val);
    if (parsed && typeof parsed === 'object' && 'desde' in parsed) {
      return {
        desde: parsed.desde || '',
        hasta: parsed.hasta || '',
        extras: Array.isArray(parsed.extras) ? parsed.extras : [],
      };
    }
  } catch {}
  if (val.includes('/')) {
    return { desde: val, hasta: val, extras: [] };
  }
  return defaultFechasEntrega();
}

export function serializeFechasEntrega(fe: FechasEntrega): string {
  if (!fe.desde && !fe.hasta && fe.extras.length === 0) return '';
  return JSON.stringify(fe);
}

export function getEffectiveDates(fe: FechasEntrega): string[] {
  const dates: string[] = [];
  if (fe.desde && fe.hasta) {
    const [dD, mM, yY] = fe.desde.split('/').map(Number);
    const [dH, mH, yH] = fe.hasta.split('/').map(Number);
    const start = new Date(yY, mM - 1, dD);
    const end = new Date(yH, mH - 1, dH);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      dates.push(`${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`);
    }
  }
  for (const e of fe.extras) {
    if (!dates.includes(e)) dates.push(e);
  }
  return dates;
}

export function hasFechaEntrega(fe: FechasEntrega, date: string): boolean {
  return getEffectiveDates(fe).includes(date);
}

export function formatFechasEntregaDisplay(fe: FechasEntrega): string {
  if (!fe.desde && !fe.hasta) return '';
  let s = '';
  if (fe.desde === fe.hasta) {
    s = fe.desde;
  } else if (fe.desde && fe.hasta) {
    s = `${fe.desde} al ${fe.hasta}`;
  }
  if (fe.extras.length === 1) {
    s += s ? ` · ${fe.extras[0]}` : fe.extras[0];
  } else if (fe.extras.length > 1) {
    s += s ? ` · ${fe.extras.slice(0, 2).join(', ')}` : fe.extras.slice(0, 2).join(', ');
    if (fe.extras.length > 2) s += ` +${fe.extras.length - 2}`;
  }
  return s;
}

export function getDiaSemana(fecha: string): string {
  if (!fecha) return '';
  const dias = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
  let d: Date;
  if (fecha.includes('/')) {
    const p = fecha.split('/');
    d = new Date(+p[2], +p[1] - 1, +p[0]);
  } else if (fecha.includes('-')) {
    d = new Date(fecha);
  } else return '';
  return dias[d.getDay()];
}

export function fechaToInput(fecha: string): string {
  if (!fecha) return '';
  const parts = fecha.split('/');
  if (parts.length === 3) {
    return `${parts[2]}-${parts[1].padStart(2,'0')}-${parts[0].padStart(2,'0')}`;
  }
  return '';
}

export function inputToFecha(val: string): string {
  if (!val) return '';
  const parts = val.split('-');
  if (parts.length === 3) {
    return `${parseInt(parts[2])}/${parseInt(parts[1])}/${parts[0]}`;
  }
  return '';
}

export function parseFecha(fecha: string): Date {
  if (fecha.includes('/')) {
    const p = fecha.split('/');
    return new Date(+p[2], +p[1] - 1, +p[0]);
  }
  return new Date(fecha);
}

export function dateKey(d: string): number {
  if (!d) return 0;
  if (d.includes('/')) {
    const p = d.split('/');
    const [dd, mm, yyyy] = [parseInt(p[0], 10), parseInt(p[1], 10), parseInt(p[2], 10)];
    if (!yyyy || !mm || !dd) return 0;
    return yyyy * 10000 + mm * 100 + dd;
  }
  if (d.includes('-')) {
    const p = d.split('-');
    const [yyyy, mm, dd] = [parseInt(p[0], 10), parseInt(p[1], 10), parseInt(p[2], 10)];
    if (!yyyy || !mm || !dd) return 0;
    return yyyy * 10000 + mm * 100 + dd;
  }
  return 0;
}

export function byDateDesc(aDate: string, bDate: string, aId = 0, bId = 0): number {
  return dateKey(bDate) - dateKey(aDate) || bId - aId;
}

// entregado_at se guarda en el backend con utcnow() sin marca de zona. Hay que
// interpretarlo como UTC (agregar 'Z') y convertir a hora de Argentina antes de
// mostrar/guardar, o las entregas de la tarde caen al día siguiente.
const TZ_AR = 'America/Argentina/Buenos_Aires';

function parseEntregadoAt(val: string | null | undefined): Date | null {
  if (!val) return null;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(val) ? val : val + 'Z';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

export function formatEntregadoAt(val: string | null | undefined): string {
  const d = parseEntregadoAt(val);
  if (!d) return '';
  const p = new Intl.DateTimeFormat('es-AR', {
    timeZone: TZ_AR, day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(d);
  const get = (t: string) => p.find(x => x.type === t)?.value || '';
  return `${get('day')}/${get('month')}/${get('year')}`;
}

export function entregadoAtInputDate(val: string | null | undefined): string {
  const d = parseEntregadoAt(val);
  if (!d) return '';
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ_AR, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => p.find(x => x.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export interface Factura {
  id: number;
  numero_factura: string;
  numero_presupuesto: string;
  fecha: string;
  cliente_id: number | null;
  cliente_nombre: string;
  cliente_domicilio: string;
  cliente_telefono: string;
  items: InvoiceItem[];
  total: number;
  envio: number;
  tipo: string;
  user_id: number;
  tipo_entrega: string;
  fecha_entrega: string;
  estado_entrega: string;
  items_done?: string;
  cliente_piso_depto?: string;
  cliente_taller?: string;
  estado_moldura: string;
  estado_orden_tela: string;
  estado_kanban: string;
  revision_saldo?: boolean;
  /** Flag local de UI: la factura venía como NO_CONFIRMADO y se muestra en PEDIDO. */
  _no_confirmado?: boolean;
  entregado_at?: string;
  lat?: number | null;
  lng?: number | null;
  geocode_error?: string | null;
  impresa_at?: string | null;
  impresa_por?: string | null;
  impresa_count?: number;
  created_at?: string | null;
  created_by?: number | null;
  updated_at?: string | null;
  deleted_at?: string | null;
}

export interface OnlineUser {
  id: number;
  name: string;
  is_online: boolean;
  activity: string;
}

export interface Pago {
  id: number;
  invoice_id: number;
  amount: number;
  date: string;
  method: string;
  user_id: number;
  username?: string;
  entity_type?: string;
  entity_id?: number;
  created_at?: string;
  updated_at?: string;
  extra_client_name?: string;
  extra_invoice_num?: string;
  extra_invoice_total?: number;
}

export interface VoucherReviewCandidate {
  invoice_id: number;
  numero_factura: string;
  saldo_pendiente: number;
  cliente_nombre?: string | null;
  fecha?: string | null;
}

export interface VoucherReview {
  id: number;
  source_message_id?: string | null;
  wa_id: string;
  contact_name?: string | null;
  extracted_monto?: number | null;
  extracted_fecha?: string | null;
  extracted_referencia?: string | null;
  extracted_banco?: string | null;
  extracted_nombre_cliente?: string | null;
  extracted_nombre_origen?: string | null;
  extracted_nombre_destino?: string | null;
  extracted_cbu_destino?: string | null;
  extracted_cuit_destino?: string | null;
  match_status: 'matched' | 'ambiguous' | 'no_match';
  matched_invoice_id?: number | null;
  matched_invoice_numero?: string | null;
  matched_cliente_nombre?: string | null;
  matched_saldo_pendiente?: number | null;
  candidatas: VoucherReviewCandidate[];
  media_mime_type: string;
  media_size_bytes: number;
  media_url?: string | null;
  review_status: string;
  entity_type?: string | null;
  entity_id?: number | null;
  entity_name?: string | null;
  entity_cuit?: string | null;
  entity_cbu?: string | null;
  entity_match_field?: string | null;
  created_at: string;
}

export interface Kpis {
  v_p: number;
  v_g: number;
  c_p: number;
  c_g: number;
  n_p: number;
  n_g: number;
  d_g: number;
  d_p: number;
}

export interface FichaSemanalRow {
  id: number;
  fecha: string;
  numero: string;
  cliente: string;
  total: number;
  pagado: number;
  saldo: number;
  estado: string;
  estado_entrega: string;
  entregado_at: string;
  revision_saldo: boolean;
}

export interface Provider {
  id: number;
  name: string;
  cuit: string;
  alias_mp: string;
  alias_cbu: string;
  address: string;
  balance?: number;
  stock_qty?: number;
}

export interface ProviderMovement {
  id: number;
  provider_id: number;
  date: string;
  type: string;
  description: string;
  quantity: number;
  amount: number;
  reference: string;
}

export interface Employee {
  id: number;
  name: string;
  phone: string;
  address: string;
  cuit: string;
  cbu: string;
  alias: string;
  hire_date: string;
  job_type: string;
  payment_freq: string;
  base_salary: number;
  attendance_bonus: number;
  work_days: string;
  active: boolean;
  entry_time?: string;
  exit_time?: string;
  late_threshold?: number;
  is_owner?: number;
}

export interface Attendance {
  id: number;
  employee_id: number;
  date: string;
  status: string;
  exit_time?: string;
  created_at?: string;
}

export interface AnalisisPeriodo {
  id: number;
  tipo_periodo: string;
  periodo_inicio: string;
  periodo_fin: string;
  facturacion_pesos: number;
  dolar_promedio: number;
  facturacion_usd: number;
  variacion_pct_pesos: number;
  variacion_pct_usd: number;
  etiqueta: string;
  mensaje: string;
}

export interface GrupoCliente {
  id: string;
  nombre: string;
  clienteIds: number[];
  ordenRuta: number[];
  color: string;
}

export interface RecomendacionCliente {
  id?: number;
  grupo_id: string;
  cliente_id: number;
  distancia_km: number;
  cerca_de_cliente_id?: number | null;
  creado_en?: string;
}

export interface PlanDeViaje {
  id: string;
  fecha: string;
  grupos: GrupoCliente[];
  created_at: string;
  updated_at: string;
}

export type TabId = 'kanban' | 'facturacion' | 'ficha-semanal' | 'revision-comprobantes' | 'tela' | 'molduras' | 'productos' | 'clientes' | 'pagos' | 'estadisticas' | 'gastos' | 'papelera' | 'mapa' | 'seguimiento' | 'analisis-usd' | 'gasto-rapido' | 'caja' | 'print-agent' | 'panel-control';

// ── Reglas de estimación (oversize / cortes desde otra referencia) ──

export type EstimationMethod = 'perimetro' | 'area_m2' | 'lineal_mayor';

export interface EstimationParams {
  k_vecinos?: number;
  margen_pct?: number;
  rounding?: number;
  minimo?: number;
  precio_m2_manual?: number | null;
  precio_m_lineal_manual?: number | null;
  desperdicio_pct?: number;
  tope_lado_mayor?: number | null;
  recargo_oversize_pct?: number;
}

export interface EstimationRule {
  id?: number;
  name: string;
  matchTokens: string[];
  refCategoria: string;
  refVariante: string;
  refMedida: string;
  method: EstimationMethod;
  params: EstimationParams;
  priority: number;
  enabled: boolean;
}

/** Fila ya cargada: siempre tiene id (servidor o temporal negativo). */
export type EstimationRuleRow = EstimationRule & { id: number };

/** Cuerpo que espera la API en /estimation-rules (snake_case, listas serializadas). */
export type EstimationRulePayload = Omit<EstimationRule, 'id' | 'matchTokens' | 'refCategoria' | 'refVariante' | 'refMedida' | 'params'> & {
  match_tokens: string;
  ref_categoria: string;
  ref_variante: string;
  ref_medida: string;
  params: string;
};

export function defaultEstimationParams(): Required<EstimationParams> {
  return {
    k_vecinos: 5,
    margen_pct: 0,
    rounding: 1000,
    minimo: 0,
    precio_m2_manual: null,
    precio_m_lineal_manual: null,
    desperdicio_pct: 0,
    tope_lado_mayor: 300,
    recargo_oversize_pct: 0,
  };
}

export function normalizeEstimationParams(input: unknown): EstimationParams {
  const d = defaultEstimationParams();
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const num = (v: unknown, fb: number): number => {
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : fb;
  };
  const numNull = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : null;
  };
  return {
    k_vecinos: Math.max(1, Math.min(20, Math.round(num(o.k_vecinos, d.k_vecinos)))),
    margen_pct: num(o.margen_pct, d.margen_pct),
    rounding: Math.round(num(o.rounding, d.rounding)),
    minimo: Math.max(0, num(o.minimo, d.minimo)),
    precio_m2_manual: numNull(o.precio_m2_manual),
    precio_m_lineal_manual: numNull(o.precio_m_lineal_manual),
    desperdicio_pct: num(o.desperdicio_pct, d.desperdicio_pct),
    tope_lado_mayor: numNull(o.tope_lado_mayor) ?? d.tope_lado_mayor,
    recargo_oversize_pct: num(o.recargo_oversize_pct, d.recargo_oversize_pct),
  };
}

export interface ParsedQuery {
  tokens: string[];
  dims: string[];
  base: string;
  grosor: number | null;
}

// ── Reglas de precios ──

export interface RuleCondition {
  field: 'grosor' | 'lado_mayor' | 'lado_menor';
  operator: '>' | '<' | '>=' | '<=' | '==';
  value: number;
  adjustmentType: 'percentage' | 'fixed';
  adjustmentValue: number;
}

export interface PricingRule {
  id?: number;
  name: string;
  matchTokens: string[];
  baseCategoria: string;
  baseVariante: string;
  operation: 'direct' | 'percentage' | 'fixed' | 'override';
  operationValue: number;
  conditions: RuleCondition[];
  enabled: boolean;
  rounding: number;
}

/** Fila de reglas ya cargada: siempre tiene id (del servidor o temporal negativo). */
export type PricingRuleRow = PricingRule & { id: number };

/** Cuerpo que espera la API en /pricing-rules (snake_case, con listas serializadas). */
export type PricingRulePayload = Omit<PricingRule, 'id' | 'matchTokens' | 'baseCategoria' | 'baseVariante' | 'operationValue' | 'conditions'> & {
  match_tokens: string;
  base_categoria: string;
  base_variante: string;
  operation_value: number;
  conditions: string;
};

export interface ExpenseCategory {
  id: number;
  name: string;
  slug: string;
  color: string;
  icon: string;
  type: string;
  is_default: number;
  created_by: number | null;
  created_at: string;
}

export interface Expense {
  id: number;
  date: string;
  amount: number;
  description: string;
  category_id: number;
  provider_id: number | null;
  employee_id: number | null;
  payment_method: string;
  reference: string | null;
  source: string;
  created_by_user_id: number | null;
  created_by_contact_id: number | null;
  status: string;
  raw_input: string | null;
  media_url: string | null;
  media_id: string | null;
  created_at: string;
  updated_at: string;
}
