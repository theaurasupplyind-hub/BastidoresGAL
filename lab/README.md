# GAL Motion Lab

Sandbox aislado para definir el movimiento de la app antes de tocar componentes reales.

- **No entra al build** de Tauri: Vite compila solo el `index.html` de la raíz.
- **No entra a `npm run check`**: `tsconfig.app.json` solo incluye `src/**/*`.
- Reutiliza los `node_modules` del proyecto (no hace falta otro `npm install`).

## Correr

```bash
npm run lab
```

Abre `http://localhost:5176`.

## Escenas

| Escena | Qué prueba |
| --- | --- |
| **Estadísticas** | Prototipo de la pantalla de estadísticas: titular grande + resumen gráfico + tablas exactas plegadas. 5 pestañas (Ventas, Entregas, Formas de pago, Demanda, Ciclo), filtros globales de fecha (presets + rango personalizado) y filtros propios por pestaña que recalculan KPIs, gráficos y tablas. Datos simulados y deterministas; contadores, sparklines, donas, barras y Chart.js animados, con `prefers-reduced-motion` y el toggle “Reducir movimiento” del lab. |
| **Modales** | Entrada/salida del modal canónico, 3 tamaños, cierre por ✕ / backdrop / Esc, autoplay para juzgar el ritmo. Es el prototipo de `src/lib/components/Modal.svelte`. |
| **Morph** | Copia del modal de stepbro tasks: el modal vuela desde el botón con scale, blur, opacidad y radio; al cerrar vuelve al origen o colapsa en una píldora. Usa el mismo contenido de “Nueva factura”. Defaults de la v2: 500 ms, blur 9 px, backdrop 260 ms. |
| **Kanban** | Copia fiel del Kanban real (`Kanban.svelte`): columnas Pedidos / En Proceso / Listo / Entregados / En espera, tarjetas de factura con cliente, domicilio, badges de entrega/urgencia, items y número. Multifunción: click para seleccionar, selección múltiple, arrastre del grupo con pila + tilt + FLIP de 620 ms, flechas ‹ › para mover la selección y “En espera” colapsable. Selector de **cantidades al multiseleccionar**: Actual, X / Y, Burbuja y Barra flotante. |
| **Tacto** | `:active` con `scale()`, hover, foco de inputs, filas y segmented control. |
| **Shared element** | Miniatura → lightbox con View Transitions, con toggle para comparar contra el fade actual. Es el prototipo de la Fase 2. |

## Panel de tuning

Escribe variables CSS sobre `documentElement` en vivo:

- `--motion-base` (entrada), `--exit-dur` (salida), `--overlay-dur` (fade del fondo).
- `--modal-lift`, `--modal-scale`, `--ease-out`.
- `--press-scale`.
- `--morph-dur`, `--morph-backdrop` (morph de stepbro).
- `--kanban-tilt` (drag del board).
- Cámara lenta 4× (`--lab-scale`) y reducción de movimiento simulada.

El botón **Copiar CSS de la spec** devuelve el bloque con los valores actuales.

## Spec elegida (v2)

Personalidad: **sobria y rápida**.

```
entrada        160 ms   cubic-bezier(.4, 0, .2, 1)   // standard
salida         120 ms   ease-in
overlay        140 ms
lift           0.36 rem
scale inicial  0.984
press          0.96 en 90 ms
morph          500 ms   blur 0 px en la app (9 px en el lab)   backdrop 260 ms
kanban FLIP    620 ms   tilt 6°    scale(1 + lift*.03)
```

Salir más rápido que entrar es intencional: da sensación de respuesta. El morph de stepbro se
acortó de ~900 ms a 500 ms y el blur de 16–32 px a 9 px en el lab. **En la app quedó en 0 px** por
rendimiento (el blur animado era el costo GPU más alto).

## Referencia stepbro tasks (medida en vivo)

La app usa Vue 3 + Material Web + GSAP (`Flip`, `CustomEase`, `ScrollTrigger`).

| Pieza | Valor observado |
| --- | --- |
| Ease base | `flowSoft` = `cubic-bezier(.25, .1, .25, 1)` |
| Entrada por defecto | `0.5 s`, stagger `0.05 s`, `y: 20px`, `blur: 16px`, `scale: .9` |
| Presets | fast `.5/.25`, normal `.7/.35`, slow `1.05/.5`, slower `1.6/.75` |
| Nav | fondo `.25 s`; radio `.3 s cubic-bezier(.38,.49,0,2)`; transform `.5 s cubic-bezier(.38,.49,0,1.2)` |
| Modal | morph ~`0.9 s`; backdrop `.5 s` con `linear()`; cierre a píldora con radio `400px`, blur `32px` |
| Kanban | FLIP `.62 s` con ease `layoutReflow`; drag con `rotate(tilt)` y `scale(1 + lift*0.03)` |
| Shared elements | `data-shared-item`, ghost clones fijos, `Flip.getState` + `Flip.from` con `scale: true/false` |

El **Morph** del lab reproduce el vuelo desde el origen con WAAPI (sin GSAP): mide el rect del
origen y del modal, anima `translate + scale(sx, sy) + blur + radius`, y al cerrar invierte el
camino. El backdrop usa el `linear()` muestreado de la app.

