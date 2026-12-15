<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import Sortable from 'sortablejs';
  import { api, authenticatedFetch } from '$lib/api/client';
  import { appStore } from '$lib/stores/appStore.svelte';
  import { cacheStore } from '$lib/stores/cacheStore.svelte';
  import { mapaStore } from '$lib/stores/mapaStore.svelte';
  import { taskEvents } from '$lib/stores/taskEvents';
  import { enqueueAndRun, persistOp, runPersistedOp } from '$lib/stores/outbox';
  import { perfMark } from '$lib/utils/perf';
  import { animate, spring } from 'animejs';
  import FodaModal from '$lib/components/FodaModal.svelte';
  import PagoDialog from '$lib/components/PagoDialog.svelte';
  import TaskFormModal from '$lib/components/TaskFormModal.svelte';
  import ReplyFormModal from '$lib/components/ReplyFormModal.svelte';
  import { formatEntregadoAt, entregadoAtInputDate } from '$lib/types';
  import * as XLSX from 'xlsx';
  import { open as shellOpen } from '@tauri-apps/plugin-shell';

  // ── Task List (API) ──
  type TaskImageRef = { id: number; created_at?: string | null; url?: string | null };
  type TaskReply = { id: number; task_id: number; text: string; done: boolean; assigned_by: string | null; created_at: string | null; images: TaskImageRef[] };
  let tasks = $state<Array<{ id: number; text: string; done: boolean; position: number; pinned: boolean; kind?: 'task' | 'reminder'; created_at?: string | null; assigned_by: string | null; images: TaskImageRef[]; reply_count?: number }>>([]);
  let loadingTasks = $state(false);
  let tasksError = $state(false);
  let newTaskText = $state('');
  let imageFileInput = $state<HTMLInputElement>();
  let replyImageFileInput = $state<HTMLInputElement>();
  let pendingUploadTaskId = $state<number | null>(null);
  let pendingReplyUpload = $state<{ taskId: number; replyId: number } | null>(null);
  let uploadingTaskId = $state<number | null>(null);
  let uploadingReplyKey = $state<string | null>(null);
  let pinningTaskId = $state<number | null>(null);
  // Animación de check: tareas tachándose (todavía no confirmadas) y recién
  // marcadas (para el flash al bajar a la zona de hechas). Clave de reply: "taskId:replyId".
  let checkingIds = $state<Set<number>>(new Set());
  let justCheckedIds = $state<Set<number>>(new Set());
  let checkingReplyKeys = $state<Set<string>>(new Set());
  const checkTimers = new Map<string, ReturnType<typeof setTimeout>>();
  function reducedMotion(): boolean {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
  }
  function waitTracked(key: string, ms: number): Promise<void> {
    return new Promise(resolve => {
      const t = setTimeout(() => { checkTimers.delete(key); resolve(); }, ms);
      checkTimers.set(key, t);
    });
  }
  let selectedImageUrl = $state<string | null>(null);
  // URL blob creada por el visor (solo cuando no había una cacheada). Las URLs
  // que vienen de blobUrlCache son compartidas con las miniaturas y NO se
  // deben revocar al cerrar el visor.
  let previewOwnedUrl: string | null = null;
  let previewRequestId = 0;
  let pastedImage = $state<Uint8Array | null>(null);
  let pastedImageUrl = $state<string | null>(null);
  let showTaskTrash = $state(false);
  // Recordatorios: vista oculta (toggle 🔔 en el header). kind='reminder' en backend.
  let showReminders = $state(false);
  let reminders = $state<Array<{ id: number; text: string; done: boolean; position: number; pinned: boolean; kind?: 'task' | 'reminder'; created_at?: string | null; assigned_by: string | null; images: TaskImageRef[]; reply_count?: number }>>([]);
  let loadingReminders = $state(false);
  let remindersLoaded = $state(false);
  let remindersError = $state(false);
  let showFoda = $state(false);
  let trashTasks = $state<Array<{ id: number; text: string; done: boolean; position: number; pinned: boolean; kind?: 'task' | 'reminder'; created_at?: string | null; deleted_at?: string | null; assigned_by: string | null; images: TaskImageRef[] }>>([]);
  let loadingTrash = $state(false);
  // Replies (1 nivel, cloud)
  let taskReplies = $state<Map<number, TaskReply[]>>(new Map());
  let replyDraft = $state<Record<number, string>>({});
  let replyOpen = $state<Set<number>>(new Set());
  let loadingReplies = $state<Set<number>>(new Set());

  // Imágenes pendientes del compositor de comentarios (pegar / arrastrar / adjuntar)
  type PendingImage = { id: string; data: Uint8Array; url: string; name: string };
  let replyPendingImages = $state<Record<number, PendingImage[]>>({});
  let replyDragOverTaskId = $state<number | null>(null);
  let replyComposerFileInput = $state<HTMLInputElement>();
  let replyComposerTaskId = $state<number | null>(null);

  // Edición de tareas y respuestas: modal único
  let taskModalOpen = $state(false);
  let taskModalTask = $state<Task | null>(null);
  let taskModalConfirmDelete = $state(false);
  let taskModalKind = $state<'task' | 'reminder'>('task');
  let replyModalOpen = $state(false);
  let replyModalTaskId = $state<number | null>(null);
  let replyModalReply = $state<TaskReply | null>(null);
  let replyModalConfirmDelete = $state(false);

  // Tareas como cards reordenables (SortableJS, 1 instancia por grupo)
  type Task = { id: number; text: string; done: boolean; position: number; pinned: boolean; kind?: 'task' | 'reminder'; created_at?: string | null; assigned_by: string | null; images: TaskImageRef[]; reply_count?: number };
  let savingOrder = $state(false);
  const SORT_ANIMATION = 180;

  // Orden automático (por fecha) vs manual (por position, drag & drop)
  let taskAutoSort = $state(false);
  function setAutoSort(v: boolean) {
    taskAutoSort = v;
    try { localStorage.setItem('panel_tasks_auto_sort', v ? '1' : '0'); } catch {}
  }

  const byPos = (a: Task, b: Task) => (a.position ?? 0) - (b.position ?? 0) || b.id - a.id;
  const byRecent = (a: Task, b: Task) => {
    const ta = a.created_at ?? null;
    const tb = b.created_at ?? null;
    if (ta && tb && ta !== tb) return tb.localeCompare(ta);
    if (ta || tb) return tb ? 1 : -1;
    return b.id - a.id;
  };
  const zoneSort = (list: Task[]) => [...list].sort(taskAutoSort ? byRecent : byPos);
  let pinnedZone = $derived(zoneSort(tasks.filter(t => t.pinned)));
  let pendingZone = $derived(zoneSort(tasks.filter(t => !t.pinned && !t.done)));
  let doneZone = $derived(zoneSort(tasks.filter(t => !t.pinned && t.done)));
  let reminderZone = $derived(zoneSort([...reminders]));

  let pinnedZoneEl = $state<HTMLElement | null>(null);
  let pendingZoneEl = $state<HTMLElement | null>(null);
  let doneZoneEl = $state<HTMLElement | null>(null);
  let zoneSortables: Sortable[] = [];
  // Persiste el orden DOM actual de una zona (Sortable ya movió los nodos).
  // Solo se actualiza la tarea movida: las demás conservan su posición.
  async function persistZoneOrder(zoneEl: HTMLElement, movedId: number) {
    const inst = Sortable.get(zoneEl);
    const ids = (inst ? inst.toArray() : []).map(Number).filter(n => !Number.isNaN(n));
    const targetIndex = ids.indexOf(movedId);
    const task = tasks.find(t => t.id === movedId);
    if (!task || targetIndex < 0) return;
    await moveTaskToIndex(task, targetIndex);
  }

  function setupZones() {
    destroyZones();
    const els = [pinnedZoneEl, pendingZoneEl, doneZoneEl];
    els.forEach((el, zi) => {
      if (!el) return;
      zoneSortables.push(
        new Sortable(el, {
          group: { name: 'task-zone-' + zi, pull: false, put: false },
          sort: true,
          animation: SORT_ANIMATION,
          easing: 'cubic-bezier(0.2, 1, 0.1, 1)',
          handle: '.task-drag-handle',
          draggable: '.task-card-wrap',
          ghostClass: 'task-sortable-ghost',
          chosenClass: 'task-sortable-chosen',
          dragClass: 'task-sortable-drag',
          // Sin fantasma nativo: la card (clonada) sigue al cursor
          forceFallback: true,
          fallbackOnBody: true,
          fallbackTolerance: 5,
          fallbackClass: 'task-sortable-fallback',
          delay: 150,
          delayOnTouchOnly: true,
          scrollSensitivity: 60,
          scrollSpeed: 8,
          onEnd: (evt) => {
            const from = evt.from as HTMLElement | null;
            const item = evt.item as HTMLElement | null;
            if (!from || !item || evt.oldIndex === evt.newIndex) return;
            const movedId = Number(item.dataset.id);
            if (Number.isNaN(movedId)) return;
            void persistZoneOrder(from, movedId);
          },
        })
      );
    });
  }

  function destroyZones() {
    for (const s of zoneSortables) {
      try { s.destroy(); } catch {}
    }
    zoneSortables = [];
  }

  // Las zonas se desmontan al abrir la papelera: (re)crear cuando existan
  $effect(() => {
    void showTaskTrash;
    void showReminders;
    void pinnedZoneEl;
    void pendingZoneEl;
    void doneZoneEl;
    if (!showTaskTrash && !showReminders) setupZones();
    else destroyZones();
    return () => destroyZones();
  });

  // No arrastrar mientras hay un modal de tarea abierto o se persiste el orden
  $effect(() => {
    const dis = taskModalOpen || savingOrder;
    for (const s of zoneSortables) {
      try { s.option('disabled', dis); } catch {}
    }
  });

  function ensureTaskPositions() {
    // Si el backend devuelve position 0/duplicados, inicializar por id para que el orden sea estable
    const seen = new Set(tasks.map(t => t.position));
    if (seen.size <= 1) {
      const ordered = [...tasks].sort((a, b) => b.id - a.id);
      ordered.forEach((t, i) => { t.position = (ordered.length - i) * 1024; });
      tasks = [...tasks];
    }
  }

  let pinnedCount = $derived(tasks.filter(t => t.pinned).length);
  let sortedTasks = $derived([...tasks].sort((a, b) => {
    const aPinned = !!(a as any).pinned;
    const bPinned = !!(b as any).pinned;
    if (aPinned !== bPinned) return Number(bPinned) - Number(aPinned);
    if (a.done !== b.done) return Number(a.done) - Number(b.done);
    const pa = a.position ?? 0;
    const pb = b.position ?? 0;
    if (pa !== pb) return pa - pb;
    return b.id - a.id;
  }));
  let sortedTrash = $derived([...trashTasks].sort((a, b) => {
    if (a.done !== b.done) return Number(a.done) - Number(b.done);
    const ta = (a as any).deleted_at ?? a.created_at ?? null;
    const tb = (b as any).deleted_at ?? b.created_at ?? null;
    if (ta && tb && ta !== tb) return tb.localeCompare(ta);
    return b.id - a.id;
  }));

  // Caché de URLs blob de imágenes ya descargadas: recargar la lista NO
  // vuelve a bajar las imágenes (la causa principal de lentitud tras cada
  // check). Se revoca solo al borrar una imagen o al desmontar el panel.
  const blobUrlCache = new Map<string, string>();
  function blobCacheKey(taskId: number, imageId: number, replyId?: number): string {
    return replyId === undefined ? `${taskId}:img:${imageId}` : `${taskId}:reply:${replyId}:${imageId}`;
  }
  function evictBlob(taskId: number, imageId: number, replyId?: number) {
    const key = blobCacheKey(taskId, imageId, replyId);
    const url = blobUrlCache.get(key);
    if (url) { URL.revokeObjectURL(url); blobUrlCache.delete(key); }
  }
  function pruneBlobCache(validKeys: Set<string>) {
    // Solo claves de imágenes de tarea: las de respuestas viven en loadReplies.
    for (const key of [...blobUrlCache.keys()]) {
      if (key.includes(':img:') && !validKeys.has(key)) evictBlobByKey(key);
    }
  }
  function evictBlobByKey(key: string) {
    const url = blobUrlCache.get(key);
    if (url) { URL.revokeObjectURL(url); blobUrlCache.delete(key); }
  }

  async function loadTasks() {
    loadingTasks = true;
    const t0 = performance.now();
    try {
      const fetched = await api.listTasks();
      tasksError = false;
      // Las tareas se muestran ya; las imágenes se completan en segundo plano
      // (y las ya descargadas salen de la caché blob al instante).
      tasks = fetched.map(task => ({ ...task, images: task.images ?? [] }));
      ensureTaskPositions();
      const validKeys = new Set<string>();
      for (const task of tasks) for (const img of task.images ?? []) validKeys.add(blobCacheKey(task.id, img.id));
      // Las imágenes de recordatorios ya cargadas no se podan al recargar tareas
      for (const r of reminders) for (const img of r.images ?? []) validKeys.add(blobCacheKey(r.id, img.id));
      pruneBlobCache(validKeys);
      const withImages = await Promise.all(tasks.map(async task => ({
        ...task,
        images: await addAuthorizedTaskImageUrls(task.id, task.images ?? []),
      })));
      // Solo pisar si la lista no cambió mientras descargábamos imágenes,
      // y sin perder checks optimistas hechos en el medio de la descarga.
      if (tasks.length === withImages.length && tasks.every((t, i) => t.id === withImages[i].id)) {
        tasks = withImages.map((wi, i) => {
          const cur = tasks[i];
          return cur && (cur.done !== wi.done || (cur as any).pinned !== (wi as any).pinned || cur.text !== wi.text)
            ? { ...wi, done: cur.done, pinned: (cur as any).pinned, text: cur.text, position: cur.position }
            : wi;
        });
        ensureTaskPositions();
      }
    } catch { tasksError = true; }
    finally { loadingTasks = false; perfMark('panel loadTasks', t0); }
  }

  async function addAuthorizedTaskImageUrls(taskId: number, images: TaskImageRef[], replyId?: number): Promise<TaskImageRef[]> {
    return Promise.all(images.map(async image => {
      if (image.url && !image.url.startsWith('blob:')) return image;
      const key = blobCacheKey(taskId, image.id, replyId);
      const cached = blobUrlCache.get(key);
      if (cached) return { ...image, url: cached };
      try {
        const endpoint = replyId === undefined
          ? api.getTaskImageViewUrl(taskId, image.id)
          : api.getTaskReplyImageViewUrl(taskId, replyId, image.id);
        const response = await authenticatedFetch(endpoint);
        if (!response.ok) return image;
        const url = URL.createObjectURL(await response.blob());
        blobUrlCache.set(key, url);
        return { ...image, url };
      } catch {
        return image;
      }
    }));
  }
  async function loadReminders() {
    loadingReminders = true;
    try {
      const fetched = await api.listTasks('reminder');
      remindersError = false;
      reminders = fetched.map(r => ({ ...r, images: r.images ?? [] }));
      remindersLoaded = true;
      const withImages = await Promise.all(reminders.map(async r => ({
        ...r,
        images: await addAuthorizedTaskImageUrls(r.id, r.images ?? []),
      })));
      if (reminders.length === withImages.length && reminders.every((r, i) => r.id === withImages[i].id)) {
        reminders = withImages;
      }
    } catch { remindersError = true; }
    finally { loadingReminders = false; }
  }

  async function addTask() {
    const t = newTaskText.trim();
    if (!t && !pastedImage) return;
    newTaskText = '';
    const asReminder = showReminders;
    try {
      const task = await api.createTask({ text: t || '(imagen)', assigned_by: appStore.user?.user_name || undefined, kind: asReminder ? 'reminder' : 'task' });
      if (pastedImage) {
        await api.uploadTaskImage(task.id, pastedImage, 'clipboard.webp');
        pastedImage = null;
        if (pastedImageUrl) { URL.revokeObjectURL(pastedImageUrl); pastedImageUrl = null; }
      }
      if (asReminder) await loadReminders();
      else await loadTasks();
    } catch {}
  }
  function patchTaskLocal(id: number, patch: Partial<Task>) {
    tasks = tasks.map(t => (t.id === id ? { ...t, ...patch } : t));
  }

  // FLIP: ejecuta `mutate` (puede mover la card de zona) animando el
  // desplazamiento entre la posición anterior y la nueva. Sin movimiento
  // (fijadas al tildar) o con reduced-motion, aplica el cambio directo.
  async function withFlip(id: number, mutate: () => void) {
    const root = document.querySelector('.panel-control');
    const selector = `.task-card-wrap[data-id="${id}"]`;
    const beforeEl = reducedMotion() ? null : root?.querySelector(selector);
    const before = beforeEl?.getBoundingClientRect() ?? null;
    mutate();
    if (!before) return;
    await tick();
    const afterEl = root?.querySelector(selector);
    if (!afterEl || !(afterEl instanceof HTMLElement)) return;
    const after = afterEl.getBoundingClientRect();
    const dy = before.top - after.top;
    const dx = before.left - after.left;
    if (Math.abs(dy) < 2 && Math.abs(dx) < 2) return;
    afterEl.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0px, 0px)' }],
      { duration: 450, easing: 'cubic-bezier(.22, 1, .36, 1)' },
    );
  }

  async function toggleTask(id: number) {
    const task = tasks.find(t => t.id === id);
    if (!task) return;
    const t0 = performance.now();

    // Desmarcar: vuelta a pendientes con FLIP ascendente, sin tachado previo.
    if (task.done) {
      await withFlip(id, () => patchTaskLocal(id, { done: false }));
      try {
        await enqueueAndRun({ kind: 'task-done', taskId: id, done: false });
        perfMark('panel toggleTask uncheck (ack)', t0);
      } catch {
        await withFlip(id, () => patchTaskLocal(id, { done: true }));
      }
      return;
    }

    if (checkingIds.has(id)) return;
    const op = persistOp({ kind: 'task-done', taskId: id, done: true });
    if (!reducedMotion()) {
      // 1) Tachado progresivo; la intención ya está persistida en el outbox.
      checkingIds = new Set(checkingIds).add(id);
      await waitTracked(`task:${id}`, 380);
      checkingIds = new Set([...checkingIds].filter(x => x !== id));
    }
    // 2) Commit local con deslizamiento hasta la zona de hechas (+ flash).
    justCheckedIds = new Set(justCheckedIds).add(id);
    const flashTimer = setTimeout(() => {
      checkTimers.delete(`flash:${id}`);
      justCheckedIds = new Set([...justCheckedIds].filter(x => x !== id));
    }, 700);
    checkTimers.set(`flash:${id}`, flashTimer);
    await withFlip(id, () => patchTaskLocal(id, { done: true }));
    try {
      await runPersistedOp(op);
      perfMark('panel toggleTask (ack)', t0);
    } catch {
      // Rollback animado; la op queda en el outbox y se reproduce al reiniciar.
      justCheckedIds = new Set([...justCheckedIds].filter(x => x !== id));
      await withFlip(id, () => patchTaskLocal(id, { done: false }));
    }
  }
  async function togglePin(id: number) {
    const task = tasks.find(t => t.id === id);
    if (!task || pinningTaskId !== null) return;
    const willPin = !(task as any).pinned;
    if (willPin && pinnedCount >= 3) {
      appStore.showToast('Máximo 3 tareas fijadas', 'error');
      return;
    }
    pinningTaskId = id;
    patchTaskLocal(id, { pinned: willPin } as Partial<Task>);
    try {
      await enqueueAndRun({ kind: 'task-pinned', taskId: id, pinned: willPin });
      appStore.showToast(willPin ? 'Tarea fijada ★' : 'Tarea desfijada', 'success');
    } catch (e: any) {
      patchTaskLocal(id, { pinned: !willPin } as Partial<Task>);
      const msg = e?.message || String(e);
      if (msg.includes('Máximo 3')) appStore.showToast('Máximo 3 tareas fijadas', 'error');
      else appStore.showToast('Error al fijar: ' + msg, 'error');
    } finally {
      pinningTaskId = null;
    }
  }
  // ── Reordenar con una sola llamada ──
  // Las posiciones van de menor (arriba) a mayor (abajo). Para mover una tarea
  // alcanza con ubicarla entre sus vecinas (punto medio); si el hueco se agota,
  // se renumera la zona completa (fallback poco frecuente).
  const POS_STEP = 1024;

  function zoneOf(task: Task): Task[] {
    return task.pinned ? pinnedZone : task.done ? doneZone : pendingZone;
  }

  function positionBetween(above: Task | null, below: Task | null): number | null {
    if (!above && !below) return POS_STEP;
    if (!above) {
      const value = below!.position - POS_STEP;
      return value >= 0 ? value : null;
    }
    if (!below) return above.position + POS_STEP;
    const a = above.position;
    const b = below.position;
    if (b - a < 2) return null;
    const mid = Math.floor((a + b) / 2);
    return mid > a && mid < b ? mid : null;
  }

  async function renumberZone(zone: Task[]) {
    const next = new Map(zone.map((t, i) => [t.id, (i + 1) * POS_STEP]));
    const prev = new Map(tasks.map(t => [t.id, t.position]));
    tasks = tasks.map(t => (next.has(t.id) ? { ...t, position: next.get(t.id)! } : t));
    savingOrder = true;
    try {
      for (const [id, position] of next) {
        if (prev.get(id) !== position) await api.updateTask(id, { position });
      }
    } catch {
      appStore.showToast('No se pudo guardar el orden', 'error');
      await loadTasks();
    } finally {
      savingOrder = false;
    }
  }

  /** Mueve `task` al índice `targetIndex` dentro de su zona. Una sola llamada salvo renumero. */
  async function moveTaskToIndex(task: Task, targetIndex: number) {
    // Si el orden es automático (por fecha), primero lo materializamos como manual
    // para que el arrastre no descoloque al resto de la lista.
    if (taskAutoSort) {
      const visual = [...zoneOf(task)];
      setAutoSort(false);
      await renumberZone(visual);
    }

    const zone = [...zoneOf(task)];
    const fromIdx = zone.findIndex(t => t.id === task.id);
    if (fromIdx < 0) return;
    zone.splice(fromIdx, 1);
    const idx = Math.max(0, Math.min(targetIndex, zone.length));
    if (idx === fromIdx) return;
    zone.splice(idx, 0, task);

    setAutoSort(false);

    const position = positionBetween(zone[idx - 1] ?? null, zone[idx + 1] ?? null);
    if (position === null) {
      await renumberZone(zone);
      return;
    }

    const previous = task.position;
    tasks = tasks.map(t => (t.id === task.id ? { ...t, position } : t));
    savingOrder = true;
    try {
      const updated = await api.updateTask(task.id, { position });
      if (updated && typeof updated.position === 'number' && updated.position !== position) {
        tasks = tasks.map(t => (t.id === task.id ? { ...t, position: updated.position } : t));
      }
    } catch {
      tasks = tasks.map(t => (t.id === task.id ? { ...t, position: previous } : t));
      appStore.showToast('No se pudo mover la tarea', 'error');
      await loadTasks();
    } finally {
      savingOrder = false;
    }
  }

  function onTaskCardKey(e: KeyboardEvent, id: number) {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const task = tasks.find(t => t.id === id);
    if (!task) return;
    const zone = zoneOf(task);
    const i = zone.findIndex(t => t.id === id);
    const j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (i < 0 || j < 0 || j >= zone.length) return;
    e.preventDefault();
    void moveTaskToIndex(task, j);
  }

  // ── Modal de tarea ──
  function openTaskModal(task: Task | null, confirmDelete = false, kind: 'task' | 'reminder' = 'task') {
    taskModalTask = task;
    taskModalConfirmDelete = confirmDelete;
    taskModalKind = kind;
    taskModalOpen = true;
  }
  function closeTaskModal() {
    taskModalOpen = false;
  }
  async function onTaskSaved() {
    // El modal puede convertir tarea <-> recordatorio: recargar ambas listas
    if (remindersLoaded) await Promise.all([loadTasks(), loadReminders()]);
    else await loadTasks();
  }

  function triggerImageUpload(taskId: number) {
    pendingUploadTaskId = taskId;
    imageFileInput?.click();
  }

  async function handleFileSelected(e: Event) {
    const target = e.target as HTMLInputElement;
    const file = target.files?.[0];
    const taskId = pendingUploadTaskId;
    pendingUploadTaskId = null;
    if (!file || taskId === null) return;
    try {
      uploadingTaskId = taskId;
      const buffer = await file.arrayBuffer();
      const data = new Uint8Array(buffer);
      await api.uploadTaskImage(taskId, data, file.name);
      await loadTasks();
    } catch (err) {
      appStore.alert('Error al subir imagen: ' + (err as Error).message);
    } finally {
      uploadingTaskId = null;
      target.value = '';
    }
  }

  function showPreview(url: string, owned = false) {
    const previousOwned = previewOwnedUrl;
    previewOwnedUrl = owned ? url : null;
    selectedImageUrl = url;
    if (previousOwned && previousOwned !== url) URL.revokeObjectURL(previousOwned);
  }

  function openImagePreview(taskId: number, imageId: number, url?: string | null) {
    return openPreview(api.getTaskImageViewUrl(taskId, imageId), url, blobUrlCache.get(blobCacheKey(taskId, imageId)));
  }

  async function openPreview(endpoint: string, url?: string | null, cachedUrl?: string) {
    const ready = url || cachedUrl;
    if (ready) {
      previewRequestId++;
      showPreview(ready);
      return;
    }
    const requestId = ++previewRequestId;
    try {
      const response = await authenticatedFetch(endpoint);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const objectUrl = URL.createObjectURL(await response.blob());
      if (requestId !== previewRequestId) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      showPreview(objectUrl, true);
    } catch {
      if (requestId === previewRequestId) appStore.showToast('No se pudo cargar la imagen.', 'error');
    }
  }

  function closeImagePreview() {
    previewRequestId++;
    if (previewOwnedUrl) {
      URL.revokeObjectURL(previewOwnedUrl);
      previewOwnedUrl = null;
    }
    selectedImageUrl = null;
  }

  async function removeTaskImage(taskId: number, imageId: number) {
    try {
      await api.deleteTaskImage(taskId, imageId);
      evictBlob(taskId, imageId);
      await loadTasks();
    } catch {}
  }

  // ── Replies helpers ──
  async function loadReplies(taskId: number) {
    if (loadingReplies.has(taskId)) return;
    loadingReplies.add(taskId);
    loadingReplies = new Set(loadingReplies);
    try {
      const fetched = await api.listTaskReplies(taskId);
      const validReplyKeys = new Set<string>();
      for (const reply of fetched) for (const img of reply.images ?? []) validReplyKeys.add(blobCacheKey(taskId, img.id, reply.id));
      for (const key of [...blobUrlCache.keys()]) {
        if (key.startsWith(`${taskId}:reply:`) && !validReplyKeys.has(key)) evictBlobByKey(key);
      }
      const fetchedWithImages = await Promise.all(fetched.map(async reply => ({
        ...reply,
        images: await addAuthorizedTaskImageUrls(taskId, reply.images ?? [], reply.id),
      })));
      // No pisar un check optimista hecho mientras bajaban las imágenes.
      const current = taskReplies.get(taskId) ?? [];
      const replies = fetchedWithImages.map(r => {
        const cur = current.find(x => x.id === r.id);
        return cur && cur.done !== r.done ? { ...r, done: cur.done } : r;
      });
      taskReplies.set(taskId, replies);
      taskReplies = new Map(taskReplies);
    } catch {} finally {
      loadingReplies.delete(taskId);
      loadingReplies = new Set(loadingReplies);
    }
  }
  function toggleReplyThread(taskId: number) {
    if (replyOpen.has(taskId)) {
      replyOpen.delete(taskId);
      replyOpen = new Set(replyOpen);
    } else {
      replyOpen.add(taskId);
      replyOpen = new Set(replyOpen);
      loadReplies(taskId);
    }
  }
  async function sendReply(taskId: number) {
    const text = (replyDraft[taskId] || '').trim();
    const imgs = replyPendingImages[taskId] ?? [];
    if (!text && imgs.length === 0) return;
    try {
      const reply = await api.createTaskReply(taskId, { text: text || '(imagen)', assigned_by: appStore.user?.user_name || null });
      for (const img of imgs) {
        await api.uploadTaskReplyImage(taskId, reply.id, img.data, img.name);
      }
      clearReplyPending(taskId);
      replyDraft[taskId] = '';
      replyDraft = { ...replyDraft };
      await loadReplies(taskId);
      await loadTasks();
    } catch (e:any) { appStore.showToast('Error: '+(e.message||e), 'error'); }
  }
  async function toggleReplyDone(taskId: number, replyId: number) {
    const list = taskReplies.get(taskId) || [];
    const r = list.find(x=> x.id===replyId);
    if (!r) return;
    const t0 = performance.now();
    const apply = (v: boolean) => {
      const next = (taskReplies.get(taskId) || []).map(x => (x.id === replyId ? { ...x, done: v } : x));
      taskReplies.set(taskId, next);
      taskReplies = new Map(taskReplies);
    };

    // Desmarcar: inmediato, como hasta ahora.
    if (r.done) {
      apply(false);
      try {
        await enqueueAndRun({ kind: 'reply-done', taskId, replyId, done: false });
      } catch {
        apply(true);
      }
      return;
    }

    const key = `${taskId}:${replyId}`;
    if (checkingReplyKeys.has(key)) return;
    // Marcar: el envío arranca ya; el tachado se dibuja primero y el estado
    // `done` (line-through estático) se aplica al terminar, sin pisar la animación.
    let ackError: unknown = null;
    const ack = enqueueAndRun({ kind: 'reply-done', taskId, replyId, done: true })
      .catch(e => { ackError = e; });
    if (!reducedMotion()) {
      checkingReplyKeys = new Set(checkingReplyKeys).add(key);
      await waitTracked(`reply:${key}`, 320);
    }
    await ack;
    checkingReplyKeys = new Set([...checkingReplyKeys].filter(x => x !== key));
    if (ackError) return; // nunca se aplicó `done`: la respuesta queda como estaba
    apply(true);
    perfMark('panel toggleReplyDone (ack)', t0);
  }

  // ── Modal de respuesta ──
  function openReplyModal(taskId: number, reply: TaskReply, confirmDelete = false) {
    replyModalTaskId = taskId;
    replyModalReply = reply;
    replyModalConfirmDelete = confirmDelete;
    replyModalOpen = true;
  }
  function closeReplyModal() {
    replyModalOpen = false;
  }
  async function onReplySaved() {
    if (replyModalTaskId === null) return;
    await loadReplies(replyModalTaskId);
    await loadTasks();
  }
  function triggerReplyImageUpload(taskId: number, replyId: number) {
    pendingReplyUpload = { taskId, replyId };
    replyImageFileInput?.click();
  }
  async function handleReplyFileSelected(e: Event) {
    const target = e.target as HTMLInputElement;
    const file = target.files?.[0];
    const pending = pendingReplyUpload;
    pendingReplyUpload = null;
    if (!file || !pending) return;
    const key = `${pending.taskId}:${pending.replyId}`;
    try {
      uploadingReplyKey = key;
      const buf = await file.arrayBuffer();
      const data = new Uint8Array(buf);
      await api.uploadTaskReplyImage(pending.taskId, pending.replyId, data, file.name);
      await loadReplies(pending.taskId);
    } catch (err:any) { appStore.alert('Error al subir imagen: '+(err.message||err)); }
    finally { uploadingReplyKey = null; target.value=''; }
  }
  async function removeReplyImage(taskId: number, replyId: number, imageId: number) {
    try { await api.deleteTaskReplyImage(taskId, replyId, imageId); evictBlob(taskId, imageId, replyId); await loadReplies(taskId); } catch {}
  }
  function openReplyImage(taskId: number, replyId: number, imageId: number, url?: string|null) {
    return openPreview(
      api.getTaskReplyImageViewUrl(taskId, replyId, imageId),
      url,
      blobUrlCache.get(blobCacheKey(taskId, imageId, replyId)),
    );
  }

  // ── Imágenes pendientes en el compositor de comentarios ──
  function imageFilesFrom(dt: DataTransfer | null): File[] {
    if (!dt) return [];
    const out: File[] = [];
    if (dt.items?.length) {
      for (const it of dt.items) {
        if (it.kind === 'file' && it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) out.push(f);
        }
      }
    }
    if (out.length === 0 && dt.files?.length) {
      for (const f of dt.files) if (f.type.startsWith('image/')) out.push(f);
    }
    return out;
  }

  async function filesToPending(files: File[]): Promise<PendingImage[]> {
    const out: PendingImage[] = [];
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      try {
        const buf = await file.arrayBuffer();
        out.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          data: new Uint8Array(buf),
          url: URL.createObjectURL(file),
          name: file.name || 'clipboard.webp',
        });
      } catch {}
    }
    return out;
  }

  function addReplyPending(taskId: number, imgs: PendingImage[]) {
    if (imgs.length === 0) return;
    replyPendingImages = { ...replyPendingImages, [taskId]: [...(replyPendingImages[taskId] ?? []), ...imgs] };
  }

  function removeReplyPending(taskId: number, id: string) {
    const list = replyPendingImages[taskId] ?? [];
    const found = list.find(i => i.id === id);
    if (found) URL.revokeObjectURL(found.url);
    replyPendingImages = { ...replyPendingImages, [taskId]: list.filter(i => i.id !== id) };
  }

  function clearReplyPending(taskId: number) {
    for (const i of replyPendingImages[taskId] ?? []) URL.revokeObjectURL(i.url);
    const copy = { ...replyPendingImages };
    delete copy[taskId];
    replyPendingImages = copy;
  }

  async function handleReplyPaste(taskId: number, e: ClipboardEvent) {
    const files = imageFilesFrom(e.clipboardData);
    if (files.length === 0) return;
    e.preventDefault();
    addReplyPending(taskId, await filesToPending(files));
  }

  function handleReplyDragOver(taskId: number, e: DragEvent) {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
      e.preventDefault();
      replyDragOverTaskId = taskId;
    }
  }

  async function handleReplyDrop(taskId: number, e: DragEvent) {
    e.preventDefault();
    replyDragOverTaskId = null;
    addReplyPending(taskId, await filesToPending(imageFilesFrom(e.dataTransfer)));
  }

  function triggerReplyComposerUpload(taskId: number) {
    replyComposerTaskId = taskId;
    replyComposerFileInput?.click();
  }

  async function handleReplyComposerFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const taskId = replyComposerTaskId;
    replyComposerTaskId = null;
    if (!taskId || !input.files?.length) return;
    addReplyPending(taskId, await filesToPending(Array.from(input.files)));
    input.value = '';
  }

  function handleTaskPaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) return;
        if (pastedImageUrl) URL.revokeObjectURL(pastedImageUrl);
        pastedImageUrl = URL.createObjectURL(file);
        const reader = new FileReader();
        reader.onload = (ev) => {
          const result = ev.target?.result;
          if (result instanceof ArrayBuffer) {
            pastedImage = new Uint8Array(result);
          }
        };
        reader.readAsArrayBuffer(file);
        break;
      }
    }
  }

  async function loadTrash() {
    loadingTrash = true;
    try { trashTasks = await api.listTaskTrash(); } catch { trashTasks = []; }
    finally { loadingTrash = false; }
  }

  async function restoreTaskFromTrash(id: number) {
    try {
      const wasReminder = trashTasks.find(t => t.id === id)?.kind === 'reminder';
      await api.restoreTask(id);
      await loadTrash();
      if (wasReminder && remindersLoaded) await loadReminders();
      else await loadTasks();
      appStore.showToast(wasReminder ? 'Recordatorio restaurado' : 'Tarea restaurada', 'success');
    } catch {}
  }

  function toggleTaskTrash() {
    showTaskTrash = !showTaskTrash;
    if (showTaskTrash) showReminders = false;
    if (showTaskTrash) loadTrash();
  }

  function toggleReminders() {
    showReminders = !showReminders;
    if (showReminders) {
      showTaskTrash = false;
      if (!remindersLoaded) void loadReminders();
    }
  }

  // ── Entregas pendientes ──
  let entregas = $state<any[]>([]);
  let loadingData = $state(false);
  const PLAN_FECHA = 'plan_permanente';

  // ── Todos los clientes (para grupos) ──
  let todosLosClientes = $state<any[]>([]);

  async function loadDashboardPanel() {
    loadingData = true;
    try {
      // Caché compartida con MapaClientes: la misma query y la misma clave, así el
      // panel lee siempre los mismos datos que el mapa. El plan es el permanente
      // ('plan_permanente'), se trae aparte porque es específico del panel.
      const base = await cacheStore.fetch(`mapa-base:${mapaStore.filtroRecencia}`, async () => {
        const data = await api.getMapaDashboard(mapaStore.fecha, false, mapaStore.filtroRecencia);
        return { clientes: data.clientes, entregas: data.entregas };
      }, 60000);
      entregas = filtrarEntregasActivas(base.entregas);
      todosLosClientes = base.clientes;

      // Grupos iguales al mapa: solo clientes con entregas activas hoy, sin grupos vacíos
      const idsActivos = new Set<number>();
      for (const e of entregas) {
        if (e.id != null) idsActivos.add(e.id);
        for (const f of (e.facturas || [])) if (f.cliente_id) idsActivos.add(f.cliente_id);
      }
      const plan = await api.getPlanViaje(PLAN_FECHA);
      if (plan && plan.grupos && plan.grupos.length > 0) {
        const gruposFiltrados = plan.grupos
          .map((g: any) => ({
            ...g,
            clienteIds: (g.clienteIds || []).filter((id: number) => idsActivos.has(id)),
            ordenRuta: (g.ordenRuta || []).filter((id: number) => idsActivos.has(id)),
          }))
          .filter((g: any) => (g.clienteIds || []).length > 0);
        planGrupos = gruposFiltrados;
        planViajeId = gruposFiltrados.length > 0 ? plan.id : null;
      } else {
        planGrupos = [];
        planViajeId = null;
      }
      try {
        const cfg = await api.getMapaConfig();
        clusterMin = cfg.cluster_min || 0;
      } catch {}
    } catch {
      entregas = []; todosLosClientes = []; planGrupos = []; planViajeId = null;
    }
    finally { loadingData = false; }
  }

  function filtrarEntregasActivas(lista: any[]): any[] {
    return lista
      .map((e: any) => {
        const farr = Array.isArray(e.facturas) ? e.facturas : [e];
        const activas = farr.filter((f: any) =>
          f.estado_kanban !== 'NO_CONFIRMADO' && f.estado_kanban !== 'ENTREGADO' && f.estado_kanban !== 'ARCHIVADO'
        );
        if (activas.length === 0) return null;
        return { ...e, facturas: activas };
      })
      .filter(Boolean);
  }

  function buscarCliente(id: number): any | null {
    return todosLosClientes.find(c => c.id === id) ?? entregas.find(e => e.id === id) ?? null;
  }

  function idsOrdenadosGrupo(g: any): number[] {
    const visto = new Set<number>();
    const out: number[] = [];
    for (const id of g.ordenRuta || []) {
      if (!visto.has(id)) { visto.add(id); out.push(id); }
    }
    for (const id of g.clienteIds || []) {
      if (!visto.has(id)) { visto.add(id); out.push(id); }
    }
    return out;
  }

  function facturasDelCliente(id: number): any[] {
    return entregas.filter((f: any) =>
      f.cliente_id === id &&
      f.estado_kanban !== 'NO_CONFIRMADO' &&
      f.estado_kanban !== 'ENTREGADO' &&
      f.estado_kanban !== 'ARCHIVADO'
    );
  }

  function normDirPanel(s: any): string {
    return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  // Orden canónico: menor fecha primero, desempata por número e id.
  // La card muestra siempre la primera factura (dirección real de entrega).
  function facturasOrdenadasDelCliente(id: number): any[] {
    return facturasDelCliente(id).sort((a: any, b: any) =>
      String(a.fecha || '').localeCompare(String(b.fecha || '')) ||
      String(a.numero_factura || '').localeCompare(String(b.numero_factura || ''), undefined, { numeric: true }) ||
      ((a.id ?? 0) - (b.id ?? 0))
    );
  }

  function displayCliente(clienteId: number): {
    ec: any | null; primera: any | null; nombre: string; domicilio: string;
    piso: string; multiDir: number; todasDirs: string[]; factsOrdenadas: any[];
  } {
    const ec = buscarCliente(clienteId);
    const factsOrdenadas = facturasOrdenadasDelCliente(clienteId);
    const primera = factsOrdenadas[0] ?? null;
    const doms = new Set(
      factsOrdenadas.map((x: any) => normDirPanel(x.cliente_domicilio)).filter(Boolean)
    );
    return {
      ec,
      primera,
      nombre: primera?.cliente_nombre || ec?.nombre || '',
      domicilio: primera?.cliente_domicilio || ec?.domicilio || '',
      piso: primera?.cliente_piso_depto || '',
      multiDir: doms.size > 1 ? doms.size - 1 : 0,
      todasDirs: [...doms],
      factsOrdenadas
    };
  }

  function irAFacturacion(facturaId: number) {
    appStore.pendingInvoiceId = facturaId;
    appStore.currentTab = 'facturacion';
  }

  function abrirPrimeraFactura(clienteId: number) {
    const facts = facturasOrdenadasDelCliente(clienteId);
    if (facts.length > 0) {
      irAFacturacion(facts[0].id);
    } else {
      appStore.showToast('Este cliente no tiene facturas activas', 'error');
    }
  }

  // ── Factura detalle expandible (solo panel) ──
  let expandedFacturas = $state<Set<number>>(new Set());
  let facturaItemsCache = $state<Map<number, any[]>>(new Map());
  let loadingFacturas = $state<Set<number>>(new Set());

  function isExpanded(id: number): boolean {
    return expandedFacturas.has(id);
  }

  async function toggleFactura(f: any) {
    const fid = f.id as number;
    if (expandedFacturas.has(fid)) {
      expandedFacturas.delete(fid);
      expandedFacturas = new Set(expandedFacturas);
      return;
    }
    expandedFacturas.add(fid);
    expandedFacturas = new Set(expandedFacturas);
    if (facturaItemsCache.has(fid) || loadingFacturas.has(fid)) return;
    if (Array.isArray(f.items) && f.items.length > 0) {
      facturaItemsCache.set(fid, f.items);
      facturaItemsCache = new Map(facturaItemsCache);
      return;
    }
    loadingFacturas.add(fid);
    loadingFacturas = new Set(loadingFacturas);
    try {
      const { items } = await api.getFactura(fid);
      facturaItemsCache.set(fid, items ?? []);
      facturaItemsCache = new Map(facturaItemsCache);
    } catch {
      expandedFacturas.delete(fid);
      expandedFacturas = new Set(expandedFacturas);
    } finally {
      loadingFacturas.delete(fid);
      loadingFacturas = new Set(loadingFacturas);
    }
  }

  const entregasActivasCount = $derived(entregas.filter((e: any) =>
    e.estado_kanban !== 'NO_CONFIRMADO' && e.estado_kanban !== 'ENTREGADO' && e.estado_kanban !== 'ARCHIVADO'
  ).length);

  // ── Plan de viaje ──
  let planGrupos = $state<any[]>([]);
  let planViajeId = $state<string | null>(null);
  let planDirty = $state(false);
  let clusterMin = $state(0);
  let dragCliente = $state<{ clienteId: number; grupoOrigen: string | null } | null>(null);
  let dragEl = $state<HTMLElement | null>(null);
  let dragOverGrupo = $state<string | null>(null);
  let showKanbanViajes = $state(false);
  let editandoNombreGrupo = $state<string | null>(null);
  let editandoNombreValue = $state('');
  let dragColIdx = $state<number | null>(null);
  let dragOverColIdx = $state<number | null>(null);

  function guardarPlanPanel() {
    if (planGrupos.length === 0) return;
    const data = { fecha: PLAN_FECHA, grupos: planGrupos };
    if (planViajeId) {
      api.updatePlanViaje(planViajeId, data).then(() => { planDirty = false; appStore.showToast('Plan actualizado', 'success'); }).catch(() => { appStore.showToast('Error al guardar', 'error'); });
    } else {
      api.savePlanViaje(data).then((res) => { planViajeId = res.id; planDirty = false; appStore.showToast('Plan guardado', 'success'); }).catch(() => { appStore.showToast('Error al guardar', 'error'); });
    }
  }

  function grupoDelClientePanel(clienteId: number): any | null {
    for (const g of planGrupos) {
      if (g.clienteIds.includes(clienteId)) return g;
    }
    return null;
  }

  function clientesSinGrupo() {
    const agrupados = new Set<number>();
    for (const g of planGrupos) {
      for (const id of g.clienteIds) agrupados.add(id);
    }
    const idsEntregaHoy = new Set(entregas.map((e: any) => e.cliente_id));
    return (todosLosClientes.length > 0 ? todosLosClientes : entregas).filter((e: any) => {
      if (agrupados.has(e.id)) return false;
      const tienePendientes = (e.pedidos_pendientes ?? 0) > 0;
      const tieneEntregaHoy = idsEntregaHoy.has(e.id);
      return tienePendientes || tieneEntregaHoy;
    });
  }

  function dragStartCliente(clienteId: number, grupoId: string | null, el: HTMLElement) {
    dragCliente = { clienteId, grupoOrigen: grupoId };
    dragEl = el;
    animate(el, {
      scale: 1.04,
      opacity: 0.85,
      boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
      duration: 200,
      ease: 'outQuad',
    });
  }

  function dragOverGrupoFn(grupoId: string) {
    dragOverGrupo = grupoId;
  }

  function dragLeaveGrupo() {
    dragOverGrupo = null;
  }

  function dropEnGrupo(grupoId: string | null) {
    if (!dragCliente) return;
    const { clienteId, grupoOrigen } = dragCliente;
    if (grupoOrigen === grupoId) { dragCliente = null; dragEl = null; dragOverGrupo = null; return; }
    const nuevosGrupos = planGrupos.map((g: any) => {
      let ids = [...g.clienteIds];
      let orden = [...(g.ordenRuta || [])];
      if (g.id === grupoOrigen) {
        ids = ids.filter((id: number) => id !== clienteId);
        orden = orden.filter((id: number) => id !== clienteId);
      }
      if (g.id === grupoId) {
        if (!ids.includes(clienteId)) {
          ids = [...ids, clienteId];
          orden = [...orden, clienteId];
        }
      }
      return { ...g, clienteIds: ids, ordenRuta: orden };
    });
    planGrupos = nuevosGrupos;
    planDirty = true;
    if (dragEl) {
      animate(dragEl, {
        scale: [1.04, 1],
        boxShadow: ['0 4px 12px rgba(0,0,0,0.2)', 'none'],
        duration: 300,
        ease: spring({ stiffness: 180, damping: 14 }),
      });
    }
    dragCliente = null;
    dragEl = null;
    dragOverGrupo = null;
  }

  function quitarDeGrupoPanel(clienteId: number, grupoId: string) {
    const nuevosGrupos = planGrupos.map((g: any) => {
      if (g.id !== grupoId) return g;
      return {
        ...g,
        clienteIds: g.clienteIds.filter((id: number) => id !== clienteId),
        ordenRuta: (g.ordenRuta || []).filter((id: number) => id !== clienteId),
      };
    });
    planGrupos = nuevosGrupos;
    planDirty = true;
  }

  function iniciarRenombrarGrupo(grupoId: string, nombre: string) {
    editandoNombreGrupo = grupoId;
    editandoNombreValue = nombre;
  }

  function confirmarRenombrarGrupo() {
    if (!editandoNombreGrupo) return;
    if (editandoNombreValue.trim()) {
      planGrupos = planGrupos.map(g =>
        g.id === editandoNombreGrupo ? { ...g, nombre: editandoNombreValue.trim() } : g
      );
      planDirty = true;
    }
    editandoNombreGrupo = null;
  }

  function cancelarRenombrarGrupo() {
    editandoNombreGrupo = null;
  }

  function moverGrupoIzquierda(idx: number) {
    if (idx <= 0) return;
    const nuevos = [...planGrupos];
    [nuevos[idx - 1], nuevos[idx]] = [nuevos[idx], nuevos[idx - 1]];
    planGrupos = nuevos;
    planDirty = true;
  }

  function moverGrupoDerecha(idx: number) {
    if (idx >= planGrupos.length - 1) return;
    const nuevos = [...planGrupos];
    [nuevos[idx], nuevos[idx + 1]] = [nuevos[idx + 1], nuevos[idx]];
    planGrupos = nuevos;
    planDirty = true;
  }

  function handleColDragStart(idx: number, e: DragEvent) {
    dragColIdx = idx;
    e.dataTransfer!.effectAllowed = 'move';
  }

  function handleColDragOver(idx: number) {
    dragOverColIdx = idx;
  }

  function handleColDragLeave() {
    dragOverColIdx = null;
  }

  function handleColDrop(idx: number) {
    if (dragColIdx === null) { dragOverColIdx = null; return; }
    if (dragColIdx === idx) { dragColIdx = null; dragOverColIdx = null; return; }
    const nuevos = [...planGrupos];
    const [moved] = nuevos.splice(dragColIdx, 1);
    nuevos.splice(idx, 0, moved);
    planGrupos = nuevos;
    planDirty = true;
    dragColIdx = null;
    dragOverColIdx = null;
  }

  // ── Actividad (facturas + pagos + entregas) ──
  type ActivityItem = { id: number; type: 'factura' | 'pago' | 'entrega'; color: string; message: string; time: string; section: string };
  let activity = $state<ActivityItem[]>([]);
  let usersMap = $state<Map<number, string>>(new Map());
  let dismissed = $state<Set<string>>(new Set());

  function loadDismissed() {
    try {
      const arr = JSON.parse(localStorage.getItem('panel_dismissed_activity') || '[]');
      dismissed = new Set(arr);
    } catch { dismissed = new Set(); }
  }
  function saveDismissed() {
    localStorage.setItem('panel_dismissed_activity', JSON.stringify([...dismissed]));
  }
  function dismissActivity(key: string) {
    dismissed.add(key);
    saveDismissed();
    activity = activity.filter(a => `${a.type}-${a.id}` !== key);
  }

  async function loadActivity() {
    try {
      const [facturas, facturasEntregadas, pagos, usuarios] = await Promise.all([
        api.listFacturas({ limit: 30 }),
        api.listFacturas({ estado_entrega: 'ENTREGADO', limit: 20 }),
        cacheStore.fetch('pagos', () => api.listPagos(), 60000),
        api.getUsers(),
      ]);
      usersMap = new Map((usuarios || []).map((u: any) => [u.id, u.full_name]));
      const items: ActivityItem[] = [];
      const now = new Date();
      const todayStr = now.toISOString().split('T')[0];

      for (const f of (facturas || []).filter((x: any) => x.estado_kanban !== 'NO_CONFIRMADO')) {
        if ((f.created_at || '').startsWith(todayStr)) {
          const userName = (f.created_by != null ? usersMap.get(f.created_by) : '') || '';
          items.push({
            id: f.id,
            type: 'factura',
            color: '#22c55e',
            message: `Factura ${f.numero_factura || '#' + f.id} — $${(f.total || 0).toLocaleString('es-AR')}${userName ? ` (por ${userName})` : ''}`,
            time: f.created_at || '',
            section: f.cliente_nombre || 'Cliente',
          });
        }
      }

      for (const f of (facturasEntregadas || []).filter((x: any) => x.estado_kanban !== 'NO_CONFIRMADO')) {
        items.push({
          id: f.id,
          type: 'entrega',
          color: '#3b82f6',
          message: `📦 Entrega: Factura ${f.numero_factura || '#' + f.id} — $${(f.total || 0).toLocaleString('es-AR')} (${f.cliente_nombre || 'Cliente'})`,
          time: f.created_at || '',
          section: f.cliente_nombre || 'Cliente',
        });
      }

      for (const p of (pagos || [])) {
        if ((p.created_at || '').startsWith(todayStr)) {
          const isAuto = Number(p.user_id) === 0
          items.push({
            id: p.id,
            type: 'pago',
            color: isAuto ? '#8b5cf6' : '#f59e0b',
            message: isAuto
              ? `🤖 Pago automático de $${(p.amount || 0).toLocaleString('es-AR')}`
              : `Pago de $${(p.amount || 0).toLocaleString('es-AR')}`,
            time: p.created_at || '',
            section: p.method || 'Pago',
          });
        }
      }

      items.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
      activity = items.slice(0, 20);
    } catch { activity = []; }
  }

  async function refreshActivity() {
    cacheStore.invalidate('pagos');
    await loadActivity();
  }

  // ── Notas (API global) ──
  let notes = $state('');
  let noteHistory = $state<Array<{ id: number; content: string; created_at: string }>>([]);
  let showNotesModal = $state(false);
  let notesTemp = $state('');
  let savingNote = $state(false);
  let currentPage = $state(0);
  let historyExpanded = $state(false);

  let pages = $derived(notes ? notes.split('\n---\n') : ['']);
  let totalPages = $derived(pages.length);
  let isFirstPage = $derived(currentPage === 0);
  let isLastPage = $derived(currentPage >= pages.length - 1);

  function mergeCurrentPage() {
    const all = [...pages];
    all[currentPage] = notesTemp;
    notes = all.join('\n---\n');
  }

  function goToPage(idx: number) {
    if (idx === currentPage) return;
    mergeCurrentPage();
    currentPage = idx;
    notesTemp = pages[idx] ?? '';
  }

  function prevSec() { if (currentPage > 0) goToPage(currentPage - 1); }
  function nextSec() { if (currentPage < pages.length - 1) goToPage(currentPage + 1); }

  function addPage() {
    mergeCurrentPage();
    notes = notes + '\n---\n';
    const newPages = notes.split('\n---\n');
    currentPage = newPages.length - 1;
    notesTemp = '';
  }

  function deleteCurrentPage() {
    if (pages.length <= 1) return;
    const all = [...pages];
    all.splice(currentPage, 1);
    notes = all.join('\n---\n');
    if (currentPage >= all.length) currentPage = all.length - 1;
    notesTemp = all[currentPage] ?? '';
  }

  let diffs = $derived(
    noteHistory.map((entry, i) => {
      const older = i < noteHistory.length - 1 ? noteHistory[i + 1].content : notes;
      const newer = entry.content;
      return { id: entry.id, date: entry.created_at, lines: diffLines(older, newer) };
    })
  );

  function diffLines(oldText: string, newText: string): Array<{ type: 'add' | 'remove' | 'same'; text: string }> {
    const oldLines = (oldText || '').split('\n');
    const newLines = (newText || '').split('\n');
    const dp: number[][] = Array.from({ length: oldLines.length + 1 }, () =>
      Array(newLines.length + 1).fill(0)
    );
    for (let i = 1; i <= oldLines.length; i++) {
      for (let j = 1; j <= newLines.length; j++) {
        dp[i][j] = oldLines[i - 1] === newLines[j - 1]
          ? dp[i - 1][j - 1] + 1
          : Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
    let i = oldLines.length, j = newLines.length;
    const rev: Array<{ type: 'add' | 'remove' | 'same'; text: string }> = [];
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
        rev.push({ type: 'same', text: oldLines[i - 1] });
        i--; j--;
      } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
        rev.push({ type: 'add', text: newLines[j - 1] });
        j--;
      } else {
        rev.push({ type: 'remove', text: oldLines[i - 1] });
        i--;
      }
    }
    rev.reverse();
    return rev;
  }

  async function loadNotes() {
    try {
      const data = await api.getNotes();
      notes = data.content || '';
      noteHistory = data.history || [];
      const loadedPages = notes.split('\n---\n');
      if (currentPage >= loadedPages.length) currentPage = Math.max(0, loadedPages.length - 1);
      notesTemp = loadedPages[currentPage] ?? '';
    } catch { notes = ''; noteHistory = []; notesTemp = ''; currentPage = 0; }
  }
  async function saveNote() {
    mergeCurrentPage();
    if (!notes) return;
    savingNote = true;
    try {
      await api.saveNotes({ content: notes });
      await loadNotes();
    } catch { } finally { savingNote = false; }
  }
  async function deleteNoteEntry(id: number) {
    try {
      await api.deleteNote(id);
      await loadNotes();
    } catch {}
  }
  function openNotes() {
    const loadedPages = notes.split('\n---\n');
    currentPage = 0;
    notesTemp = loadedPages[0] ?? '';
    historyExpanded = false;
    notesTab = 'notas';
    closePViewer();
    showNotesModal = true;
  }
  function closeNotes() { showNotesModal = false; }

  // ── Mini-drive de excels (pestaña Archivos junto a Notas) ──
  type ProspectoFileMeta = { id: number; name: string; original_filename: string; mime_type: string; size_bytes: number; sheets_meta: string; created_at: string };
  type PSheet = { name: string; header: string[]; rows: string[][]; abs: number[]; links: Record<string, string>; rowOff: number; colOff: number };
  let notesTab = $state<'notas' | 'archivos'>('notas');
  let pFiles = $state<ProspectoFileMeta[]>([]);
  let loadingPFiles = $state(false);
  let uploadingPFile = $state(false);
  let pFileInput = $state<HTMLInputElement>();
  let pViewing = $state<ProspectoFileMeta | null>(null);
  let pSheets = $state<PSheet[]>([]);
  let pSheetIdx = $state(0);
  let pLoadingSheet = $state(false);
  let pSearch = $state('');

  let pCurrentSheet = $derived(pSheets[pSheetIdx] ?? null);
  let pFilteredRows = $derived((() => {
    const sh = pSheets[pSheetIdx];
    if (!sh) return [];
    const q = pSearch.trim().toLowerCase();
    const all = sh.rows.map((row, idx) => ({ row, abs: sh.abs[idx] ?? 0 }));
    if (!q) return all;
    return all.filter(({ row }) => row.some(c => (c || '').toLowerCase().includes(q)));
  })());

  function pSheetsSummary(f: ProspectoFileMeta): string {
    try {
      const meta = JSON.parse(f.sheets_meta || '[]');
      if (!Array.isArray(meta) || meta.length === 0) return 'Excel';
      return meta.map((s: any) => `${s.n} (${s.r})`).join(' · ');
    } catch { return 'Excel'; }
  }

  function formatBytes(n: number): string {
    if (!n) return '0 KB';
    if (n < 1024) return `${n} B`;
    return `${(n / 1024).toFixed(n < 102400 ? 0 : 1)} KB`;
  }

  async function loadPFiles() {
    loadingPFiles = true;
    try { pFiles = await api.listProspectoFiles(); } catch { pFiles = []; }
    finally { loadingPFiles = false; }
  }

  function triggerPUpload() { pFileInput?.click(); }

  async function handlePUpload(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = input.files;
    if (!files || files.length === 0) return;
    uploadingPFile = true;
    try {
      for (const file of Array.from(files)) {
        const lower = file.name.toLowerCase();
        if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
          appStore.showToast(`${file.name}: solo .xlsx/.xls`, 'error');
          continue;
        }
        if (file.size > 10 * 1024 * 1024) {
          appStore.showToast(`${file.name}: muy grande (máx 10MB)`, 'error');
          continue;
        }
        const buf = await file.arrayBuffer();
        let sheetsMeta = '[]';
        try {
          const wb = XLSX.read(buf, { type: 'array' });
          sheetsMeta = JSON.stringify(wb.SheetNames.map(n => {
            const ws = wb.Sheets[n];
            const ref = ws['!ref'];
            let r = 0, c = 0;
            if (ref) {
              const range = XLSX.utils.decode_range(ref);
              r = range.e.r - range.s.r + 1;
              c = range.e.c - range.s.c + 1;
            }
            return { n, r, c };
          }));
        } catch {}
        await api.uploadProspectoFile(file.name.replace(/\.(xlsx|xls)$/i, ''), sheetsMeta, new Uint8Array(buf), file.name);
      }
      await loadPFiles();
      appStore.showToast('Archivo subido', 'success');
    } catch (err: any) {
      appStore.showToast('Error al subir: ' + (err?.message || String(err)), 'error');
    } finally {
      uploadingPFile = false;
      input.value = '';
    }
  }

  async function openPViewer(f: ProspectoFileMeta) {
    pViewing = f;
    pSheets = [];
    pSheetIdx = 0;
    pSearch = '';
    pLoadingSheet = true;
    try {
      const bytes = await api.downloadProspectoBytes(f.id);
      const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
      pSheets = wb.SheetNames.map(n => {
        const ws = wb.Sheets[n];
        const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
        // Mapa de hipervínculos nativos del Excel (HYPERLINK / links insertados)
        const links: Record<string, string> = {};
        let rowOff = 0, colOff = 0;
        try {
          const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
          if (range) {
            rowOff = range.s.r;
            colOff = range.s.c;
            for (let r = range.s.r; r <= range.e.r; r++) {
              for (let c = range.s.c; c <= range.e.c; c++) {
                const cell = ws[XLSX.utils.encode_cell({ r, c })];
                const target = (cell as any)?.l?.Target;
                if (typeof target === 'string' && /^https?:\/\//i.test(target.trim())) {
                  links[`${r},${c}`] = target.trim();
                }
              }
            }
          }
        } catch {}
        const norm = aoa.map(row => (Array.isArray(row) ? row : []).map(v => (v == null ? '' : String(v))));
        const header = norm[0] ?? [];
        const rows: string[][] = [];
        const abs: number[] = [];
        norm.slice(1).forEach((row, i) => {
          if (!row.some(v => (v || '').trim() !== '')) return;
          rows.push(row);
          abs.push(rowOff + 1 + i);
        });
        return { name: n, header, rows, abs, links, rowOff, colOff };
      });
    } catch (err: any) {
      appStore.showToast('No se pudo abrir: ' + (err?.message || String(err)), 'error');
      pViewing = null;
    } finally {
      pLoadingSheet = false;
    }
  }

  function closePViewer() { pViewing = null; pSheets = []; pSheetIdx = 0; pSearch = ''; }

  async function deletePFile(id: number) {
    try {
      await api.deleteProspectoFile(id);
      if (pViewing?.id === id) closePViewer();
      await loadPFiles();
      appStore.showToast('Archivo eliminado', 'success');
    } catch (err: any) {
      appStore.showToast('Error al eliminar: ' + (err?.message || String(err)), 'error');
    }
  }

  async function downloadPFile(f: ProspectoFileMeta) {
    try {
      const bytes = await api.downloadProspectoBytes(f.id);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const objectUrl = URL.createObjectURL(new Blob([buffer]));
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = f.original_filename || f.name || 'archivo.xlsx';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err: any) {
      appStore.showToast('Error al descargar: ' + (err?.message || String(err)), 'error');
    }
  }

  /** Devuelve URL si la celda es un link (hipervínculo del Excel, URL, www., Instagram). absR = fila absoluta en la hoja. */
  function cellLinkUrl(sh: PSheet, absR: number, c: number, text: string): string | null {
    const explicit = (sh.links[`${absR},${sh.colOff + c}`] || '').trim();
    if (explicit && /^https?:\/\//i.test(explicit)) return explicit;
    const s = (text || '').trim();
    if (!s) return null;
    if (/^https?:\/\//i.test(s)) return s;
    if (/^www\./i.test(s)) return 'https://' + s;
    if (/^instagram\.com\//i.test(s)) return 'https://' + s;
    const m = s.match(/^@([A-Za-z0-9._]{1,30})$/);
    if (m) return `https://instagram.com/${m[1]}`;
    return null;
  }

  async function openCellLink(url: string) {
    try { await shellOpen(url); }
    catch (err: any) { appStore.showToast('No se pudo abrir el link', 'error'); }
  }

  // ── Helpers ──
  const taskCount = $derived(tasks.length);
  const taskDone = $derived(tasks.filter(t => t.done).length);
  const taskPct = $derived(taskCount > 0 ? Math.round(taskDone * 100 / taskCount) : 0);

  function shortTime(full: string): string {
    if (!full) return '';
    const d = new Date(full);
    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }
    if (full.includes('T')) {
      const t = full.split('T')[1];
      return t?.slice(0, 5) || '';
    }
    const parts = full.split(' ');
    if (parts.length >= 2) return parts[1]?.slice(0, 5) || '';
    return full;
  }

  function formatShortDate(iso: string): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso.slice(0, 10);
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  let activityInterval: ReturnType<typeof setInterval>;
  // ── Revisión de saldos ──
  type RevisionRow = { id: number; numero: string; cliente: string; total: number; saldo: number; entregado_at: string };
  let revisionRows = $state<RevisionRow[]>([]);
  let loadingRevision = $state(false);
  let showRevision = $state(false);
  let showRevPagoDialog = $state(false);
  let revPagoRow = $state<RevisionRow | null>(null);

  async function loadRevision() {
    loadingRevision = true;
    try {
      const [fs, ps] = await Promise.all([
        api.listFacturas({ revision_saldo: true, with_items: false, limit: 500 }),
        cacheStore.fetch('pagos', () => api.listPagos(), 120000),
      ]);
      const pagosByInv = new Map<number, number>();
      for (const p of ps) pagosByInv.set(p.invoice_id, (pagosByInv.get(p.invoice_id) || 0) + (p.amount || 0));
      revisionRows = fs.map(f => ({
        id: f.id,
        numero: f.numero_factura || f.numero_presupuesto || '',
        cliente: f.cliente_nombre || '',
        total: f.total || 0,
        saldo: Math.max(0, (f.total || 0) - (pagosByInv.get(f.id) || 0)),
        entregado_at: f.entregado_at || '',
      }));
    } catch {
      revisionRows = [];
    } finally {
      loadingRevision = false;
    }
  }

  function formatCurrency(n: number): string {
    return '$' + n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  async function revisionEfectivo(row: RevisionRow) {
    if (row.saldo <= 0) {
      appStore.alert('Esta factura no tiene saldo pendiente.');
      return;
    }
    try {
      await api.addPago({
        invoice_id: row.id,
        amount: row.saldo,
        date: entregadoAtInputDate(row.entregado_at) || new Date().toISOString().slice(0, 10),
        method: 'Efectivo',
        user_id: appStore.user?.user_id || 0,
      });
      revisionRows = revisionRows.filter(r => r.id !== row.id);
      cacheStore.invalidate('facturas');
      cacheStore.invalidate('pagos');
      appStore.showToast('Saldo pagado en efectivo', 'success');
    } catch (e) {
      appStore.alert('Error al registrar pago: ' + (e as Error).message);
    }
  }

  async function revisionNoPagado(row: RevisionRow) {
    try {
      await api.patchInvoiceField(row.id, 'revision_saldo', false);
      revisionRows = revisionRows.filter(r => r.id !== row.id);
      cacheStore.invalidate('facturas');
      appStore.showToast('Devuelta a la ficha como pendiente', 'success');
    } catch (e) {
      appStore.alert('Error al actualizar revisión: ' + (e as Error).message);
    }
  }

  function revisionOtroMedio(row: RevisionRow) {
    revPagoRow = row;
    showRevPagoDialog = true;
  }

  function handleRevPagoSaved() {
    const id = revPagoRow?.id;
    showRevPagoDialog = false;
    revPagoRow = null;
    if (id != null) revisionRows = revisionRows.filter(r => r.id !== id);
    cacheStore.invalidate('facturas');
    cacheStore.invalidate('pagos');
    loadRevision();
  }

  let panelInterval: ReturnType<typeof setInterval>;

  function refrescarPanel() {
    if (planDirty) return;
    if (appStore.currentTab !== 'panel-control') return;
    cacheStore.invalidate('mapa-base');
    loadDashboardPanel();
    loadRevision();
  }

  function onVisibilityPanel() {
    if (document.visibilityState === 'visible') refrescarPanel();
  }

  onMount(() => {
    try { taskAutoSort = localStorage.getItem('panel_tasks_auto_sort') === '1'; } catch {}
    loadTasks();
    loadNotes();
    // Sin invalidar 'mapa-base' al montar: se reutiliza la caché compartida
    // con el Mapa (TTL 60s); el refresco periódico ya la invalida.
    loadDashboardPanel();
    loadRevision();
    loadActivity();
    loadDismissed();
    activityInterval = setInterval(() => {
      if (appStore.currentTab === 'panel-control') void loadActivity();
    }, 60000);
    panelInterval = setInterval(refrescarPanel, 60000);
    document.addEventListener('visibilitychange', onVisibilityPanel);
    const unsubscribeTasks = taskEvents.subscribe(() => {
      if (!showTaskTrash) void loadTasks();
      if (remindersLoaded) void loadReminders();
    });
    return () => unsubscribeTasks();
  });

  onDestroy(() => {
    if (activityInterval) clearInterval(activityInterval);
    if (panelInterval) clearInterval(panelInterval);
    document.removeEventListener('visibilitychange', onVisibilityPanel);
    for (const list of Object.values(replyPendingImages)) {
      for (const img of list) URL.revokeObjectURL(img.url);
    }
    if (previewOwnedUrl) { URL.revokeObjectURL(previewOwnedUrl); previewOwnedUrl = null; }
    for (const key of [...blobUrlCache.keys()]) evictBlobByKey(key);
    for (const t of checkTimers.values()) clearTimeout(t);
    checkTimers.clear();
  });
</script>

<div class="panel-control">
  <div class="panel-top">
    <!-- LISTA DE TAREAS -->
    <div class="card card-tasks">
      <div class="card-header">
        <div class="card-title-row">
          <svg class="card-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
          <span class="card-title">{showReminders ? 'RECORDATORIOS' : 'LISTA DE TAREAS'}</span>
        </div>
        <div class="card-header-actions">
          <button class="task-sort-btn" class:active={taskAutoSort} onclick={() => setAutoSort(!taskAutoSort)} title={taskAutoSort ? 'Orden automático (recientes primero) — clic para orden manual' : 'Orden manual — clic para orden automático'} aria-label="Cambiar orden" aria-pressed={taskAutoSort}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="10" x2="12" y2="3"/><polyline points="8 7 12 3 16 7"/><line x1="12" y1="14" x2="12" y2="21"/><polyline points="8 17 12 21 16 17"/></svg>
          </button>
          <button class="foda-btn" onclick={() => showFoda = true} title="Análisis FODA" aria-label="Abrir análisis FODA">
            <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2A10 10 0 0 0 2 12h6a4 4 0 0 1 4 4v6A10 10 0 0 0 12 2z" fill="#00b8e6"/><path d="M12 2A10 10 0 0 1 22 12h-6a4 4 0 0 0-4-4V2z" fill="#8b00b8"/><path d="M16 12a4 4 0 0 0-4 4v6a10 10 0 0 0 10-10h-6z" fill="#00b3a4"/><path d="M12 12a4 4 0 0 0-4 4H2a10 10 0 0 0 10 10v-6a4 4 0 0 1 0-8z" fill="#8fd400"/></svg>
            <span>FODA</span>
          </button>
          <button class="task-sort-btn" onclick={() => openTaskModal(null, false, showReminders ? 'reminder' : 'task')} title={showReminders ? 'Nuevo recordatorio (con detalle)' : 'Nueva tarea (con detalle)'} aria-label={showReminders ? 'Nuevo recordatorio con detalle' : 'Nueva tarea con detalle'}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
          <button class="task-sort-btn" class:active={showReminders} onclick={toggleReminders} title="Recordatorios (ocultos)" aria-label="Ver recordatorios" aria-pressed={showReminders}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
            {#if remindersLoaded && reminders.length > 0}<span class="reminder-count">{reminders.length > 99 ? '99+' : reminders.length}</span>{/if}
          </button>
          <button class="card-trash-btn" onclick={toggleTaskTrash} aria-label="Papelera de tareas">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
          </button>
          {#if !showTaskTrash && !showReminders}
            <span class="card-badge">{#if pinnedCount}<span class="badge-pin">★ {pinnedCount}/3</span> · {/if}{taskDone}/{taskCount} · {taskPct}%</span>
          {:else if showReminders}
            <button class="card-back-btn" onclick={toggleReminders} aria-label="Volver a tareas">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
            </button>
          {:else}
            <button class="card-back-btn" onclick={toggleTaskTrash} aria-label="Volver">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
            </button>
          {/if}
        </div>
      </div>
      {#if showTaskTrash}
        <div class="task-list">
          {#if loadingTrash}
            <div class="task-empty">Cargando...</div>
          {:else if trashTasks.length === 0}
            <div class="task-empty">La papelera está vacía</div>
          {:else}
            {#each sortedTrash as task (task.id)}
              <div class="task-item" class:done={task.done}>
                <div class="task-content">
                  <span class="task-text">{task.text}</span>
                  {#if task.kind === 'reminder'}
                    <span class="task-assigned-by">Recordatorio</span>
                  {/if}
                  {#if task.assigned_by}
                    <span class="task-assigned-by">{task.assigned_by}</span>
                  {/if}
                  {#if task.images?.length}
                    <div class="task-thumbs">
                      {#each task.images as img}
                        <button class="task-thumb" onclick={() => openImagePreview(task.id, img.id, img.url)} aria-label="Ver imagen">
                          <img src={img.url ?? api.getTaskImageViewUrl(task.id, img.id)} alt="" loading="lazy" />
                        </button>
                      {/each}
                    </div>
                  {/if}
                </div>
                <button class="task-restore-btn" onclick={() => restoreTaskFromTrash(task.id)} aria-label="Restaurar tarea">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 102.13-9.36L1 10"/></svg>
                </button>
              </div>
            {/each}
          {/if}
        </div>
      {:else if showReminders}
        <div class="task-list">
          {#if loadingReminders}
            <div class="task-empty">Cargando...</div>
          {:else if remindersError && reminders.length === 0}
            <div class="task-empty">No se pudieron cargar los recordatorios <button type="button" class="task-retry-btn" onclick={() => loadReminders()}>Reintentar</button></div>
          {:else if reminders.length === 0}
            <div class="task-empty">Sin recordatorios</div>
          {:else}
            {#each reminderZone as reminder (reminder.id)}
              <div class="task-item">
                <div class="task-content">
                  <span
                    class="task-text"
                    role="button"
                    tabindex="0"
                    title="Abrir recordatorio"
                    onclick={() => openTaskModal(reminder)}
                    onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTaskModal(reminder); } }}
                  >{reminder.text}</span>
                  {#if reminder.assigned_by}
                    <span class="task-assigned-by">{reminder.assigned_by}</span>
                  {/if}
                  {#if reminder.created_at}
                    <span class="task-assigned-by">{shortTime(reminder.created_at)}</span>
                  {/if}
                  {#if reminder.images?.length}
                    <div class="task-thumbs">
                      {#each reminder.images as img}
                        <button class="task-thumb" onclick={() => openImagePreview(reminder.id, img.id, img.url)} aria-label="Ver imagen">
                          <img src={img.url ?? api.getTaskImageViewUrl(reminder.id, img.id)} alt="" loading="lazy" draggable="false" />
                        </button>
                      {/each}
                    </div>
                  {/if}
                </div>
                <button class="task-edit-btn" onclick={() => openTaskModal(reminder)} aria-label="Editar recordatorio" title="Editar recordatorio">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </button>
                <button class="task-remove" onclick={() => openTaskModal(reminder, true)} aria-label="Eliminar recordatorio">✕</button>
              </div>
            {/each}
          {/if}
        </div>
      {:else}
        {#snippet taskInner(task: Task)}
          {@const hasReplies = (task.reply_count ?? 0) > 0 || (taskReplies.get(task.id)?.length ?? 0) > 0}
          {@const rc = hasReplies ? (task.reply_count ?? taskReplies.get(task.id)?.length ?? 0) : 0}
          <div class="task-item" class:done={task.done} class:checking={checkingIds.has(task.id)} class:pinned={(task as any).pinned}>
            <button class="task-check" onclick={() => toggleTask(task.id)} aria-label="Marcar tarea" disabled={checkingIds.has(task.id)}>
              {#if task.done}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="#22c55e" stroke="none"><circle cx="12" cy="12" r="10"/><polyline points="8 12 11 15 16 9" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
              {:else}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ccc" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>
              {/if}
            </button>
            <button class="task-pin-btn" class:pinned={(task as any).pinned} class:pinning={pinningTaskId === task.id} onclick={() => togglePin(task.id)} aria-pressed={(task as any).pinned} aria-label={(task as any).pinned ? 'Desfijar tarea' : 'Fijar tarea'} title={(task as any).pinned ? 'Desfijar ★' : pinnedCount >= 3 ? 'Máximo 3 fijadas' : 'Fijar como importante ★'} disabled={pinningTaskId === task.id}>
              {#if pinningTaskId === task.id}
                <span class="task-upload-spinner"></span>
              {:else if (task as any).pinned}
                <svg width="12" height="12" viewBox="0 0 24 24" fill="#f59e0b" stroke="#f59e0b" stroke-width="1.5" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              {:else}
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              {/if}
            </button>
            <div class="task-content">
              <span
                class="task-text"
                role="button"
                tabindex="0"
                title="Abrir tarea"
                onclick={() => openTaskModal(task)}
                onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTaskModal(task); } }}
              ><span class="strike-base">{task.text}</span><span class="strike-top" aria-hidden="true">{task.text}</span></span>
              {#if task.assigned_by}
                <span class="task-assigned-by">{task.assigned_by}</span>
              {/if}
              {#if task.images?.length}
                <div class="task-thumbs">
                  {#each task.images as img}
                    <button class="task-thumb" onclick={() => openImagePreview(task.id, img.id, img.url)} aria-label="Ver imagen">
                      <img src={img.url ?? api.getTaskImageViewUrl(task.id, img.id)} alt="" loading="lazy" draggable="false" />
                      <span class="thumb-remove" onclick={(e) => { e.stopPropagation(); removeTaskImage(task.id, img.id); }} role="button" aria-label="Eliminar imagen">✕</span>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
            <button class="task-reply-btn" class:has-replies={hasReplies} onclick={() => toggleReplyThread(task.id)} aria-expanded={replyOpen.has(task.id)} aria-label="Responder" title={hasReplies ? `${rc} respuestas — click para ver` : 'Responder'}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>
              {#if hasReplies}
                <span class="reply-count">{rc > 99 ? "99+" : rc}</span>
              {/if}
            </button>
            <button class="task-image-add" onclick={() => triggerImageUpload(task.id)} aria-label="Agregar imagen">
              {#if uploadingTaskId === task.id}
                <span class="task-upload-spinner"></span>
              {:else}
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
              {/if}
            </button>
            <button class="task-edit-btn" onclick={() => openTaskModal(task)} aria-label="Editar tarea" title="Editar tarea">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="task-remove" onclick={() => openTaskModal(task, true)} aria-label="Eliminar tarea">✕</button>
            <span
              class="task-drag-handle"
              title="Arrastrar para mover"
              aria-label="Arrastrar para reordenar"
              role="button"
              tabindex="0"
            >⠿</span>
          </div>
          {#if replyOpen.has(task.id)}
            <div class="task-thread">
              {#if loadingReplies.has(task.id)}
                <div class="thread-loading">Cargando respuestas...</div>
              {:else}
                {#each taskReplies.get(task.id) ?? [] as reply (reply.id)}
                  <div class="thread-reply" class:done={reply.done} class:checking={checkingReplyKeys.has(`${task.id}:${reply.id}`)}>
                    <button class="thread-check" onclick={() => toggleReplyDone(task.id, reply.id)} aria-label="Marcar respuesta" disabled={checkingReplyKeys.has(`${task.id}:${reply.id}`)}>
                      {#if reply.done}
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="#6366f1" stroke="none"><circle cx="12" cy="12" r="10"/><polyline points="8 12 11 15 16 9" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                      {:else}
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#bbb" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>
                      {/if}
                    </button>
                    <div class="thread-body">
                      <span
                        class="thread-text"
                        role="button"
                        tabindex="0"
                        title="Abrir respuesta"
                        onclick={() => openReplyModal(task.id, reply)}
                        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openReplyModal(task.id, reply); } }}
                      ><span class="strike-base">{reply.text}</span><span class="strike-top" aria-hidden="true">{reply.text}</span></span>
                      <span class="thread-meta">{reply.assigned_by ?? ''}{reply.assigned_by ? ' · ' : ''}{reply.created_at ? shortTime(reply.created_at) : ''}</span>
                      {#if reply.images?.length}
                        <div class="task-thumbs">
                          {#each reply.images as img}
                            <button class="task-thumb" onclick={() => openReplyImage(task.id, reply.id, img.id, img.url)} aria-label="Ver imagen">
                              <img src={img.url ?? api.getTaskReplyImageViewUrl(task.id, reply.id, img.id)} alt="" loading="lazy" draggable="false" />
                              <span class="thumb-remove" onclick={(e)=>{e.stopPropagation(); removeReplyImage(task.id, reply.id, img.id);}} role="button" aria-label="Eliminar imagen">✕</span>
                            </button>
                          {/each}
                        </div>
                      {/if}
                    </div>
                    <button class="thread-img-add" onclick={() => triggerReplyImageUpload(task.id, reply.id)} aria-label="Agregar imagen a respuesta">
                      {#if uploadingReplyKey === `${task.id}:${reply.id}`}
                        <span class="task-upload-spinner"></span>
                      {:else}
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12v3a2 2 0 01-2 2H5a2 2 0 01-2-2v-3"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                      {/if}
                    </button>
                    <button class="thread-edit" onclick={() => openReplyModal(task.id, reply)} aria-label="Editar respuesta" title="Editar respuesta">
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button class="thread-del" onclick={() => openReplyModal(task.id, reply, true)} aria-label="Eliminar respuesta">✕</button>
                  </div>
                {/each}
                {#if (taskReplies.get(task.id)?.length ?? 0) === 0}
                  <div class="thread-empty">Sin respuestas</div>
                {/if}
              {/if}
              <div
                class="thread-composer"
                role="group"
                aria-label="Escribir comentario"
                class:drag-over={replyDragOverTaskId === task.id}
                ondragover={(e) => handleReplyDragOver(task.id, e)}
                ondragleave={() => { if (replyDragOverTaskId === task.id) replyDragOverTaskId = null; }}
                ondrop={(e) => handleReplyDrop(task.id, e)}
              >
                {#if (replyPendingImages[task.id]?.length ?? 0) > 0}
                  <div class="reply-pending-strip">
                    {#each replyPendingImages[task.id] as img (img.id)}
                      <div class="reply-pending-item">
                        <img src={img.url} alt="" />
                        <button class="reply-pending-remove" onclick={() => removeReplyPending(task.id, img.id)} aria-label="Quitar imagen">✕</button>
                      </div>
                    {/each}
                  </div>
                {/if}
                <div class="thread-input-row">
                  <button class="thread-attach" onclick={() => triggerReplyComposerUpload(task.id)} aria-label="Adjuntar imagen" title="Adjuntar imagen (o pegá / arrastrá una)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/></svg>
                  </button>
                  <input class="thread-input" type="text" placeholder="Responder… (o pegá / arrastrá una imagen)" bind:value={replyDraft[task.id]} onkeydown={(e)=> { if(e.key==='Enter') sendReply(task.id); }} onpaste={(e) => handleReplyPaste(task.id, e)} />
                  <button class="thread-send" onclick={() => sendReply(task.id)} aria-label="Enviar respuesta">Enviar</button>
                </div>
              </div>
            </div>
          {/if}
        {/snippet}
        <div class="task-list">
          <div class="task-zone" bind:this={pinnedZoneEl}>
            {#each pinnedZone as task (task.id)}
              <div
                class="task-card-wrap"
                class:done={task.done}
                class:checking={checkingIds.has(task.id)}
                class:just-checked={justCheckedIds.has(task.id)}
                class:pinned={(task as any).pinned}
                data-id={task.id}
                role="listitem"
                tabindex="0"
                aria-label="Tarea, Alt más flechas para reordenar"
                onkeydown={(e) => onTaskCardKey(e, task.id)}
              >
                {@render taskInner(task)}
              </div>
            {/each}
          </div>
          <div class="task-zone" bind:this={pendingZoneEl}>
            {#each pendingZone as task (task.id)}
              <div
                class="task-card-wrap"
                class:done={task.done}
                class:checking={checkingIds.has(task.id)}
                class:just-checked={justCheckedIds.has(task.id)}
                class:pinned={(task as any).pinned}
                data-id={task.id}
                role="listitem"
                tabindex="0"
                aria-label="Tarea, Alt más flechas para reordenar"
                onkeydown={(e) => onTaskCardKey(e, task.id)}
              >
                {@render taskInner(task)}
              </div>
            {/each}
          </div>
          <div class="task-zone" bind:this={doneZoneEl}>
            {#each doneZone as task (task.id)}
              <div
                class="task-card-wrap"
                class:done={task.done}
                class:checking={checkingIds.has(task.id)}
                class:just-checked={justCheckedIds.has(task.id)}
                class:pinned={(task as any).pinned}
                data-id={task.id}
                role="listitem"
                tabindex="0"
                aria-label="Tarea, Alt más flechas para reordenar"
                onkeydown={(e) => onTaskCardKey(e, task.id)}
              >
                {@render taskInner(task)}
              </div>
            {/each}
          </div>
          {#if tasksError}
            <div class="task-empty">No se pudieron cargar las tareas <button type="button" class="task-retry-btn" onclick={() => loadTasks()}>Reintentar</button></div>
          {:else if tasks.length === 0 && !loadingTasks}
            <div class="task-empty">Sin tareas pendientes</div>
          {/if}
        </div>
    {/if}
    {#if pastedImageUrl}
      <div class="pasted-preview">
        <img src={pastedImageUrl} alt="Imagen pegada" />
        <button class="pasted-remove" onclick={() => { pastedImage = null; if (pastedImageUrl) { URL.revokeObjectURL(pastedImageUrl); pastedImageUrl = null; } }} aria-label="Quitar imagen">✕</button>
      </div>
    {/if}
    <div class="task-input-row">
      <input class="task-input" type="text" placeholder={showReminders ? 'Nuevo recordatorio...' : 'Nueva tarea...'} bind:value={newTaskText}
        onkeydown={(e) => { if (e.key === 'Enter') addTask(); }} onpaste={handleTaskPaste} />
        <button class="task-add-btn" onclick={addTask} aria-label="Agregar tarea">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>
    </div>

    <input type="file" accept="image/png,image/jpeg,image/webp" bind:this={imageFileInput}
      onchange={handleFileSelected} class="task-file-input" />
    <input type="file" accept="image/png,image/jpeg,image/webp" bind:this={replyImageFileInput}
      onchange={handleReplyFileSelected} class="task-file-input" />
    <input type="file" accept="image/png,image/jpeg,image/webp" multiple bind:this={replyComposerFileInput}
      onchange={handleReplyComposerFile} class="task-file-input" />

    {#if selectedImageUrl}
      <div class="image-preview-overlay" onclick={closeImagePreview} role="dialog" aria-label="Vista previa de imagen">
        <img src={selectedImageUrl} class="image-preview-full" alt="" />
        <button class="image-preview-close" onclick={closeImagePreview} aria-label="Cerrar">✕</button>
      </div>
    {/if}

    <!-- ENTREGAS PENDIENTES -->
    <div class="card card-entregas">
      <div class="card-header entregas-header" onclick={() => showKanbanViajes = true}>
        <div class="card-title-row">
          <svg class="card-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 002 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
          <span class="card-title">ENTREGAS PENDIENTES</span>
        </div>
        <div class="card-header-actions">
          {#if clusterMin > 0 && planGrupos.some((g: any) => g.clienteIds.length < clusterMin)}
            <span class="entregas-warn" title="Ajustá el máximo/mínimo en el mapa">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                <line x1="12" y1="9" x2="12" y2="13"/>
                <line x1="12" y1="17" x2="12.01" y2="17"/>
              </svg>
            </span>
          {/if}
          <span class="card-badge badge-white">{entregasActivasCount} entregas</span>
        </div>
      </div>
      <div class="entregas-stats">
        <div class="entregas-stat">
          <span class="stat-big">{entregasActivasCount}</span>
          <span class="stat-label">entregas</span>
        </div>
        <div class="entregas-stat">
          <span class="stat-big">{planGrupos.reduce((s: number, g: any) => s + g.clienteIds.length, 0)}</span>
          <span class="stat-label">en viajes</span>
        </div>
        <div class="entregas-stat">
          <span class="stat-big">{planGrupos.length}</span>
          <span class="stat-label">viajes</span>
        </div>
      </div>
      <div class="entregas-list">
        {#if loadingData}
          <div class="entregas-empty">Cargando...</div>
        {:else if planGrupos.length > 0 || clientesSinGrupo().length > 0}
          {#if planGrupos.length > 0}
            {#each planGrupos as grupo}
              <div
                class="grupo-section"
                class:drag-over={dragOverGrupo === grupo.id}
                ondragover={(e) => { e.preventDefault(); dragOverGrupoFn(grupo.id); }}
                ondragleave={dragLeaveGrupo}
                ondrop={(e) => { e.preventDefault(); dropEnGrupo(grupo.id); }}
              >
                <div class="grupo-header">
                  <span class="grupo-color" style="background:{grupo.color}"></span>
                  {#if editandoNombreGrupo === grupo.id}
                    <input
                      class="grupo-nombre-input"
                      bind:value={editandoNombreValue}
                      onkeydown={(e) => { if (e.key === 'Enter') confirmarRenombrarGrupo(); if (e.key === 'Escape') cancelarRenombrarGrupo(); }}
                      onblur={confirmarRenombrarGrupo}
                      autofocus
                      onclick={(e) => e.stopPropagation()}
                    />
                  {:else}
                    <span class="grupo-nombre" ondblclick={() => iniciarRenombrarGrupo(grupo.id, grupo.nombre)}>{grupo.nombre}</span>
                  {/if}
                  <span class="grupo-count">{grupo.clienteIds.length} cliente{grupo.clienteIds.length !== 1 ? 's' : ''}</span>
                  <button class="grupo-rename-btn" onclick={(e) => { e.stopPropagation(); iniciarRenombrarGrupo(grupo.id, grupo.nombre); }} title="Renombrar">✏️</button>
                </div>
                <div class="grupo-clientes">
                  {#each idsOrdenadosGrupo(grupo) as clienteId, i}
                    {@const disp = displayCliente(clienteId)}
                    {@const ec = disp.ec}
                    {@const facts = disp.factsOrdenadas}
                    {#if ec}
                      <div
                        class="cliente-card"
                        draggable="true"
                        ondblclick={(e) => { e.stopPropagation(); abrirPrimeraFactura(ec.id); }}
                        ondragstart={(e) => dragStartCliente(ec.id, grupo.id, e.currentTarget)}
                      >
                        <span class="cliente-drag">⠿</span>
                        <span class="cliente-order">{i + 1}</span>
                        <div class="cliente-body">
                          <span class="cliente-nombre">{disp.nombre}</span>
                          <span class="cliente-dir">{disp.domicilio}{disp.piso ? ' - ' + disp.piso : ''}</span>
                          {#if disp.multiDir > 0}
                            <span class="cliente-multi-dir" title={disp.todasDirs.join(' | ')}>+{disp.multiDir} dirección{disp.multiDir !== 1 ? 'es' : ''}</span>
                          {/if}
                          {#if facts.length > 0}
                            <div class="cliente-facturas">
                              {#each facts as f}
                                <div class="factura-row">
                                  <span
                                    class="factura-chip"
                                    onmousedown={(e) => e.preventDefault()}
                                    title="Doble clic para abrir en Facturación"
                                    ondblclick={(e) => { e.stopPropagation(); irAFacturacion(f.id); }}
                                  >
                                    <span class="factura-num">{f.numero_factura}</span>
                                    <span class="factura-total">${(f.total || 0).toLocaleString('es-AR')}</span>
                                    <span class="factura-date">{f.fecha || ''}</span>
                                  </span>
                                  <button class="factura-expand-btn" onclick={(e) => { e.stopPropagation(); toggleFactura(f); }} aria-expanded={isExpanded(f.id)} aria-label={isExpanded(f.id) ? 'Ocultar productos' : 'Ver productos'} title={isExpanded(f.id) ? 'Ocultar productos' : 'Ver productos'}>
                                    {#if loadingFacturas.has(f.id)}
                                      <span class="factura-expand-spinner"></span>
                                    {:else}
                                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points={isExpanded(f.id) ? "18 15 12 9 6 15" : "6 9 12 15 18 9"}></polyline></svg>
                                    {/if}
                                  </button>
                                </div>
                                {#if isExpanded(f.id)}
                                  <div class="factura-detalle">
                                    {#if loadingFacturas.has(f.id)}
                                      <span class="factura-detalle-loading">Cargando productos…</span>
                                    {:else if (facturaItemsCache.get(f.id)?.length ?? 0) === 0}
                                      <span class="factura-detalle-empty">Sin productos</span>
                                    {:else}
                                      {#each facturaItemsCache.get(f.id) ?? [] as it}
                                        <div class="detalle-linea">
                                          <span class="detalle-cant">{it.cantidad}×</span>
                                          <span class="detalle-desc">{it.descripcion}</span>
                                          <span class="detalle-total">${(it.total ?? (it.cantidad * (it.precio_unitario ?? 0))).toLocaleString('es-AR')}</span>
                                        </div>
                                      {/each}
                                    {/if}
                                  </div>
                                {/if}
                              {/each}
                            </div>
                          {/if}
                        </div>
                        <button class="cliente-remove" onclick={() => quitarDeGrupoPanel(ec.id, grupo.id)} title="Quitar del grupo">✕</button>
                      </div>
                    {/if}
                  {/each}
                </div>
              </div>
            {/each}
          {/if}

          {#each [clientesSinGrupo()] as sinGrupo}
            {#if sinGrupo.length > 0}
            <div
              class="grupo-section grupo-sin-asignar"
              class:drag-over={dragOverGrupo === '__sin_asignar__'}
              ondragover={(e) => { e.preventDefault(); dragOverGrupoFn('__sin_asignar__'); }}
              ondragleave={dragLeaveGrupo}
              ondrop={(e) => { e.preventDefault(); dropEnGrupo(null); }}
            >
              <div class="grupo-header">
                <span class="grupo-color" style="background:#9ca3af"></span>
                <span class="grupo-nombre">Sin asignar</span>
                <span class="grupo-count">{sinGrupo.length} cliente{sinGrupo.length !== 1 ? 's' : ''}</span>
              </div>
              <div class="grupo-clientes">
                {#each sinGrupo as ec}
                  {@const dispSin = displayCliente(ec.id)}
                  {@const facts = dispSin.factsOrdenadas}
                  <div
                    class="cliente-card"
                    draggable="true"
                    ondblclick={(e) => { e.stopPropagation(); abrirPrimeraFactura(ec.id); }}
                    ondragstart={(e) => dragStartCliente(ec.id, null, e.currentTarget)}
                  >
                    <span class="cliente-drag">⠿</span>
                    <span class="cliente-order" style="background:#9ca3af">{entregas.findIndex((e: any) => e.cliente_id === ec.id) + 1 || ''}</span>
                    <div class="cliente-body">
                      <span class="cliente-nombre">{dispSin.nombre}</span>
                      <span class="cliente-dir">{dispSin.domicilio}{dispSin.piso ? ' - ' + dispSin.piso : ''}</span>
                      {#if dispSin.multiDir > 0}
                        <span class="cliente-multi-dir" title={dispSin.todasDirs.join(' | ')}>+{dispSin.multiDir} dirección{dispSin.multiDir !== 1 ? 'es' : ''}</span>
                      {/if}
                      {#if facts.length > 0}
                        <div class="cliente-facturas">
                          {#each facts as f}
                            <div class="factura-row">
                              <span
                                class="factura-chip"
                                onmousedown={(e) => e.preventDefault()}
                                title="Doble clic para abrir en Facturación"
                                ondblclick={(e) => { e.stopPropagation(); irAFacturacion(f.id); }}
                              >
                                <span class="factura-num">{f.numero_factura}</span>
                                <span class="factura-total">${(f.total || 0).toLocaleString('es-AR')}</span>
                                <span class="factura-date">{f.fecha || ''}</span>
                              </span>
                              <button class="factura-expand-btn" onclick={(e) => { e.stopPropagation(); toggleFactura(f); }} aria-expanded={isExpanded(f.id)} aria-label={isExpanded(f.id) ? 'Ocultar productos' : 'Ver productos'} title={isExpanded(f.id) ? 'Ocultar productos' : 'Ver productos'}>
                                {#if loadingFacturas.has(f.id)}
                                  <span class="factura-expand-spinner"></span>
                                {:else}
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points={isExpanded(f.id) ? "18 15 12 9 6 15" : "6 9 12 15 18 9"}></polyline></svg>
                                {/if}
                              </button>
                            </div>
                            {#if isExpanded(f.id)}
                              <div class="factura-detalle">
                                {#if loadingFacturas.has(f.id)}
                                  <span class="factura-detalle-loading">Cargando productos…</span>
                                {:else if (facturaItemsCache.get(f.id)?.length ?? 0) === 0}
                                  <span class="factura-detalle-empty">Sin productos</span>
                                {:else}
                                  {#each facturaItemsCache.get(f.id) ?? [] as it}
                                    <div class="detalle-linea">
                                      <span class="detalle-cant">{it.cantidad}×</span>
                                      <span class="detalle-desc">{it.descripcion}</span>
                                      <span class="detalle-total">${(it.total ?? (it.cantidad * (it.precio_unitario ?? 0))).toLocaleString('es-AR')}</span>
                                    </div>
                                  {/each}
                                {/if}
                              </div>
                            {/if}
                          {/each}
                        </div>
                      {/if}
                    </div>
                  </div>
                {/each}
              </div>
            </div>
          {/if}
        {/each}
      {:else}
        <div class="entregas-empty">Sin entregas pendientes</div>
      {/if}
      </div>
      <button class="entregas-link" onclick={() => appStore.currentTab = 'mapa'}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/></svg>
        Ver mapa de entregas
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
    </div>

    <!-- ACTIVIDAD / REVISIÓN DE SALDOS -->
    <div class="card card-activity">
      <div class="card-header">
        <div class="card-title-row">
          {#if showRevision}
            <svg class="card-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#d68910" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            <span class="card-title">REVISIÓN</span>
          {:else}
            <svg class="card-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6366f1" stroke-width="2" stroke-linecap="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
            <span class="card-title">ACTIVIDAD</span>
          {/if}
        </div>
        <div class="card-header-actions">
          {#if showRevision}
            <span class="card-badge">{revisionRows.length}</span>
            <button class="card-back-btn" onclick={() => showRevision = false} aria-label="Volver a actividad">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
            </button>
          {:else}
            <span class="card-badge">HOY</span>
            <button class="refresh-btn" onclick={refreshActivity} title="Recargar actividad" style="background:none;border:none;color:#9ca3af;cursor:pointer;padding:2px 6px;border-radius:4px;">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 11-2.12-9.36L23 10"/></svg>
            </button>
            <button class="revision-btn" onclick={() => { showRevision = true; loadRevision(); }} title="Revisión de saldos" aria-label="Revisión de saldos">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
              {#if revisionRows.length > 0}<span class="revision-btn-badge">{revisionRows.length}</span>{/if}
            </button>
          {/if}
        </div>
      </div>
      {#if showRevision}
        <div class="revision-list">
          {#if loadingRevision}
            <div class="revision-empty">Cargando...</div>
          {:else if revisionRows.length === 0}
            <div class="revision-empty">Sin saldos en revisión</div>
          {:else}
            {#each revisionRows as row (row.id)}
              <div class="revision-item">
                <div class="revision-top">
                  <span class="revision-cliente">{row.cliente}</span>
                  <span class="revision-saldo">{formatCurrency(row.saldo)}</span>
                </div>
                <span class="revision-meta">{row.numero}{row.entregado_at ? ` · ${formatEntregadoAt(row.entregado_at)}` : ''}</span>
                <div class="revision-actions">
                  <button class="rev-btn rev-efectivo" onclick={() => revisionEfectivo(row)}>Efectivo</button>
                  <button class="rev-btn rev-otro" onclick={() => revisionOtroMedio(row)}>Otro</button>
                  <button class="rev-btn rev-no" onclick={() => revisionNoPagado(row)}>No pagado</button>
                </div>
              </div>
            {/each}
          {/if}
        </div>
      {:else}
        <div class="activity-list">
          {#each activity.filter(a => !dismissed.has(`${a.type}-${a.id}`)) as item, i (i)}
            <div class="activity-item">
              <span class="activity-dot" style="background:{item.color}"></span>
              <div class="activity-body">
                <span class="activity-msg">{item.message}</span>
                {#if item.type === 'entrega'}
                  <span class="activity-meta">{item.section}</span>
                {:else}
                  <span class="activity-meta">{item.section} · {shortTime(item.time)}</span>
                {/if}
              </div>
              <button class="activity-dismiss" onclick={() => dismissActivity(`${item.type}-${item.id}`)} aria-label="Descartar">✕</button>
            </div>
          {/each}
          {#if activity.length === 0}
            <div class="activity-empty">Sin actividad hoy</div>
          {/if}
        </div>
      {/if}
    </div>
  </div>

  {#if showRevPagoDialog && revPagoRow}
    <PagoDialog
      bind:show={showRevPagoDialog}
      invoiceId={revPagoRow.id}
      invoiceNumero={revPagoRow.numero}
      invoiceCliente={revPagoRow.cliente}
      invoiceTotal={revPagoRow.total}
      initialAmount={revPagoRow.saldo}
      initialDate={entregadoAtInputDate(revPagoRow.entregado_at)}
      initialMethod="Transferencia"
      initialEntityType="PROVIDER"
      initialEntityId={0}
      onclose={() => { showRevPagoDialog = false; revPagoRow = null; }}
      onsaved={handleRevPagoSaved}
    />
  {/if}

  <!-- NOTAS -->
  <div class="card card-notes" onclick={openNotes} role="button" tabindex="0" onkeydown={(e) => e.key === 'Enter' && openNotes()}>
    <div class="card-header notes-header">
      <div class="card-title-row">
        <svg class="card-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
        <span class="card-title">NOTAS</span>
      </div>
      <span class="card-badge">{notes ? notes.split('\n')[0] || 'Ver nota' : 'Escribir'}</span>
    </div>
    <div class="notes-preview">{notes ? notes.slice(0, 80).replace(/\n/g, ' · ') : 'Sin notas. Click para escribir...'}</div>
  </div>
</div>

<!-- Notes Modal -->
{#if showNotesModal}
  <div class="modal-overlay" role="presentation">
    <div class="modal modal-notes" onclick={(e) => e.stopPropagation()} role="dialog" tabindex="-1" onkeydown={(e) => e.key === 'Escape' && closeNotes()}>
      <div class="notes-modal-header">
        <div class="notes-tabs" role="tablist">
          <button class="notes-tab" class:active={notesTab === 'notas'} onclick={() => notesTab = 'notas'} role="tab">Notas</button>
          <button class="notes-tab" class:active={notesTab === 'archivos'} onclick={() => { notesTab = 'archivos'; loadPFiles(); }} role="tab">Archivos</button>
        </div>
        <button class="notes-modal-close" onclick={closeNotes} aria-label="Cerrar">✕</button>
      </div>

      {#if notesTab === 'notas'}
      <div class="book-container">
        <div class="book-nav">
          <button class="book-nav-btn" onclick={prevSec} disabled={isFirstPage} aria-label="Sección anterior">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <span class="book-nav-label">Sección {currentPage + 1}</span>
          <span class="book-nav-count">{currentPage + 1} / {totalPages}</span>
          <button class="book-nav-btn" onclick={nextSec} disabled={isLastPage} aria-label="Sección siguiente">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
          <div class="book-nav-sep"></div>
          {#if pages.length > 1}
            <button class="book-nav-btn book-nav-del" onclick={deleteCurrentPage} disabled={pages.length <= 1} aria-label="Eliminar sección" title="Eliminar sección">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
            </button>
          {/if}
          <button class="book-nav-btn book-nav-add" onclick={addPage} aria-label="Nueva sección" title="Nueva sección">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          </button>
        </div>

        <div class="book-page">
          <textarea class="book-textarea" placeholder="Escribí una nota..." bind:value={notesTemp}></textarea>
        </div>
      </div>

      {#if noteHistory.length > 0 && notesTab === 'notas'}
        <div class="history-section">
          <button class="history-toggle" onclick={() => historyExpanded = !historyExpanded}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" class:rotated={historyExpanded}>
              <polyline points="9 18 15 12 9 6"/>
            </svg>
            Historial ({noteHistory.length} cambio{noteHistory.length !== 1 ? 's' : ''})
          </button>
          {#if historyExpanded}
            <div class="history-list">
              {#each diffs as diff}
                <div class="diff-entry">
                  <div class="diff-header">
                    <span class="diff-date">{formatShortDate(diff.date)}</span>
                    <button class="diff-del" onclick={() => deleteNoteEntry(diff.id)} aria-label="Borrar entrada">✕</button>
                  </div>
                  <div class="diff-body">
                    {#each diff.lines as line}
                      <div class="diff-line diff-{line.type}">
                        <span class="diff-prefix">{line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' '}</span>
                        <span class="diff-text">{line.text}</span>
                      </div>
                    {/each}
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
      {/if}

      {#if notesTab === 'archivos'}
      <div class="drive-container">
        <input type="file" accept=".xlsx,.xls" multiple bind:this={pFileInput} onchange={handlePUpload} class="task-file-input" />
        {#if !pViewing}
          <div class="drive-toolbar">
            <span class="drive-hint">Excels de prospectos · se guardan en el servidor</span>
            <button class="btn btn-primary btn-sm" onclick={triggerPUpload} disabled={uploadingPFile}>{uploadingPFile ? 'Subiendo...' : '+ Subir Excel'}</button>
          </div>
          {#if loadingPFiles}
            <div class="drive-empty">Cargando archivos...</div>
          {:else if pFiles.length === 0}
            <div class="drive-empty">Sin archivos. Subí tu primer Excel con + Subir Excel.</div>
          {:else}
            <div class="drive-list">
              {#each pFiles as f}
                <div class="drive-item">
                  <div class="drive-file-icon" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
                  </div>
                  <div class="drive-meta">
                    <span class="drive-name" title={f.original_filename}>{f.name}</span>
                    <span class="drive-sub">{pSheetsSummary(f)} · {formatBytes(f.size_bytes)} · {formatShortDate(f.created_at)}</span>
                  </div>
                  <div class="drive-actions">
                    <button class="drive-btn" onclick={() => openPViewer(f)} title="Ver">Ver</button>
                    <button class="drive-btn" onclick={() => downloadPFile(f)} title="Descargar">Descargar</button>
                    <button class="drive-btn drive-btn-del" onclick={() => deletePFile(f.id)} title="Eliminar">✕</button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        {:else}
          <div class="drive-viewer">
            <div class="drive-toolbar">
              <button class="drive-btn" onclick={closePViewer} aria-label="Volver">← Archivos</button>
              <span class="drive-name" title={pViewing.original_filename}>{pViewing.name}</span>
              <button class="drive-btn" onclick={() => downloadPFile(pViewing!)} title="Descargar">Descargar</button>
            </div>
            {#if pLoadingSheet}
              <div class="drive-empty">Abriendo Excel...</div>
            {:else if pSheets.length === 0}
              <div class="drive-empty">El archivo no tiene hojas con datos.</div>
            {:else}
              {#if pSheets.length > 1}
                <div class="drive-sheets" role="tablist">
                  {#each pSheets as sh, i}
                    <button class="drive-sheet" class:active={i === pSheetIdx} onclick={() => { pSheetIdx = i; pSearch = ''; }} role="tab">{sh.name}</button>
                  {/each}
                </div>
              {/if}
              {#if pCurrentSheet}
                <input class="drive-search" type="text" bind:value={pSearch} placeholder="Buscar en la hoja..." />
                <div class="drive-count">{pFilteredRows.length} filas × {pCurrentSheet.header.length} columnas</div>
                <div class="drive-table-wrap">
                  <table class="drive-table">
                    <thead>
                      <tr>
                        {#each pCurrentSheet.header as h}
                          <th>{h || '—'}</th>
                        {/each}
                      </tr>
                    </thead>
                    <tbody>
                      {#each pFilteredRows.slice(0, 500) as item}
                        <tr>
                          {#each pCurrentSheet.header as _, c}
                            {@const text = item.row[c] ?? ''}
                            {@const url = cellLinkUrl(pCurrentSheet, item.abs, c, text)}
                            <td>
                              {#if url}
                                <button class="drive-link" onclick={() => openCellLink(url)} title={url}>🔗 {text || url}</button>
                              {:else}
                                {text}
                              {/if}
                            </td>
                          {/each}
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
                {#if pFilteredRows.length > 500}
                  <div class="drive-count">Mostrando las primeras 500 filas. Usá el buscador para filtrar.</div>
                {/if}
              {/if}
            {/if}
          </div>
        {/if}
      </div>
      {/if}

      <div class="modal-footer">
        {#if notesTab === 'notas'}
          <button class="btn btn-primary" onclick={saveNote} disabled={savingNote}>{savingNote ? 'Guardando...' : 'Guardar'}</button>
        {/if}
        <button class="btn btn-secondary" onclick={closeNotes}>Cerrar</button>
      </div>
    </div>
  </div>
{/if}

<!-- Kanban Viajes -->
{#if showKanbanViajes}
  <div class="kanban-overlay" role="presentation">
    <div class="kanban-modal" onclick={(e) => e.stopPropagation()} role="dialog" tabindex="-1" onkeydown={(e) => e.key === 'Escape' && (showKanbanViajes = false)}>
      <div class="kanban-modal-header">
        <div class="kanban-modal-title">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 002 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
          <h2>Viajes programados</h2>
        </div>
        <div class="kanban-modal-actions">
          {#if planDirty}
            <button class="kanban-btn-save" onclick={guardarPlanPanel}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
              Guardar
            </button>
          {/if}
          <button class="kanban-btn-close" onclick={() => showKanbanViajes = false}>✕</button>
        </div>
      </div>

      <div class="kanban-board">
        {#each planGrupos as grupo, idx}
          <div
            class="kanban-column"
            class:drag-over={dragCliente ? dragOverGrupo === grupo.id : dragOverColIdx === idx}
            ondragover={(e) => { e.preventDefault(); dragCliente ? dragOverGrupoFn(grupo.id) : handleColDragOver(idx); }}
            ondragleave={() => { dragCliente ? dragLeaveGrupo() : handleColDragLeave(); }}
            ondrop={(e) => { e.preventDefault(); dragCliente ? dropEnGrupo(grupo.id) : handleColDrop(idx); }}
          >
            <div class="kanban-column-header" draggable="true" ondragstart={(e) => handleColDragStart(idx, e)}>
              <span class="grupo-color" style="background:{grupo.color}"></span>
              {#if editandoNombreGrupo === grupo.id}
                <input
                  class="kanban-col-title-input"
                  bind:value={editandoNombreValue}
                  onkeydown={(e) => { if (e.key === 'Enter') confirmarRenombrarGrupo(); if (e.key === 'Escape') cancelarRenombrarGrupo(); }}
                  onblur={confirmarRenombrarGrupo}
                  autofocus
                  onclick={(e) => e.stopPropagation()}
                />
              {:else}
                <span class="kanban-col-title" ondblclick={() => iniciarRenombrarGrupo(grupo.id, grupo.nombre)}>{grupo.nombre}</span>
              {/if}
              <span class="kanban-col-count">{grupo.clienteIds.length}</span>
              <div class="kanban-col-actions">
                <button class="kanban-col-btn" onclick={() => moverGrupoIzquierda(idx)} disabled={idx === 0} title="Mover izquierda">◀</button>
                <button class="kanban-col-btn" onclick={() => moverGrupoDerecha(idx)} disabled={idx === planGrupos.length - 1} title="Mover derecha">▶</button>
                <button class="kanban-col-btn kanban-col-rename" onclick={(e) => { e.stopPropagation(); iniciarRenombrarGrupo(grupo.id, grupo.nombre); }} title="Renombrar">✏️</button>
              </div>
            </div>
            <div class="kanban-column-body">
              {#each grupo.ordenRuta.length > 0 ? grupo.ordenRuta : grupo.clienteIds as clienteId, i}
                {@const dispKanban = displayCliente(clienteId)}
                {@const ec = dispKanban.ec}
                {@const facts = dispKanban.factsOrdenadas}
                {#if ec}
                  <div
                    class="cliente-card"
                    draggable="true"
                    ondblclick={(e) => { e.stopPropagation(); abrirPrimeraFactura(ec.id); }}
                    ondragstart={(e) => dragStartCliente(ec.id, grupo.id, e.currentTarget)}
                  >
                    <span class="cliente-drag">⠿</span>
                    <span class="cliente-order">{i + 1}</span>
                    <div class="cliente-body">
                      <span class="cliente-nombre">{dispKanban.nombre}</span>
                      <span class="cliente-dir">{dispKanban.domicilio}{dispKanban.piso ? ' - ' + dispKanban.piso : ''}</span>
                      {#if dispKanban.multiDir > 0}
                        <span class="cliente-multi-dir" title={dispKanban.todasDirs.join(' | ')}>+{dispKanban.multiDir} dirección{dispKanban.multiDir !== 1 ? 'es' : ''}</span>
                      {/if}
                      {#if facts.length > 0}
                        <div class="cliente-facturas">
                          {#each facts as f}
                            <span
                              class="factura-chip"
                              onmousedown={(e) => e.preventDefault()}
                              title="Doble clic para abrir en Facturación"
                              ondblclick={(e) => { e.stopPropagation(); irAFacturacion(f.id); }}
                            >
                              <span class="factura-num">{f.numero_factura}</span>
                              <span class="factura-total">${(f.total || 0).toLocaleString('es-AR')}</span>
                              <span class="factura-date">{f.fecha || ''}</span>
                            </span>
                          {/each}
                        </div>
                      {/if}
                    </div>
                    <button class="cliente-remove" onclick={() => quitarDeGrupoPanel(ec.id, grupo.id)} title="Quitar del grupo">✕</button>
                  </div>
                {/if}
              {/each}
            </div>
          </div>
        {/each}

        {#each [clientesSinGrupo()] as sinGrupo}
          {#if sinGrupo.length > 0}
          <div
            class="kanban-column"
            class:drag-over={dragOverGrupo === '__sin_asignar__'}
            ondragover={(e) => { e.preventDefault(); dragOverGrupoFn('__sin_asignar__'); }}
            ondragleave={dragLeaveGrupo}
            ondrop={(e) => { e.preventDefault(); dropEnGrupo(null); }}
          >
            <div class="kanban-column-header kanban-col-sin">
              <span class="grupo-color" style="background:#9ca3af"></span>
              <span class="kanban-col-title">Sin asignar</span>
              <span class="kanban-col-count">{sinGrupo.length}</span>
            </div>
            <div class="kanban-column-body">
              {#each sinGrupo as ec}
                {@const dispKanbanSin = displayCliente(ec.id)}
                {@const facts = dispKanbanSin.factsOrdenadas}
                <div
                  class="cliente-card"
                  draggable="true"
                  ondblclick={(e) => { e.stopPropagation(); abrirPrimeraFactura(ec.id); }}
                  ondragstart={(e) => dragStartCliente(ec.id, null, e.currentTarget)}
                >
                  <span class="cliente-drag">⠿</span>
                  <span class="cliente-order" style="background:#9ca3af">{entregas.findIndex((e: any) => e.id === ec.id) + 1 || ''}</span>
                  <div class="cliente-body">
                    <span class="cliente-nombre">{dispKanbanSin.nombre}</span>
                    <span class="cliente-dir">{dispKanbanSin.domicilio}{dispKanbanSin.piso ? ' - ' + dispKanbanSin.piso : ''}</span>
                    {#if dispKanbanSin.multiDir > 0}
                      <span class="cliente-multi-dir" title={dispKanbanSin.todasDirs.join(' | ')}>+{dispKanbanSin.multiDir} dirección{dispKanbanSin.multiDir !== 1 ? 'es' : ''}</span>
                    {/if}
                    {#if facts.length > 0}
                      <div class="cliente-facturas">
                        {#each facts as f}
                          <span
                            class="factura-chip"
                            onmousedown={(e) => e.preventDefault()}
                            title="Doble clic para abrir en Facturación"
                            ondblclick={(e) => { e.stopPropagation(); irAFacturacion(f.id); }}
                          >
                            <span class="factura-num">{f.numero_factura}</span>
                            <span class="factura-total">${(f.total || 0).toLocaleString('es-AR')}</span>
                            <span class="factura-date">{f.fecha || ''}</span>
                          </span>
                        {/each}
                      </div>
                    {/if}
                  </div>
                </div>
              {/each}
              </div>
            </div>
          {/if}
        {/each}
    </div>
    </div>
  </div>
{/if}

{#if showFoda}
  <FodaModal onclose={() => showFoda = false} />
{/if}

<TaskFormModal
  open={taskModalOpen}
  task={taskModalTask}
  pinnedCount={pinnedCount}
  initialConfirmDelete={taskModalConfirmDelete}
  initialKind={taskModalKind}
  onclose={closeTaskModal}
  onsaved={onTaskSaved}
/>

<ReplyFormModal
  open={replyModalOpen}
  taskId={replyModalTaskId}
  reply={replyModalReply}
  initialConfirmDelete={replyModalConfirmDelete}
  onclose={closeReplyModal}
  onsaved={onReplySaved}
/>

<style>
  .panel-control {
    display: flex;
    flex-direction: column;
    height: 100%;
    padding: 1rem;
    gap: 0.714rem;
    overflow: hidden;
    background: var(--bg-page, #f3f4f6);
  }
  .panel-top {
    display: grid;
    grid-template-columns: 1fr 1.4fr 1fr;
    gap: 0.714rem;
    flex: 1;
    min-height: 0;
  }

  /* ── CARDS BASE ── */
  .card {
    background: var(--bg-card, #fff);
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.714rem;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    min-height: 0;
  }
  .card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.714rem 0.857rem 0.571rem;
    flex-shrink: 0;
  }
  .card-title-row {
    display: flex;
    align-items: center;
    gap: 0.429rem;
  }
  .card-title {
    font-size: 0.714rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-secondary, #6b7280);
  }
  .card-badge {
    font-size: 0.643rem;
    font-weight: 600;
    color: var(--text-muted, #9ca3af);
    background: var(--bg-hover, #f3f4f6);
    padding: 0.143rem 0.429rem;
    border-radius: 1rem;
  }
  .card-header-actions {
    display: flex;
    align-items: center;
    gap: 0.286rem;
  }

  /* ── REVISIÓN DE SALDOS (dentro de ACTIVIDAD) ── */
  .revision-btn {
    position: relative;
    flex-shrink: 0;
    background: none;
    border: none;
    color: var(--text-muted, #9ca3af);
    cursor: pointer;
    padding: 2px 6px;
    border-radius: 0.214rem;
    display: flex;
    align-items: center;
    transition: color 0.12s, background 0.12s;
  }
  .revision-btn:hover { color: #d68910; background: rgba(214,137,16,0.08); }
  .revision-btn-badge {
    position: absolute;
    top: -4px;
    right: -6px;
    background: #d68910;
    color: #fff;
    font-size: 0.6rem;
    font-weight: 700;
    min-width: 0.9rem;
    height: 0.9rem;
    line-height: 0.9rem;
    text-align: center;
    border-radius: 0.5rem;
    padding: 0 0.2rem;
  }
  .revision-list {
    overflow: auto;
    padding: 0 0.714rem 0.571rem;
    display: flex;
    flex-direction: column;
    gap: 0.357rem;
  }
  .revision-item {
    display: flex;
    flex-direction: column;
    gap: 0.214rem;
    padding: 0.429rem 0.5rem;
    border-radius: 0.429rem;
    background: var(--bg-hover, #f9fafb);
  }
  .revision-top { display: flex; align-items: baseline; justify-content: space-between; gap: 0.429rem; min-width: 0; }
  .revision-cliente { font-size: 0.821rem; font-weight: 600; color: var(--text-primary, #111827); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .revision-meta { font-size: 0.7rem; color: var(--text-muted, #9ca3af); }
  .revision-saldo { font-family: monospace; font-weight: 700; font-size: 0.821rem; color: #d68910; flex-shrink: 0; }
  .revision-actions { display: flex; gap: 0.286rem; margin-top: 0.214rem; }
  .rev-btn {
    flex: 1;
    border: none;
    border-radius: 0.357rem;
    padding: 0.286rem 0.357rem;
    font-size: 0.714rem;
    font-weight: 600;
    cursor: pointer;
    transition: filter 0.12s;
    white-space: nowrap;
  }
  .rev-btn:hover { filter: brightness(0.94); }
  .rev-efectivo { background: var(--success, #27ae60); color: var(--text-on-accent); }
  .rev-otro { background: var(--accent, #3498db); color: var(--text-on-accent); }
  .rev-no { background: var(--bg-hover, #f3f4f6); color: var(--text-secondary, #6b7280); border: 1px solid var(--border, #e5e7eb); }
  .revision-empty { padding: 0.714rem; text-align: center; color: var(--text-muted, #9ca3af); font-size: 0.786rem; }
  .card-trash-btn, .card-back-btn {
    flex-shrink: 0;
    background: none;
    border: none;
    color: var(--text-muted, #9ca3af);
    cursor: pointer;
    padding: 0.143rem;
    border-radius: 0.214rem;
    display: flex;
    align-items: center;
    transition: color 0.12s, background 0.12s;
  }
  .card-trash-btn:hover { color: var(--danger); background: var(--danger-soft); }
  .card-back-btn:hover { color: var(--text-primary, #111827); background: var(--bg-hover, #f3f4f6); }
  .task-sort-btn { flex-shrink:0; background:none; border:none; color:var(--text-muted, #9ca3af); padding:.143rem; border-radius:.214rem; display:flex; align-items:center; justify-content:center; cursor:pointer; transition:color .12s, background .12s; }
  .task-sort-btn:hover { color:var(--text-primary, #374151); background:var(--bg-hover, #f3f4f6); }
  .task-sort-btn.active { color: #4f46e5; background: rgba(79,70,229,.1); }
  .reminder-count { margin-left: .214rem; font-size: .643rem; font-weight: 700; letter-spacing: .02em; line-height: 1; }
  .foda-btn { flex-shrink:0; background:none; border:1px solid var(--border-light, #e5e7eb); color:var(--text-secondary, #4b5563); padding:.143rem .429rem; border-radius:1rem; display:flex; align-items:center; justify-content:center; gap:.25rem; cursor:pointer; font-size:.643rem; font-weight:700; letter-spacing:.03em; transition:color .12s, background .12s, border-color .12s; }
  .foda-btn:hover { color:#8b00b8; background:rgba(139,0,184,0.07); border-color:rgba(139,0,184,0.35); }
  .task-restore-btn {
    flex-shrink: 0;
    background: none;
    border: none;
    color: var(--text-muted, #9ca3af);
    cursor: pointer;
    padding: 0.143rem 0.286rem;
    border-radius: 0.214rem;
    font-size: 0.714rem;
    transition: color 0.12s, background 0.12s;
  }
  .task-restore-btn:hover { color: #3b82f6; background: rgba(59,130,246,0.08); }
  .badge-pin { color: #b45309; font-weight: 800; }
  .task-pin-btn { flex-shrink:0; align-self:flex-start; margin-top:.1rem; background:none; border:1px solid transparent; border-radius:.35rem; width:1.65rem; height:1.5rem; display:flex; align-items:center; justify-content:center; color:var(--text-muted,#b0b5c0); cursor:pointer; opacity:0; pointer-events:none; transition:opacity .14s, color .12s, background .12s, border-color .12s; padding:0; }
  .task-item:hover .task-pin-btn, .task-pin-btn:focus-visible, .task-pin-btn.pinning { opacity:1; pointer-events:auto; }
  .task-pin-btn:hover:not(:disabled) { border-color:#f59e0b; color:#f59e0b; background:rgba(245,158,11,.08); }
  .task-pin-btn.pinned { opacity:1; pointer-events:auto; border-color:rgba(245,158,11,.35); color:#f59e0b; background:rgba(245,158,11,.12); }
  .task-pin-btn.pinned:hover { background:rgba(245,158,11,.18); }
  .task-pin-btn:disabled { opacity:.6; cursor:default; }
  .task-item.pinned { border-left:2px solid rgba(245,158,11,.55); background:rgba(245,158,11,.04); margin-left:-.35rem; padding-left:.35rem; border-radius:.25rem; }
  @media (hover:none) { .task-pin-btn { opacity:1; pointer-events:auto; border-color:var(--border,#e5e7eb); } }

  /* ── TAREAS ── */
  .task-list {
    flex: 1;
    overflow-y: auto;
    padding: 0 0.857rem;
    min-height: 0;
  }
  /* Card contenedora (incluye hilo de respuestas) */
  .task-card-wrap {
    position: relative;
    background: var(--bg-card, #fff);
    border: 1px solid var(--border-light, #eef2f7);
    border-radius: 0.6rem;
    padding: 0.15rem 0.55rem 0.35rem;
    margin: 0 0 0.45rem;
    box-shadow: 0 1px 2px rgba(16,24,40,.05);
    transition: box-shadow .15s, border-color .15s, transform .15s;
  }
  .task-card-wrap:last-child { margin-bottom: 0.25rem; }
  .task-card-wrap.pinned { border-left: 2px solid rgba(245,158,11,.6); background: rgba(245,158,11,.04); }
  .task-card-wrap.done { opacity: .75; }
  /* Flash verde suave al aterrizar en la zona de hechas tras el check */
  .task-card-wrap.just-checked { animation: task-just-checked .65s ease-out; }
  @keyframes task-just-checked {
    0% { background: rgba(34,197,94,.16); border-color: rgba(34,197,94,.55); }
    100% { background: transparent; border-color: var(--border-light, #eef2f7); }
  }
  @media (prefers-reduced-motion: reduce) {
    .task-card-wrap.just-checked { animation: none; }
    .strike-top { transition: none !important; }
    .task-item.checking .task-check svg, .thread-reply.checking .thread-check svg { animation: none !important; }
  }
  /* SortableJS: placeholder en la lista + card elegida + clon en movimiento */
  .task-sortable-ghost { opacity: .35; border-style: dashed; border-color: #93c5fd; background: rgba(59,130,246,.06); }
  .task-sortable-chosen { border-color: #6366f1; box-shadow: 0 12px 28px rgba(16,24,40,.18); }
  .task-sortable-fallback {
    opacity: 1;
    box-shadow: 0 18px 40px rgba(16,24,40,.25);
    border-color: #6366f1;
    transform: rotate(1.5deg) scale(1.03);
    cursor: grabbing;
    /* El clon copia las clases de la card: sin esto, el transition de
       transform retrasa cada actualización y el clon persigue al cursor */
    transition: none !important;
  }
  .task-drag-handle {
    flex-shrink: 0;
    align-self: flex-start;
    margin-top: 1px;
    cursor: grab;
    color: #9ca3af;
    opacity: 0;
    font-size: 0.95rem;
    letter-spacing: -0.1em;
    padding: 0 0.1rem;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
  }
  .task-card-wrap:hover .task-drag-handle,
  .task-drag-handle:focus-visible { opacity: 1; }
  .task-drag-handle:active { cursor: grabbing; color: #4f46e5; opacity: 1; }
  @media (hover:none) { .task-drag-handle { opacity: .75; } }
  .task-item {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.429rem 0;
    border-bottom: 1px solid var(--border-light, #f3f4f6);
  }
  .task-card-wrap .task-item { border-bottom: none; padding: 0.35rem 0 0.3rem; }
  .task-card-wrap .task-item.pinned { border-left: none; background: none; margin-left: 0; padding-left: 0; }
  .task-card-wrap .task-thread { margin: 0.1rem 0 0.3rem 1.2rem; }
  .task-item:last-child { border-bottom: none; }
  .task-item.done .task-text { text-decoration: line-through; color: var(--text-muted, #9ca3af); }
  /* Tachado progresivo multilínea: copia superior idéntica con line-through,
     revelada de izquierda a derecha vía clip-path mientras la tarea está en
     estado `checking` (antes del commit a la zona de hechas). Al terminar,
     queda el line-through estático de `.done` sobre la copia base. */
  .task-text { position: relative; align-self: flex-start; max-width: 100%; }
  .strike-base { display: block; transition: color .35s ease-out; }
  .strike-top {
    position: absolute; inset: 0; pointer-events: none;
    color: var(--text-muted, #9ca3af); text-decoration: line-through;
    clip-path: inset(0 100% 0 0); transition: clip-path .4s linear;
  }
  .task-item.checking .strike-top,
  .thread-reply.checking .strike-top { clip-path: inset(0 0 0 0); }
  .task-item.checking .strike-base,
  .thread-reply.checking .strike-base { color: var(--text-muted, #9ca3af); }
  .task-item.done .strike-base { text-decoration: line-through; }
  .task-item.checking .task-check svg { animation: task-check-pop .35s ease-out; }
  @keyframes task-check-pop {
    0% { transform: scale(1); }
    40% { transform: scale(1.3); }
    100% { transform: scale(1); }
  }
  .task-check {
    flex-shrink: 0;
    align-self: flex-start;
    margin-top: 0.15rem;
    background: none;
    border: none;
    cursor: pointer;
    padding: 0;
    display: flex;
    align-items: center;
  }
  .task-text {
    font-size: 0.857rem;
    color: var(--text-primary, #111827);
    min-width: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    border-radius: 0.214rem;
  }
  .task-content > .task-text[role="button"] { cursor: pointer; }
  .task-text:focus-visible { outline: 2px solid var(--accent, #2563eb); outline-offset: 2px; }
  .task-assigned-by {
    font-size: 0.714rem;
    color: var(--text-muted, #9ca3af);
  }
  .task-content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.286rem;
  }
  .task-thumbs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.286rem;
  }
  .task-thumb {
    position: relative;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 0.286rem;
    overflow: hidden;
    border: 1px solid var(--border, #e5e7eb);
    cursor: pointer;
    padding: 0;
    background: none;
    flex-shrink: 0;
  }
  .task-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .thumb-remove {
    position: absolute;
    top: -0.214rem;
    right: -0.214rem;
    width: 0.857rem;
    height: 0.857rem;
    border-radius: 50%;
    background: #ef4444;
    color: white;
    border: none;
    font-size: 0.5rem;
    line-height: 0.857rem;
    text-align: center;
    display: none;
    cursor: pointer;
    padding: 0;
  }
  .task-thumb:hover .thumb-remove { display: block; }
  .task-image-add {
    flex-shrink: 0;
    background: none;
    border: 1px dashed var(--border, #e5e7eb);
    border-radius: 0.286rem;
    width: 1.5rem;
    height: 1.5rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted, #9ca3af);
    opacity: 0;
    transition: opacity 0.12s, border-color 0.12s, color 0.12s;
  }
  .task-item:hover .task-image-add { opacity: 1; }
  .task-image-add:hover { border-color: #3b82f6; color: #3b82f6; }
  .task-edit-btn {
    flex-shrink: 0;
    background: none;
    border: 1px dashed var(--border, #e5e7eb);
    border-radius: 0.286rem;
    width: 1.5rem;
    height: 1.5rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted, #9ca3af);
    opacity: 0;
    transition: opacity 0.12s, border-color 0.12s, color 0.12s;
  }
  .task-item:hover .task-edit-btn { opacity: 1; }
  .task-edit-btn:hover { border-color: #6366f1; color: #6366f1; }
  .task-saving, .thread-saving { display: inline-flex; align-items: center; gap: 0.35rem; opacity: 0.7; }
  .task-upload-spinner {
    width: 0.714rem;
    height: 0.714rem;
    border: 1.5px solid var(--border, #e5e7eb);
    border-top-color: #3b82f6;
    border-radius: 50%;
    animation: task-spin 0.6s linear infinite;
  }
  @keyframes task-spin { to { transform: rotate(360deg); } }
  .task-file-input { display: none; }
  .pasted-preview {
    position: relative;
    display: flex;
    padding: 0 0.857rem 0.286rem;
  }
  .pasted-preview img {
    width: 3rem;
    height: 3rem;
    object-fit: cover;
    border-radius: 0.286rem;
    border: 1px solid var(--border, #e5e7eb);
  }
  .pasted-remove {
    position: absolute;
    top: -0.286rem;
    left: 2.714rem;
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    background: #ef4444;
    color: white;
    border: none;
    font-size: 0.571rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    transition: background 0.12s;
  }
  .pasted-remove:hover { background: #dc2626; }
  .task-remove {
    flex-shrink: 0;
    background: none;
    border: none;
    color: var(--text-muted, #9ca3af);
    cursor: pointer;
    font-size: 0.714rem;
    padding: 0.143rem 0.286rem;
    border-radius: 0.214rem;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .task-item:hover .task-remove { opacity: 1; }
  .task-remove:hover { color: #ef4444; background: rgba(239,68,68,0.08); }
  .task-empty {
    text-align: center;
    color: var(--text-muted, #9ca3af);
    font-size: 0.857rem;
    padding: 2rem 0;
  }
  .task-retry-btn {
    margin-left: .429rem;
    background: none;
    border: 1px solid var(--border);
    border-radius: 999px;
    color: var(--accent, #4f46e5);
    font: inherit;
    font-size: .75rem;
    font-weight: 600;
    padding: .214rem .643rem;
    cursor: pointer;
  }
  .task-retry-btn:hover { background: var(--bg-hover); }
  .task-input-row {
    display: flex;
    gap: 0.429rem;
    padding: 0.571rem 0.857rem 0.714rem;
    flex-shrink: 0;
  }
  .task-input {
    flex: 1;
    padding: 0.429rem 0.571rem;
    border: 1.5px solid var(--border, #e5e7eb);
    border-radius: var(--radius-sm, 0.357rem);
    font-size: 0.857rem;
    background: var(--bg-card, #fff);
    color: var(--text-primary, #111827);
    outline: none;
  }
  .task-input:focus { border-color: var(--border-focus, #3b82f6); }
  .task-add-btn {
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    border: none;
    background: #22c55e;
    color: white;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    transition: background 0.12s;
  }
  .task-add-btn:hover { background: #16a34a; }

  /* ── Responder / Thread ── */
  .task-reply-btn {
    flex-shrink:0; background:none; border:1px solid var(--border, #e5e7eb); border-radius:.35rem; width:1.65rem; height:1.5rem; display:flex; align-items:center; justify-content:center; color:var(--text-muted,#9ca3af); cursor:pointer; opacity:0; transition:opacity .12s, border-color .12s, color .12s; position:relative; padding:0;
  }
  .task-item:hover .task-reply-btn { opacity:1; }
  .task-reply-btn:hover { border-color:var(--accent); color:var(--accent); background:var(--accent-light); }
  .task-reply-btn.has-replies { opacity:1; border-color:var(--accent); color:var(--accent); background:var(--accent-light); }
  .task-reply-btn.has-replies:hover { background:color-mix(in srgb, var(--accent) 18%, transparent); }
  /* B — badge sutil premium, perfectamente centrado */
  .reply-count {
    position:absolute; top:-0.28rem; right:-0.28rem;
    display:flex; align-items:center; justify-content:center;
    min-width:.92rem; height:.92rem; padding:0 .16rem;
    border-radius:999px; background:var(--accent); color:var(--text-on-accent); border:1px solid var(--bg-card);
    font-size:.52rem; font-weight:800; letter-spacing:-.02em; line-height:1;
    box-shadow:0 1px 2px rgba(0,0,0,.16); pointer-events:none;
  }
  .task-reply-btn:not(.has-replies) .reply-count { display:none; }
  .task-thread {
    margin:0 0 .5rem 1.85rem; padding:.45rem .6rem .5rem; border-left:2.5px solid var(--accent); background:var(--bg-page); border-radius:0 .4rem .4rem 0; display:flex; flex-direction:column; gap:.35rem;
  }
  .thread-loading, .thread-empty { font-size:.75rem; color:var(--text-muted,#9ca3af); font-style:italic; padding:.2rem 0; }
  .thread-reply { display:flex; align-items:center; gap:.4rem; padding:.3rem .45rem; background:var(--bg-subtle); border:1px solid var(--border-light); border-radius:.4rem; }
  .thread-reply.done { opacity:.62; }
  .thread-reply.done .thread-text { text-decoration:line-through; color:var(--text-muted,#9ca3af); }
  /* Tachado progresivo en respuestas (misma técnica clip-path que en tareas) */
  .thread-text { position: relative; align-self: flex-start; max-width: 100%; }
  .thread-reply.done .strike-base { text-decoration: line-through; }
  .thread-reply.checking .thread-check svg { animation: task-check-pop .35s ease-out; }
  .thread-check { flex-shrink:0; background:none; border:none; cursor:pointer; padding:0; display:flex; align-items:center; }
  .thread-body { flex:1; min-width:0; display:flex; flex-direction:column; gap:.15rem; }
  .thread-text { font-size:.82rem; color:var(--text-primary,#111827); word-break:break-word; white-space:pre-wrap; overflow-wrap:anywhere; cursor:pointer; border-radius:.214rem; }
  .thread-text:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  .thread-meta { font-size:.65rem; color:var(--text-secondary,#9ca3b0); }
  .thread-img-add, .thread-del { flex-shrink:0; background:none; border:none; cursor:pointer; padding:.15rem .25rem; border-radius:.25rem; color:var(--text-muted,#9ca3af); font-size:.7rem; opacity:0; transition:opacity .12s; }
  .thread-reply:hover .thread-img-add, .thread-reply:hover .thread-del { opacity:1; }
  .thread-img-add:hover { color:var(--accent); background:var(--accent-light); }
  .thread-del:hover { color:var(--danger); background:var(--danger-soft); }
  .thread-edit { flex-shrink:0; background:none; border:none; cursor:pointer; padding:.15rem .25rem; border-radius:.25rem; color:var(--text-muted,#9ca3af); opacity:0; transition:opacity .12s; display:flex; align-items:center; }
  .thread-reply:hover .thread-edit { opacity:1; }
  .thread-edit:hover { color:var(--accent); background:var(--accent-light); }
  .thread-input-row { display:flex; gap:.35rem; margin-top:.15rem; }
  .thread-input { flex:1; padding:.35rem .5rem; border:1.5px solid var(--border,#e5e7eb); border-radius:.35rem; font-size:.82rem; outline:none; background:var(--bg-card); color:var(--text-primary); }
  .thread-input:focus { border-color:var(--accent); }
  .thread-send { padding:.35rem .7rem; border:none; border-radius:.35rem; background:var(--accent); color:var(--text-on-accent); font-size:.75rem; font-weight:600; cursor:pointer; }
  .thread-send:hover { background:var(--accent-hover); }
  .thread-composer { display:flex; flex-direction:column; gap:.35rem; border-radius:.4rem; outline:2px dashed transparent; outline-offset:3px; transition:outline-color .12s, background .12s; }
  .thread-composer.drag-over { outline-color:var(--accent); background:var(--accent-light); }
  .reply-pending-strip { display:flex; flex-wrap:wrap; gap:.35rem; padding:.1rem 0; }
  .reply-pending-item { position:relative; width:2.8rem; height:2.8rem; }
  .reply-pending-item img { width:100%; height:100%; object-fit:cover; border-radius:.35rem; border:1px solid var(--border,#e5e7eb); display:block; }
  .reply-pending-remove { position:absolute; top:-.3rem; right:-.3rem; width:1rem; height:1rem; border-radius:50%; background:var(--danger); color:var(--text-on-accent); border:1px solid var(--bg-card); font-size:.55rem; line-height:1; cursor:pointer; display:flex; align-items:center; justify-content:center; padding:0; }
  .reply-pending-remove:hover { background:var(--danger-hover); }
  .thread-attach { flex-shrink:0; width:1.8rem; border:1.5px solid var(--border,#e5e7eb); border-radius:.35rem; background:var(--bg-card); color:var(--text-muted,#9ca3af); cursor:pointer; display:flex; align-items:center; justify-content:center; padding:0; transition:border-color .12s, color .12s; }
  .thread-attach:hover { border-color:var(--accent); color:var(--accent); }

  .image-preview-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.85);
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .image-preview-full {
    max-width: 90vw;
    max-height: 90vh;
    object-fit: contain;
    border-radius: 0.357rem;
  }
  .image-preview-close {
    position: absolute;
    top: 1rem;
    right: 1rem;
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    background: rgba(255,255,255,0.15);
    color: white;
    border: none;
    font-size: 1rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.12s;
  }
  .image-preview-close:hover { background: rgba(255,255,255,0.3); }

  /* ── ENTREGAS ── */
  .entregas-header {
    background: linear-gradient(135deg, #16a34a, #15803d);
    cursor: pointer;
    transition: filter 0.12s;
  }
  .entregas-header:hover { filter: brightness(1.08); }
  .entregas-header .card-title { color: rgba(255,255,255,0.85); }
  .badge-white { background: rgba(255,255,255,0.2) !important; color: white !important; }
  .entregas-warn {
    display: flex;
    color: #fbbf24;
    flex-shrink: 0;
    cursor: help;
    opacity: 0.9;
  }
  .entregas-warn:hover { opacity: 1; }
  .entregas-stats {
    display: flex;
    gap: 1.5rem;
    padding: 0.857rem 0.857rem 0.571rem;
    background: linear-gradient(135deg, #16a34a, #15803d);
    color: white;
  }
  .entregas-stat { display: flex; flex-direction: column; }
  .stat-big { font-size: 2rem; font-weight: 800; line-height: 1; }
  .stat-label { font-size: 0.714rem; opacity: 0.8; }
  .entregas-list {
    flex: 1;
    overflow-y: auto;
    padding: 0.571rem 0.857rem;
    background: linear-gradient(180deg, #16a34a 0%, #14532d 100%);
    min-height: 0;
  }
  .entrega-item {
    padding: 0.571rem 0;
    border-bottom: 1px solid rgba(255,255,255,0.15);
    color: white;
  }
  .entrega-item:last-child { border-bottom: none; }
  .entrega-cliente { font-weight: 600; font-size: 0.857rem; margin-bottom: 0.143rem; }
  .entrega-factura {
    display: flex;
    justify-content: space-between;
    font-size: 0.786rem;
    opacity: 0.9;
    padding-left: 0.429rem;
  }
  .entrega-num { font-family: var(--font-mono, monospace); }
  .entrega-dom { font-size: 0.714rem; opacity: 0.65; margin-top: 0.143rem; }

  .grupo-section {
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 8px;
    margin-bottom: 8px;
    overflow: hidden;
    transition: box-shadow 0.15s;
  }
  .grupo-section.drag-over {
    box-shadow: 0 0 0 2px #3b82f6, inset 0 0 0 1px #3b82f6;
  }
  .grupo-sin-asignar {
    opacity: 0.8;
  }

  .grupo-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    background: rgba(255,255,255,0.04);
    border-bottom: 1px solid rgba(255,255,255,0.06);
  }
  .grupo-color {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .grupo-nombre {
    flex: 1;
    font-size: 15px;
    font-weight: 600;
    color: rgba(255,255,255,0.9);
  }
  .grupo-count {
    font-size: 12px;
    color: rgba(255,255,255,0.5);
    font-weight: 500;
  }

  .grupo-clientes {
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .cliente-card {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    background: rgba(255,255,255,0.03);
    transition: background 0.12s;
    cursor: default;
  }
  .cliente-card:hover { background: rgba(255,255,255,0.07); }
  .cliente-card:active { opacity: 0.7; }

  .cliente-drag {
    font-size: 18px;
    color: rgba(255,255,255,0.3);
    cursor: grab;
    flex-shrink: 0;
    padding: 2px 0;
    line-height: 1;
    user-select: none;
  }
  .cliente-drag:active { cursor: grabbing; }

  .cliente-order {
    width: 24px;
    height: 24px;
    min-width: 24px;
    border-radius: 50%;
    background: #2563eb;
    color: white;
    font-size: 12px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 2px;
  }

  .cliente-body {
    flex: 1;
    min-width: 0;
  }
  .cliente-nombre {
    font-size: 16px;
    font-weight: 600;
    color: rgba(255,255,255,0.9);
  }
  .cliente-dir {
    font-size: 13px;
    color: rgba(255,255,255,0.75);
    display: block;
    margin-top: 2px;
  }
  .cliente-multi-dir {
    display: inline-block;
    margin-top: 4px;
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(251, 191, 36, 0.22);
    color: #fde68a;
    border: 1px solid rgba(251, 191, 36, 0.45);
    cursor: help;
  }
  .cliente-facturas {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
  }
  .factura-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    background: rgba(255,255,255,0.08);
    border-radius: 6px;
    font-size: 12px;
    cursor: pointer;
    transition: background 0.12s;
    user-select: none;
  }
  .factura-chip:hover {
    background: rgba(255,255,255,0.18);
  }
  .factura-num {
    font-weight: 700;
    color: rgba(255,255,255,0.9);
  }
  .factura-total {
    font-weight: 800;
    color: #ffffff;
  }
  .factura-date {
    font-size: 11px;
    color: rgba(255,255,255,0.5);
  }

  .factura-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
  }
  .factura-row .factura-chip { flex: 1; min-width: 0; }
  .factura-expand-btn {
    width: 22px;
    height: 22px;
    min-width: 22px;
    border: none;
    border-radius: 6px;
    background: rgba(255,255,255,0.10);
    color: rgba(255,255,255,0.85);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: background 0.12s, transform 0.12s;
    padding: 0;
  }
  .factura-expand-btn:hover { background: rgba(255,255,255,0.18); }
  .factura-expand-btn:active { transform: scale(0.94); }
  .factura-expand-spinner {
    width: 10px;
    height: 10px;
    border: 1.5px solid rgba(255,255,255,0.3);
    border-top-color: #fff;
    border-radius: 50%;
    animation: task-spin 0.6s linear infinite;
  }
  .factura-detalle {
    width: 100%;
    margin: 2px 0 4px;
    padding: 8px 10px;
    background: rgba(0,0,0,0.18);
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 180px;
    overflow-y: auto;
  }
  .factura-detalle-loading, .factura-detalle-empty {
    font-size: 11px;
    color: rgba(255,255,255,0.6);
    font-style: italic;
  }
  .detalle-linea {
    display: flex;
    gap: 8px;
    font-size: 11px;
    color: rgba(255,255,255,0.9);
    line-height: 1.3;
    border-bottom: 1px solid rgba(255,255,255,0.06);
    padding-bottom: 3px;
  }
  .detalle-linea:last-child { border-bottom: none; padding-bottom: 0; }
  .detalle-cant {
    min-width: 22px;
    font-weight: 700;
    color: rgba(255,255,255,0.7);
    flex-shrink: 0;
  }
  .detalle-desc { flex: 1; min-width: 0; word-break: break-word; }
  .detalle-total { font-weight: 700; color: #fff; white-space: nowrap; flex-shrink: 0; }

  .cliente-remove {
    width: 18px;
    height: 18px;
    border: none;
    background: transparent;
    border-radius: 4px;
    cursor: pointer;
    font-size: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: rgba(255,255,255,0.3);
    flex-shrink: 0;
    opacity: 0;
    transition: opacity 0.12s;
    padding: 0;
  }
  .cliente-card:hover .cliente-remove { opacity: 1; }
  .cliente-remove:hover { background: rgba(239,68,68,0.2); color: #ef4444; }

  .header-save-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: #059669;
    border: none;
    border-radius: 6px;
    color: white;
    font-size: 12px;
    font-weight: 600;
    padding: 4px 10px;
    cursor: pointer;
    transition: background 0.12s;
    font-family: var(--font);
    margin-left: auto;
    white-space: nowrap;
  }
  .header-save-btn:hover { background: #047857; }

  .entregas-empty {
    text-align: center;
    color: rgba(255,255,255,0.6);
    font-size: 0.857rem;
    padding: 1.5rem 0;
  }

  .entregas-link {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    background: linear-gradient(135deg, #16a34a, #15803d);
    border: none;
    color: white;
    font-size: 0.9rem;
    font-weight: 700;
    padding: 12px 16px;
    text-align: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: filter 0.12s;
    font-family: var(--font);
  }
  .entregas-link:hover { filter: brightness(1.1); }

  /* ── ACTIVIDAD ── */
  .activity-list {
    flex: 1;
    overflow-y: auto;
    padding: 0 0.857rem;
    min-height: 0;
  }
  .activity-item {
    display: flex;
    gap: 0.571rem;
    padding: 0.5rem 0;
    border-bottom: 1px solid var(--border-light, #f3f4f6);
  }
  .activity-item:last-child { border-bottom: none; }
  .activity-dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    flex-shrink: 0;
    margin-top: 0.286rem;
  }
  .activity-body { flex: 1; min-width: 0; }
  .activity-msg {
    font-size: 0.857rem;
    color: var(--text-primary, #111827);
    display: block;
    line-height: 1.3;
  }
  .activity-meta {
    font-size: 0.714rem;
    color: var(--text-muted, #9ca3af);
    display: block;
    margin-top: 0.071rem;
  }
  .activity-dismiss {
    flex-shrink: 0;
    background: none;
    border: none;
    color: var(--text-muted, #9ca3af);
    cursor: pointer;
    font-size: 0.714rem;
    padding: 0.143rem 0.286rem;
    border-radius: 0.214rem;
    opacity: 0;
    transition: opacity 0.12s;
    align-self: flex-start;
    margin-top: 0.143rem;
  }
  .activity-item:hover .activity-dismiss { opacity: 1; }
  .activity-dismiss:hover { color: var(--danger); background: var(--danger-soft); }
  .activity-empty {
    text-align: center;
    color: var(--text-muted, #9ca3af);
    font-size: 0.857rem;
    padding: 2rem 0;
  }

  /* ── NOTAS ── */
  .card-notes {
    flex-shrink: 0;
    flex-direction: row;
    align-items: center;
    border-radius: 0.571rem;
    min-height: 2.5rem;
    cursor: pointer;
    transition: background 0.12s;
  }
  .card-notes:hover { background: var(--bg-hover, #f9fafb); }
  .notes-header { padding: 0.429rem 0.714rem; flex-shrink: 0; }
  .notes-header .card-title { color: var(--text-muted, #9ca3af); }
  .notes-preview {
    flex: 1;
    font-size: 0.786rem;
    color: var(--text-muted, #9ca3af);
    padding: 0 0.714rem 0 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }

  /* ── Notes Modal Header ── */
  .notes-modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.857rem;
  }
  .notes-modal-close {
    width: 1.714rem;
    height: 1.714rem;
    border: none;
    background: none;
    color: var(--text-muted, #9ca3af);
    cursor: pointer;
    border-radius: 0.286rem;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1rem;
    transition: all 0.12s;
  }
  .notes-modal-close:hover { background: var(--danger-soft); color: var(--danger); }

  /* ── Tabs Notas | Archivos ── */
  .notes-tabs {
    display: flex;
    gap: 0.143rem;
    background: var(--bg-subtle);
    border-radius: 0.429rem;
    padding: 0.143rem;
  }
  .notes-tab {
    padding: 0.429rem 1rem;
    border: none;
    background: none;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--text-secondary, #6b7280);
    border-radius: 0.286rem;
    transition: all 0.12s;
  }
  .notes-tab:hover { color: var(--text-primary); }
  .notes-tab.active { background: var(--bg-card, #fff); color: var(--text-primary); box-shadow: 0 0.071rem 0.214rem rgba(0,0,0,0.08); }

  /* ── Mini-drive (pestaña Archivos) ── */
  .drive-container { display: flex; flex-direction: column; gap: 0.571rem; }
  .drive-toolbar {
    display: flex; align-items: center; gap: 0.571rem;
  }
  .drive-hint { flex: 1; font-size: 0.786rem; color: var(--text-muted, #9ca3af); }
  .drive-empty {
    text-align: center; color: var(--text-muted, #9ca3af);
    font-size: 0.857rem; padding: 2rem 0;
  }
  .drive-list {
    display: flex; flex-direction: column; gap: 0.429rem;
    max-height: 22rem; overflow-y: auto;
  }
  .drive-item {
    display: flex; align-items: center; gap: 0.571rem;
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.429rem; padding: 0.5rem 0.714rem;
    background: var(--bg-card, #fff);
  }
  .drive-file-icon { color: var(--success); display: flex; flex-shrink: 0; }
  .drive-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .drive-name {
    font-size: 0.857rem; font-weight: 600; color: var(--text-primary);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .drive-sub {
    font-size: 0.714rem; color: var(--text-muted, #9ca3af);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .drive-actions { display: flex; gap: 0.286rem; flex-shrink: 0; }
  .drive-btn {
    padding: 0.286rem 0.571rem;
    border: 1px solid var(--border, #e5e7eb);
    background: var(--bg-card, #fff);
    color: var(--text-secondary, #4b5563);
    font-size: 0.786rem; font-weight: 600;
    border-radius: 0.286rem; cursor: pointer;
    transition: all 0.12s; white-space: nowrap;
  }
  .drive-btn:hover { background: var(--bg-hover, #f3f4f6); color: var(--text-primary); }
  .drive-btn-del:hover { color: var(--danger); border-color: var(--danger); background: var(--danger-soft); }
  .btn-sm { padding: 0.429rem 0.857rem; font-size: 0.857rem; }
  .drive-sheets { display: flex; gap: 0.286rem; flex-wrap: wrap; }
  .drive-sheet {
    padding: 0.286rem 0.714rem; border: 1px solid var(--border, #e5e7eb);
    background: var(--bg-card, #fff); color: var(--text-secondary, #6b7280);
    font-size: 0.786rem; font-weight: 600; border-radius: 1rem; cursor: pointer;
  }
  .drive-sheet.active { background: var(--accent, #2563eb); border-color: var(--accent, #2563eb); color: var(--text-on-accent); }
  .drive-search {
    padding: 0.429rem 0.714rem; border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.429rem; font-size: 0.857rem; font-family: inherit;
    background: var(--bg-card, #fff); color: var(--text-primary); outline: none;
  }
  .drive-search:focus { border-color: var(--border-focus, #93c5fd); }
  .drive-count { font-size: 0.714rem; color: var(--text-muted, #9ca3af); }
  .drive-table-wrap {
    overflow: auto; max-height: 20rem;
    border: 1px solid var(--border, #e5e7eb); border-radius: 0.429rem;
  }
  .drive-table { border-collapse: collapse; width: 100%; font-size: 0.786rem; }
  .drive-table th {
    position: sticky; top: 0; background: var(--bg-hover, #f3f4f6);
    color: var(--text-primary); font-weight: 700; text-align: left;
    padding: 0.429rem 0.571rem; border-bottom: 1px solid var(--border, #e5e7eb);
    white-space: nowrap;
  }
  .drive-table td {
    padding: 0.357rem 0.571rem; border-bottom: 1px solid var(--border-light, #f3f4f6);
    color: var(--text-secondary, #374151); max-width: 16rem;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .drive-link {
    background: none; border: none; padding: 0; cursor: pointer;
    color: var(--accent); font-size: inherit; text-decoration: underline;
    max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .drive-link:hover { color: var(--accent-hover); }

  /* ── Book Container ── */
  .book-container {
    display: flex;
    flex-direction: column;
    gap: 0.571rem;
  }

  .book-nav {
    display: flex;
    align-items: center;
    gap: 0.571rem;
    justify-content: center;
  }
  .book-nav-btn {
    width: 1.714rem;
    height: 1.714rem;
    border: 1px solid var(--border, #e5e7eb);
    background: var(--bg-card, #fff);
    border-radius: 0.286rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-secondary, #6b7280);
    transition: all 0.12s;
  }
  .book-nav-btn:hover:not(:disabled) { background: var(--bg-hover, #f3f4f6); color: var(--text-primary); }
  .book-nav-btn:disabled { opacity: 0.3; cursor: default; }
  .book-nav-label {
    font-size: 0.786rem;
    color: var(--text-muted, #9ca3af);
    flex: 1;
    text-align: right;
  }
  .book-nav-count {
    font-size: 0.786rem;
    font-weight: 600;
    color: var(--text-secondary, #6b7280);
    min-width: 3.5rem;
    text-align: left;
  }
  .book-nav-sep {
    width: 1px;
    height: 1.2rem;
    background: var(--border, #e5e7eb);
    flex-shrink: 0;
  }
  .book-nav-add {
    color: #22c55e !important;
    border-color: #22c55e !important;
  }
  .book-nav-add:hover:not(:disabled) { background: rgba(34,197,94,0.08) !important; }
  .book-nav-del:hover:not(:disabled) { background: rgba(239,68,68,0.08) !important; color: #ef4444 !important; }

  .book-page {
    background: #fff;
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.429rem;
    box-shadow: inset 0 1px 3px rgba(0,0,0,0.06), 0 1px 4px rgba(0,0,0,0.08);
    min-height: 200px;
    max-height: 320px;
    overflow: hidden;
    transition: opacity 0.15s;
  }
  .book-textarea {
    width: 100%;
    min-height: 200px;
    max-height: 320px;
    padding: 0.857rem;
    border: none;
    background: transparent;
    font-size: 0.95rem;
    font-family: 'Georgia', 'Times New Roman', serif;
    line-height: 1.6;
    color: #2c2c2c;
    resize: vertical;
    box-sizing: border-box;
    outline: none;
  }
  .book-page-content {
    padding: 0.857rem;
    font-size: 0.95rem;
    font-family: 'Georgia', 'Times New Roman', serif;
    line-height: 1.6;
    color: #2c2c2c;
    max-height: 320px;
    overflow-y: auto;
  }
  .book-line {
    display: block;
    min-height: 1.6em;
  }
  .book-line:empty::before { content: '\00a0'; }

  /* ── History Section ── */
  .history-section {
    margin-top: 0.714rem;
  }
  .history-toggle {
    display: flex;
    align-items: center;
    gap: 0.429rem;
    background: none;
    border: none;
    padding: 0.429rem 0;
    cursor: pointer;
    font-size: 0.786rem;
    font-weight: 600;
    color: var(--text-secondary, #6b7280);
    width: 100%;
    text-align: left;
    transition: color 0.12s;
  }
  .history-toggle:hover { color: var(--text-primary, #111827); }
  .history-toggle svg { transition: transform 0.15s; }
  .history-toggle svg.rotated { transform: rotate(90deg); }
  .history-list {
    display: flex;
    flex-direction: column;
    gap: 0.571rem;
    max-height: 14rem;
    overflow-y: auto;
    border: 1px solid var(--border, #e5e7eb);
    border-radius: 0.429rem;
    padding: 0.571rem;
  }
  .diff-entry {
    font-size: 0.786rem;
    border-bottom: 1px solid var(--border-light, #f3f4f6);
    padding-bottom: 0.429rem;
  }
  .diff-entry:last-child { border-bottom: none; padding-bottom: 0; }
  .diff-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.286rem;
  }
  .diff-date {
    font-size: 0.643rem;
    color: var(--text-muted, #9ca3af);
    font-weight: 500;
  }
  .diff-del {
    background: none;
    border: none;
    color: var(--text-muted, #9ca3af);
    cursor: pointer;
    font-size: 0.643rem;
    padding: 0.071rem 0.286rem;
    border-radius: 0.143rem;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .diff-entry:hover .diff-del { opacity: 1; }
  .diff-del:hover { color: #ef4444; background: rgba(239,68,68,0.08); }
  .diff-body {
    font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
    font-size: 0.714rem;
    line-height: 1.45;
    border-radius: 0.286rem;
    overflow: hidden;
  }
  .diff-line {
    display: flex;
    align-items: flex-start;
    padding: 0.071rem 0.429rem;
  }
  .diff-prefix {
    width: 1rem;
    flex-shrink: 0;
    user-select: none;
    color: inherit;
  }
  .diff-text {
    flex: 1;
    white-space: pre-wrap;
    word-break: break-all;
    min-width: 0;
  }
  .diff-same { background: transparent; color: var(--text-muted, #9ca3af); }
  .diff-add {
    background: var(--success-soft);
    border-left: 2px solid var(--success);
    color: var(--success);
  }
  .diff-remove {
    background: var(--danger-soft);
    border-left: 2px solid var(--danger);
    color: var(--danger);
  }

  .modal-overlay {
    position: fixed; inset: 0; background: rgba(0,0,0,0.4);
    display: flex; align-items: center; justify-content: center; z-index: 1000;
  }
  .modal {
    background: var(--bg-card, #fff); border-radius: 0.857rem; padding: 1.429rem;
    min-width: 30rem; max-width: 90vw; max-height: 80vh; overflow: auto;
    box-shadow: 0 0.571rem 2.143rem rgba(0,0,0,0.15);
  }
  .modal-notes { min-width: 38rem; }
  .modal-body { display: flex; flex-direction: column; gap: 0.714rem; }
  .modal-footer {
    display: flex; justify-content: flex-end; gap: 0.571rem;
    margin-top: 1rem; padding-top: 0.857rem; border-top: 1px solid var(--border-light, #e5e7eb);
  }
  .btn {
    padding: 0.571rem 1.143rem; border: none; border-radius: 0.429rem;
    cursor: pointer; font-size: 0.92rem; font-weight: 500; transition: all 0.15s;
  }
  .btn:hover { filter: brightness(0.95); }
  .btn-primary { background: var(--success); color: var(--text-on-accent); }
  .btn-secondary { background: var(--bg-hover); color: var(--text-secondary); }
  .btn:disabled { opacity: 0.6; cursor: not-allowed; }

  /* ── Kanban Viajes ── */
  .kanban-overlay {
    position: fixed; inset: 0; background: rgba(0,0,0,0.5);
    display: flex; align-items: center; justify-content: center;
    z-index: 1000; padding: 1.5rem;
  }
  .kanban-modal {
    background: var(--bg-card, #fff);
    border-radius: 12px;
    width: 95vw;
    max-width: 1400px;
    height: 88vh;
    display: flex;
    flex-direction: column;
    box-shadow: 0 8px 32px rgba(0,0,0,0.25);
    overflow: hidden;
  }
  .kanban-modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 1rem 1.25rem;
    border-bottom: 1px solid var(--border, #e5e7eb);
    flex-shrink: 0;
  }
  .kanban-modal-title {
    display: flex;
    align-items: center;
    gap: 0.571rem;
    color: var(--text-primary, #111827);
  }
  .kanban-modal-title h2 { margin: 0; font-size: 1.2rem; font-weight: 700; }
  .kanban-modal-title svg { color: #16a34a; }
  .kanban-modal-actions {
    display: flex;
    align-items: center;
    gap: 0.571rem;
  }
  .kanban-btn-save {
    display: inline-flex;
    align-items: center;
    gap: 0.429rem;
    background: #16a34a;
    border: none;
    border-radius: 6px;
    color: white;
    font-size: 0.857rem;
    font-weight: 600;
    padding: 0.5rem 1rem;
    cursor: pointer;
    font-family: var(--font);
    transition: background 0.12s;
  }
  .kanban-btn-save:hover { background: #15803d; }
  .kanban-btn-close {
    width: 2rem;
    height: 2rem;
    border: none;
    background: var(--bg-hover, #f3f4f6);
    border-radius: 6px;
    color: var(--text-muted, #9ca3af);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.1rem;
    transition: all 0.12s;
  }
  .kanban-btn-close:hover { background: rgba(239,68,68,0.08); color: #ef4444; }

  .kanban-board {
    display: flex;
    gap: 1rem;
    padding: 1rem 1.25rem;
    flex: 1;
    min-height: 0;
    overflow-x: auto;
    background: var(--bg-page, #f3f4f6);
  }
  .kanban-column {
    min-width: 300px;
    max-width: 380px;
    flex: 1;
    display: flex;
    flex-direction: column;
    background: linear-gradient(180deg, #16a34a 0%, #14532d 100%);
    border-radius: 10px;
    overflow: hidden;
    transition: box-shadow 0.15s;
  }
  .kanban-column.drag-over {
    box-shadow: 0 0 0 3px #3b82f6;
  }
  .kanban-column-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 14px;
    background: rgba(255,255,255,0.06);
    border-bottom: 1px solid rgba(255,255,255,0.08);
    flex-shrink: 0;
  }
  .kanban-col-sin {
    opacity: 0.7;
  }
  .kanban-col-title {
    flex: 1;
    font-size: 15px;
    font-weight: 700;
    color: rgba(255,255,255,0.9);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kanban-col-count {
    font-size: 12px;
    font-weight: 600;
    color: rgba(255,255,255,0.5);
    background: rgba(255,255,255,0.08);
    padding: 2px 8px;
    border-radius: 10px;
  }
  .kanban-col-actions {
    display: flex;
    gap: 2px;
    margin-left: auto;
  }
  .kanban-col-btn {
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 3px;
    background: rgba(255,255,255,0.15);
    color: rgba(255,255,255,0.7);
    cursor: pointer;
    font-size: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    line-height: 1;
  }
  .kanban-col-btn:hover:not(:disabled) { background: rgba(255,255,255,0.3); color: white; }
  .kanban-col-btn:disabled { opacity: 0.3; cursor: default; }
  .grupo-rename-btn {
    width: 18px;
    height: 18px;
    border: none;
    border-radius: 3px;
    background: transparent;
    color: rgba(255,255,255,0.3);
    cursor: pointer;
    font-size: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    line-height: 1;
    opacity: 0;
    transition: opacity 0.12s;
    flex-shrink: 0;
  }
  .grupo-header:hover .grupo-rename-btn { opacity: 1; }
  .grupo-rename-btn:hover { background: rgba(255,255,255,0.1); color: rgba(255,255,255,0.7); }
  .grupo-nombre-input, .kanban-col-title-input {
    flex: 1;
    min-width: 0;
    padding: 2px 6px;
    border: 1px solid rgba(255,255,255,0.3);
    border-radius: 4px;
    background: rgba(255,255,255,0.1);
    color: rgba(255,255,255,0.9);
    font-size: 15px;
    font-weight: 600;
    outline: none;
    font-family: inherit;
  }
  .grupo-nombre-input:focus, .kanban-col-title-input:focus { border-color: rgba(255,255,255,0.6); background: rgba(255,255,255,0.15); }
  .kanban-col-title-input { font-size: 14px; }

  .kanban-column-body {
    flex: 1;
    overflow-y: auto;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .kanban-column-body .cliente-card {
    padding: 10px 12px;
    gap: 8px;
    border-radius: 8px;
    background: rgba(255,255,255,0.04);
  }
  .kanban-column-body .cliente-card:hover { background: rgba(255,255,255,0.08); }
  .kanban-column-body .cliente-nombre { font-size: 15px; }
  .kanban-column-body .cliente-dir { font-size: 12px; }
  .kanban-column-body .cliente-order { width: 22px; height: 22px; min-width: 22px; font-size: 11px; }
  .kanban-column-body .cliente-drag { font-size: 16px; }
  .kanban-column-body .factura-chip { font-size: 11px; padding: 4px 8px; cursor: pointer; }
  .kanban-column-body .factura-num { font-size: 11px; }
  .kanban-column-body .cliente-remove { opacity: 0; }
  .kanban-column-body .cliente-card:hover .cliente-remove { opacity: 1; }
</style>
