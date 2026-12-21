// Dataset simulado y determinista para el prototipo de Estadísticas.
// Replica la forma que tiene la app real (facturas con ítems + entregas + pagos)
// para que los filtros y las métricas se comporten como en producción.

import { addDays, DIA_MS, startOfDay } from './format';

export type Categoria = 'entelado' | 'sin_tela' | 'pintura' | 'rollo' | 'tapacanto' | 'otros';

export const CATEGORIAS: { key: Categoria; label: string; color: string }[] = [
  { key: 'entelado', label: 'Entelado', color: '#2563eb' },
  { key: 'sin_tela', label: 'Sin tela', color: '#e67e22' },
  { key: 'pintura', label: 'Pintura', color: '#7c3aed' },
  { key: 'rollo', label: 'Rollo', color: '#16a34a' },
  { key: 'tapacanto', label: 'Tapacanto', color: '#d81b60' },
  { key: 'otros', label: 'Otros', color: '#94a3b8' },
];

export const CATEGORIA_LABEL: Record<Categoria, string> = {
  entelado: 'Entelado',
  sin_tela: 'Sin tela',
  pintura: 'Pintura',
  rollo: 'Rollo',
  tapacanto: 'Tapacanto',
  otros: 'Otros',
};

export const CATEGORIA_COLOR: Record<Categoria, string> = {
  entelado: '#2563eb',
  sin_tela: '#e67e22',
  pintura: '#7c3aed',
  rollo: '#16a34a',
  tapacanto: '#d81b60',
  otros: '#94a3b8',
};

export interface CatalogoProducto {
  nombre: string;
  categoria: Categoria;
  precio: number;
  peso: number;
}

export const CATALOGO: CatalogoProducto[] = [
  { nombre: 'Entelado clásico 3 cm', categoria: 'entelado', precio: 18_500, peso: 16 },
  { nombre: 'Entelado premium 4 cm', categoria: 'entelado', precio: 27_900, peso: 10 },
  { nombre: 'Entelado fino 2 cm', categoria: 'entelado', precio: 14_200, peso: 8 },
  { nombre: 'Sin tela 4 cm', categoria: 'sin_tela', precio: 12_900, peso: 12 },
  { nombre: 'Sin tela 3 cm', categoria: 'sin_tela', precio: 10_400, peso: 8 },
  { nombre: 'Pintura blanca satinada', categoria: 'pintura', precio: 9_300, peso: 9 },
  { nombre: 'Pintura negra mate', categoria: 'pintura', precio: 10_100, peso: 6 },
  { nombre: 'Rollo lona 1,5 m', categoria: 'rollo', precio: 21_000, peso: 5 },
  { nombre: 'Rollo lino 1,4 m', categoria: 'rollo', precio: 24_500, peso: 4 },
  { nombre: 'Tapacanto pino 2 cm', categoria: 'tapacanto', precio: 6_800, peso: 9 },
  { nombre: 'Tapacanto algarrobo', categoria: 'tapacanto', precio: 7_600, peso: 5 },
  { nombre: 'Vidrio 2 mm', categoria: 'otros', precio: 8_200, peso: 5 },
  { nombre: 'Paspartú blanco', categoria: 'otros', precio: 5_400, peso: 6 },
  { nombre: 'Fondo MDF 3 mm', categoria: 'otros', precio: 4_900, peso: 6 },
  { nombre: 'Colgante reforzado', categoria: 'otros', precio: 1_200, peso: 8 },
  { nombre: 'Marco flotante 4 cm', categoria: 'otros', precio: 31_500, peso: 3 },
];

export const CLIENTES: string[] = [
  'Galería San Martín', 'Taller Norte', 'Casa Frame', 'Estudio Álvarez', 'Muebles Delta',
  'Arte & Deco', 'Enmarcaciones Luján', 'Ferretería Central', 'Diseño Interior Sur', 'Foto Estudio Belgrano',
  'Marcos del Puerto', 'Vidriería Andina', 'Librería Cervantes', 'Decoración Belgrano', 'Taller Palermo',
  'Galería Arte Vivo', 'Carpintería Rosario', 'Impresiones Color', 'Estudio Lumen', 'Molduras Express',
  'Casa del Cuadro', 'Taller Caballito', 'Galería del Parque', 'Pinturería Norte', 'Estudio Boreal',
  'Carpintería San Juan', 'Fotocopias Centro', 'Diseño Nórdico', 'Arte Contemporáneo', 'Muebles Rivadavia',
  'Taller Almagro', 'Librería del Sol', 'Enmarcar Sur', 'Estudio Aurora', 'Galería Norte', 'Casa Verde',
];

export interface FacturaItem {
  producto: string;
  categoria: Categoria;
  cantidad: number;
  precio: number;
}

export type EstadoFactura = 'confirmada' | 'pendiente' | 'borrador';

export interface Factura {
  id: number;
  numero: string;
  clienteId: number;
  clienteNombre: string;
  fecha: Date;
  estado: EstadoFactura;
  items: FacturaItem[];
  total: number;
  unidades: number;
  entregadoAt: Date | null;
}

export type MetodoPago = 'efectivo' | 'transferencia' | 'mixto';

export interface Pago {
  id: number;
  clienteId: number;
  clienteNombre: string;
  fecha: Date;
  monto: number;
  metodo: MetodoPago;
}

export interface Dataset {
  facturas: Factura[];
  pagos: Pago[];
  clientes: string[];
  hoy: Date;
  inicio: Date;
}

export const METODO_LABEL: Record<MetodoPago, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  mixto: 'Mixto',
};

