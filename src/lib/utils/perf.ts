/** Medición liviana: activar con localStorage 'gal_perf' = '1'. */
export function perfEnabled(): boolean {
  try {
    return localStorage.getItem('gal_perf') === '1';
  } catch {
    return false;
  }
}

export function perfMark(label: string, start: number): void {
  if (!perfEnabled()) return;
  console.debug(`[perf] ${label}: ${Math.round(performance.now() - start)}ms`);
}
