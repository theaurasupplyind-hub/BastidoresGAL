<script lang="ts">
  import { onMount } from 'svelte';

  interface Props {
    value: number;
    format: (n: number) => string;
    duration?: number;
    delay?: number;
    class?: string;
  }

  let { value, format, duration = 700, delay = 0, class: cls = '' }: Props = $props();

  let display = $state(0);
  let current = 0; // valor actual sin reactividad (para no re-disparar el $effect)
  let raf = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastValue = NaN;
  let mounted = false;

  function reducido(): boolean {
    if (typeof window === 'undefined') return true;
    if (document.documentElement.hasAttribute('data-reduce')) return true;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  }

  function escala(): number {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--lab-scale');
    const n = parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function animarHacia(target: number, from: number, espera = 0) {
    cancelAnimationFrame(raf);
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (reducido() || duration <= 0) {
      current = target;
      display = target;
      return;
    }
    const ms = Math.max(1, duration * escala());
    const arrancar = () => {
      const t0 = performance.now();
      const paso = (now: number) => {
        const t = Math.min(1, (now - t0) / ms);
        const eased = 1 - Math.pow(1 - t, 4);
        current = from + (target - from) * eased;
        display = current;
        if (t < 1) raf = requestAnimationFrame(paso);
        else {
          current = target;
          display = target;
        }
      };
      raf = requestAnimationFrame(paso);
    };
    if (espera > 0) timer = setTimeout(arrancar, espera * escala());
    else arrancar();
  }

  onMount(() => {
    mounted = true;
    lastValue = value;
    if (reducido()) {
      current = value;
      display = value;
    } else {
      current = 0;
      display = 0;
      animarHacia(value, 0, Math.max(0, delay));
    }
    return () => {
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  });

  $effect(() => {
    const v = value;
    if (!mounted || v === lastValue) return;
    lastValue = v;
    const from = current;
    animarHacia(v, from, 0);
  });
</script>

<span class="anim-num {cls}" aria-label={format(value)}>
  <span aria-hidden="true">{format(display)}</span>
</span>

<style>
  .anim-num {
    display: inline-block;
    font-variant-numeric: tabular-nums;
    font-feature-settings: 'tnum' 1;
    white-space: nowrap;
  }
</style>