export const METODO_COLOR: Record<MetodoPago, string> = {
  efectivo: '#16a34a',
  transferencia: '#2563eb',
  mixto: '#7c3aed',
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PESO_MES = [0.72, 0.88, 0.98, 1.02, 1.05, 0.95, 1.0, 0.96, 1.0, 1.12, 1.28, 1.42];
const PESO_DIA = [0.12, 1, 1.04, 1.02, 1.0, 0.98, 0.5]; // domingo casi cerrado

function pickPonderado<T extends { peso: number }>(lista: T[], r: number): T {
  let total = 0;
  for (const it of lista) total += it.peso;
  let acc = 0;
  const target = r * total;
  for (const it of lista) {
    acc += it.peso;
    if (target <= acc) return it;
  }
  return lista[lista.length - 1];
}

function pesosClientes(): number[] {
  const raw = CLIENTES.map((_, i) => 1 / (1 + i * 0.085));
  const total = raw.reduce((a, b) => a + b, 0);
  return raw.map((v) => v / total);
}

function pickCliente(pesos: number[], r: number): number {
  let acc = 0;
  for (let i = 0; i < pesos.length; i++) {
    acc += pesos[i];
    if (r <= acc) return i;
  }
  return pesos.length - 1;
}

let cache: Dataset | null = null;

export function crearDataset(): Dataset {
  if (cache) return cache;

  const rng = mulberry32(20261130);
  const hoy = startOfDay(new Date());
  const inicio = addDays(hoy, -729);
  const pesos = pesosClientes();

  const facturas: Factura[] = [];
  const pagos: Pago[] = [];
  let facturaId = 1;
  let pagoId = 1;

  for (let i = 0; i <= 729; i++) {
    const dia = addDays(inicio, i);
    const progreso = i / 729;
    const estacional = PESO_MES[dia.getMonth()];
    const semanal = PESO_DIA[dia.getDay()];
    const tendencia = 0.8 + 0.36 * progreso;
    const esperado = 2.35 * estacional * semanal * tendencia;
    const cantidadFacturas = Math.floor(esperado + rng());
    const extra = rng() < esperado - Math.floor(esperado) ? 1 : 0;
    const n = cantidadFacturas + extra;

    for (let k = 0; k < n; k++) {
      const clienteIdx = pickCliente(pesos, rng());
      const fecha = new Date(dia);
      fecha.setHours(9 + Math.floor(rng() * 8), Math.floor(rng() * 60), 0, 0);

      const suerte = rng();
      const estado: EstadoFactura = suerte < 0.03 ? 'borrador' : suerte < 0.08 ? 'pendiente' : 'confirmada';

      const nItems = 1 + Math.floor(rng() * 3.4);
      const usados = new Set<string>();
      const items: FacturaItem[] = [];
      let total = 0;
      let unidades = 0;
      for (let j = 0; j < nItems; j++) {
        let prod = pickPonderado(CATALOGO, rng());
        let intentos = 0;
        while (usados.has(prod.nombre) && intentos < 4) {
          prod = pickPonderado(CATALOGO, rng());
          intentos++;
        }
        usados.add(prod.nombre);
        const cant = 1 + Math.floor(rng() * rng() * 13);
        const precio = Math.round((prod.precio * (0.92 + rng() * 0.2)) / 10) * 10;
        items.push({ producto: prod.nombre, categoria: prod.categoria, cantidad: cant, precio });
        total += cant * precio;
        unidades += cant;
      }

      let entregadoAt: Date | null = null;
      if (estado === 'confirmada') {
        const r = rng();
        let bruto: number;
        if (r < 0.46) bruto = 1 + rng() * 6;
        else if (r < 0.72) bruto = 8 + rng() * 7;
        else if (r < 0.9) bruto = 16 + rng() * 14;
        else bruto = 31 + rng() * 24;
        // Con el correr de los meses el taller entrega más rápido (para que
        // las comparaciones contra el período anterior cuenten una historia).
        const mejora = 1.14 - 0.26 * progreso;
        const dias = Math.max(0.4, bruto * mejora);
        const entrega = new Date(fecha.getTime() + dias * DIA_MS);
        if (entrega.getTime() <= Date.now()) {
          // 2% de facturas viejas sin fecha de entrega válida (dato faltante).
          if (!(i < 690 && rng() < 0.02)) entregadoAt = entrega;
        }
      }

      const factura: Factura = {
        id: facturaId,
        numero: `F-${String(facturaId).padStart(4, '0')}`,
        clienteId: clienteIdx,
        clienteNombre: CLIENTES[clienteIdx],
        fecha,
        estado,
        items,
        total,
        unidades,
        entregadoAt,
      };
      facturas.push(factura);
      facturaId++;

      if (estado === 'confirmada' && rng() < 0.87) {
        const pagado = new Date(fecha.getTime() + Math.floor(rng() * 13) * DIA_MS);
        if (pagado.getTime() <= Date.now()) {
          const rm = rng();
          const pTransf = 0.4 + 0.2 * progreso;
          const metodo: MetodoPago = rm < pTransf ? 'transferencia' : rm < pTransf + 0.36 ? 'efectivo' : 'mixto';
          pagos.push({
            id: pagoId++,
            clienteId: clienteIdx,
            clienteNombre: CLIENTES[clienteIdx],
            fecha: pagado,
            monto: total,
            metodo,
          });
        }
      }
    }
  }

  cache = { facturas, pagos, clientes: CLIENTES, hoy, inicio };
  return cache;
}
