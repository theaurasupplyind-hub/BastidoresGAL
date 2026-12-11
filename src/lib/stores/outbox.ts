import { api } from '$lib/api/client';

/**
 * Outbox persistente para mutaciones optimistas.
 *
 * Cada operación se guarda ANTES de ejecutar y se borra solo con ACK del
 * servidor. Son operaciones de valor absoluto e idempotentes (nunca
 * "toggle relativo"), así que reproducirlas al reiniciar la app es seguro:
 * aplicar `done=true` dos veces deja el mismo estado.
 *
 * Si un envío falla en caliente, la operación QUEDA en la cola (se reproduce
 * en el próximo arranque) aunque la UI haga rollback y avise el error:
 * la intención del usuario ya confirmada en pantalla no se pierde.
 */
export type PendingOp =
  | { kind: 'task-done'; taskId: number; done: boolean }
  | { kind: 'task-pinned'; taskId: number; pinned: boolean }
  | { kind: 'reply-done'; taskId: number; replyId: number; done: boolean }
  | { kind: 'items-done'; invoiceId: number; itemsDone: number[] }
  | { kind: 'invoice-fields'; invoiceId: number; fields: Record<string, string | number | boolean> };

const KEY = 'gal_pending_ops_v1';

let queue: PendingOp[] = load();
let flushing: Promise<void> | null = null;

function load(): PendingOp[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persist() {
  try {
    if (queue.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(queue));
  } catch {}
}

async function execute(op: PendingOp): Promise<void> {
  switch (op.kind) {
    case 'task-done':
      await api.updateTask(op.taskId, { done: op.done });
      return;
    case 'task-pinned':
      await api.updateTask(op.taskId, { pinned: op.pinned });
      return;
    case 'reply-done':
      await api.updateTaskReply(op.taskId, op.replyId, { done: op.done });
      return;
    case 'items-done':
      await api.patchInvoiceField(op.invoiceId, 'items_done', JSON.stringify(op.itemsDone));
      return;
    case 'invoice-fields':
      await Promise.all(
        Object.entries(op.fields).map(([field, value]) => api.patchInvoiceField(op.invoiceId, field, value)),
      );
      return;
  }
}

/** Cantidad de operaciones pendientes de ACK (para UI / indicadores). */
export function pendingCount(): number {
  return queue.length;
}

/**
 * Persiste la operación SIN ejecutarla todavía (p.ej. durante una animación
 * de check: la intención ya quedó guardada; si la app se cierra en esa
 * ventana, el replay al reiniciar la aplica). Devuelve la misma referencia
 * que queda en la cola, para pasarla luego a `runPersistedOp`.
 */
export function persistOp(op: PendingOp): PendingOp {
  queue.push(op);
  persist();
  return op;
}

/**
 * Ejecuta una op previamente persistida con `persistOp`.
 * Resuelve con ACK (y sale de la cola); rechaza si falló (queda encolada).
 */
export async function runPersistedOp(op: PendingOp): Promise<void> {
  try {
    await execute(op);
    queue = queue.filter((q) => q !== op);
    persist();
  } catch (err) {
    // La op queda persistida: se reproducirá en el próximo arranque.
    throw err;
  }
}

/**
 * Persiste la operación y la ejecuta ya. Devuelve la promesa del envío:
 * resuelve con ACK; rechaza si falló (la op queda encolada para replay).
 * La UI optimista debe hacer rollback al rechazar.
 */
export async function enqueueAndRun(op: PendingOp): Promise<void> {
  return runPersistedOp(persistOp(op));
}

/**
 * Reproduce la cola persistida (llamar al iniciar sesión, antes de precargar
 * datos). Las que confirman salen; las que fallan quedan para el próximo arranque.
 */
export async function replayOutbox(): Promise<{ applied: number; failed: number }> {
  if (flushing) return flushing.then(() => ({ applied: 0, failed: 0 }));
  if (queue.length === 0) return { applied: 0, failed: 0 };
  let applied = 0;
  let failed = 0;
  flushing = (async () => {
    const ops = [...queue];
    for (const op of ops) {
      try {
        await execute(op);
        queue = queue.filter((q) => q !== op);
        persist();
        applied++;
      } catch {
        failed++;
      }
    }
  })();
  try {
    await flushing;
  } finally {
    flushing = null;
  }
  return { applied, failed };
}
