// Lectura de tokens del tema para los canvas de Chart.js.
// Los canvas no entienden variables CSS, así que resolvemos los colores reales.

export function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function reducedMotion(): boolean {
  if (typeof document === 'undefined') return true;
  if (document.documentElement.hasAttribute('data-reduce')) return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function withAlpha(color: string, alpha: number): string {
  const c = color.trim();
  if (c.startsWith('#')) {
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map((x) => x + x).join('');
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return color;
}

export const CHART_FONT = "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif";

export interface ChartTheme {
  accent: string;
  accentHover: string;
  warning: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  borderLight: string;
  card: string;
  grid: string;
}

export function chartTheme(): ChartTheme {
  const card = cssVar('--bg-card', '#ffffff');
  const border = cssVar('--border', '#d0d3d9');
  const borderLight = cssVar('--border-light', '#e6e8ec');
  return {
    accent: cssVar('--accent', '#2563eb'),
    accentHover: cssVar('--accent-hover', '#1d4ed8'),
    warning: cssVar('--warning', '#d97706'),
    textPrimary: cssVar('--text-primary', '#1a1d23'),
    textSecondary: cssVar('--text-secondary', '#4b5563'),
    textMuted: cssVar('--text-muted', '#6b7280'),
    border,
    borderLight,
    card,
    grid: borderLight,
  };
}

export function tooltipStyle(t: ChartTheme) {
  return {
    backgroundColor: t.card,
    titleColor: t.textMuted,
    bodyColor: t.textPrimary,
    borderColor: t.border,
    borderWidth: 1,
    padding: 10,
    cornerRadius: 9,
    caretSize: 5,
    displayColors: false,
    titleFont: { family: CHART_FONT, size: 11, weight: 600 as const },
    bodyFont: { family: CHART_FONT, size: 13, weight: 700 as const },
    bodySpacing: 4,
  };
}