El **Kanban** reproduce el drag con pointer events (sin SortableJS) sobre las tarjetas reales de
`Kanban.svelte`: selección múltiple (multifunción), clon flotante en pila, tilt según el
desplazamiento, lift progresivo, columna destino resaltada y FLIP de todas las cartas al soltar.
El orden dentro de cada columna respeta la app: Pedidos por fecha (no confirmadas al final),
Entregados por `entregado_at` descendente, el resto por fecha; `En espera` solo acepta desde
Listo/Entregados.

### Cantidades al multiseleccionar (Kanban)

- **Actual**: check ✓ en las tarjetas, contadores totales por columna y pie clásico.
- **X / Y**: la cabecera de cada columna con selección muestra `seleccionadas/total` (ej. `2/4`); el check de la tarjeta pasa a ser el número de orden (1, 2, 3); el pie muestra chips con el desglose por columna.
- **Burbuja**: cabecera con círculo de color + total; check ✓ en las tarjetas (sin número de orden); pie con burbuja grande del total + chips; al arrastrar, la burbuja de cantidad queda centrada sobre la tarjeta.
- **Barra flotante**: punto de color + X/Y en la cabecera; barra fija abajo con burbuja de total, chips y deseleccionar; la pila al arrastrar muestra `N → Columna destino`.

## Cómo se promueve a la app

1. Tokens → `src/theme.css`.
2. Lógica de `ModalLab.svelte` (visible + closing + keyframes) → `src/lib/components/Modal.svelte`, manteniendo la API actual (`open`, `title`, `size`, `onclose`, `children`, `footer`).
3. `shared.ts` → `src/lib/motion/shared.ts`.
4. Los modales con `.overlay` propio y los montados desde el padre necesitan normalización aparte.

## Limitaciones / gotchas

- **Un solo motor**: Tauri en Windows usa WebView2 (Chromium). Acá se verificó runtime **158**, así que `document.startViewTransition` está disponible. El lab igual hace feature-detect.
- **Una View Transition a la vez**: el helper usa un flag `busy`; si ya hay una corriendo, actualiza sin animar.
- **`view-transition-name` es único por snapshot**: el origen sigue en el DOM detrás del modal, así que el helper le libera el nombre dentro del callback, después de la foto vieja.
- **No hay animación de salida en el modo "sin VT"**: es el comportamiento actual de la app, útil para comparar.
- **El modal real no se monta condicionalmente desde el padre**: para animar la salida el componente tiene que seguir montado y recibir `open=false`.
- Respetar `prefers-reduced-motion` con la opción de simulación del panel.

## Escena Estadísticas (prototipo)

Archivos: `lab/src/scenes/StatsScene.svelte`, `lab/src/lib/stats/*`.

- **Nivel 0 · titular**: `HeroPanel` con número grande (`AnimatedNumber`), comparación contra el período anterior (`TrendPill`) y un visual (sparkline o dona).
- **Nivel 1 · resumen**: 4 `StatCard` máximo + gráficos: `BarChart`/`LineChart` (Chart.js, tema claro/oscuro reactivo), `BarList`, `DonutRing`, `Sparkline`.
- **Nivel 2 · exacto y opcional**: cada tarjeta (`SectionPanel`) tiene un botón **+** minimalista al lado de su gráfico/lista; al pulsarlo se expande (y se cierra con **×**) la tabla exacta debajo del mismo gráfico, sin salir de la tarjeta. Respeta `aria-expanded`, `aria-controls` e `inert` cuando está cerrado, y las tablas siguen los filtros activos.
- **Filtros**: rango global (7d / 30d / 90d / 12m / Todo / fechas custom) + filtros por pestaña (agrupación de ventas, búsqueda/mínimo/orden en entregas, búsqueda/orden en pagos, ventana/búsqueda en demanda, búsqueda/estado en ciclo). Todo se recalcula desde `compute.ts`.
- **Demanda**: titular accionable (qué semana conviene producir más, qué productos priorizar y qué semanas frenar), tarjetas de semanas fuertes/flojas, **curva de demanda** de pedidos (histórico + pronóstico), **Unidades por tipo de pedido** y **Productos que más se van a mover (top 10)** como gráficos multivariados (`MultiLineChart`) con historia sólida + pronóstico punteado, leyenda interactiva para mostrar/ocultar series y tabla exacta en el `+`; además el **plan de producción semanal** en barras coloreadas por acción (verde producir más / azul normal / rojo no conviene), listas de semanas para empujar o frenar, productos a priorizar y mix por tipo. La ventana de historia (6/12/24 meses) termina en la fecha de corte (`Hasta`); el plan no depende de que el rango visible sea corto.
- **Datos**: `data.ts` genera ~1.900 facturas en 2 años con estacionalidad, entregas y pagos; semilla fija.
- **Para promover a la app**: reemplazar `data.ts`/`compute.ts` por los utils reales (`facturas.ts`, `pagos.ts`, `demanda.ts`, `cicloCompra.ts`), mover `src/lib/stats/*` a `src/lib/components/stats/` y `stats.css` a estilos del tema. `BarChart` resuelve colores CSS (`var(--st-teal)`) leyendo el token sobre el canvas; los canvas no aceptan variables CSS directas.

## Estado

- [x] Modales
- [x] Morph desde el origen (stepbro)
- [x] Kanban drag + FLIP (stepbro)
- [x] Tacto
- [x] Shared element (prototipo)
- [x] Estadísticas (prototipo visual + filtros)
- [ ] Toast / tabs / nav
