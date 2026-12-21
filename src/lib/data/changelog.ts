export const CHANGELOG: Record<string, string> = {
  '2.6.9': `Seguimiento en vivo: nueva pantalla "Entregas en curso" (desde Panel) con mapa de los viajes activos, recorrido del conductor, paradas pendientes/entregadas, próxima entrega con tiempo y distancia estimados, aviso de señal y botón para finalizar el viaje. Se actualiza sola cada pocos segundos.
Estadísticas: renovada con titulares y tarjetas comparativas, gráficos animados (barras, líneas, dona) y tablas exactas plegables en cada sección; filtros de período y por pestaña en Ventas, Entregas, Formas de pago, Demanda y Ciclo de compra, con soporte de tema claro/oscuro.
Entregas y demanda: nuevo tipo de pedido "Tapacanto" separado de "Otros".
Precios: al cambiar el tipo de producto (pintura, tapacanto, sin tela, etc.) se descartan los restos del tipo anterior en la descripción sugerida y se conserva solo el prefijo propio.`,
  '2.6.8': `Asistente interno: más lectura de todo el sistema — nuevos datasets para recordatorios, papelera de tareas, imágenes de tareas, alias y fusiones de productos, clientes sin geocodificar, pendientes de cluster del mapa, estaciones de impresión, estado del dólar y actualización de la app; filtros con listas (IN) y operadores (eq, ne, contains, gt, gte, lt, lte).
Asistente interno: nueva tool leer_prospecto para leer el contenido de las planillas Excel del mini-drive (Archivos).
Asistente interno: nuevas tools de estadísticas que reutilizan los mismos cálculos de la pantalla — ventas y recurrencia, tiempos de entrega, formas de pago, pronóstico de demanda a 12 semanas y ciclo de compra de clientes.
Precios: cálculo por perímetro con referencia exacta cuando existe la misma medida, estimaciones configurables y explicación de reglas más clara.`,
  '2.6.7': `Panel: el visor de imágenes de tareas ya carga siempre — al cerrar o cambiar de imagen ya no se liberan las URLs cacheadas que usan las miniaturas, así que la segunda apertura y siguientes se ven igual que la primera.
Estadísticas · Ciclo de compra: los clientes con una sola compra quedan en "Única compra" sin ciclo; el ciclo típico se calcula recién desde la segunda compra (los de única compra ya no se mezclan en por vencer/vencidos con el ciclo global).
Estadísticas · Ciclo de compra: detección de posibles clientes duplicados por mismo teléfono o nombre parecido; botón ❓ en cada cliente que abre la factura en vista estática de solo lectura junto a los candidatos, con buscador para encontrar otro cliente, opción de fusionar conservando el nombre elegido o marcar "No es duplicado"; filtros "Números iguales" y "Nombres parecidos".
Kanban: arrastre de tarjetas con pointer events y copia flotante (tilt, pila y columna destino resaltada), FLIP al soltar, selección múltiple y "En espera" colapsable.
Rendimiento: animaciones de modales más livianas (sin blur animado) y sin clonar modales pesados con canvas o listas grandes.`,
  '2.6.6': `PDF de presupuestos: con más de 10 ítems las filas se reparten en mitades de 6 en vez de 7 — el Saldo ya no queda tapado por la línea de corte cuando la factura tiene muchos ítems.`,
  '2.6.5': `Estadísticas: nueva pestaña Demanda — pronóstico Holt-Winters (elegido por backtest) de pedidos y unidades por semana para las próximas 12 semanas, con banda de confianza, unidades por tipo de pedido y top 10 de productos que más se van a mover, con explicación metodológica (botón ⓘ).
Estadísticas: nueva pestaña Ciclo de compra — ciclo típico de cada cliente (mediana de sus intervalos entre compras), estado al día / por vencer / vencido según días desde la última compra, segmentos de clientes, evolución del intervalo típico y buscador con filtro por estado.
Panel: recordatorios ocultos tras el toggle de campana en la tarjeta de tareas, separados de la lista principal; desde el modal de tarea se puede pasar a recordatorio y viceversa (el recordatorio no se puede fijar), y la papelera los distingue al restaurarlos.
Panel: animación al tildar una tarea — el texto se tacha progresivamente (también con varias líneas y en respuestas) y la tarjeta se desliza hasta la zona de hechas; al destildar vuelve animada a pendientes.
Velocidad: tildar tareas, tildar ítems del Kanban y mover tarjetas ya no recargan la pantalla completa — se aplican al instante y se guardan en segundo plano, con reintento automático si falla la conexión (nada se pierde si se cierra la app en el medio). El Panel y el Mapa recuerdan lo ya cargado al volver a entrar, y las imágenes de tareas ya no se re-descargan en cada recarga.
Facturación: solo "Promo 2 x 1" se acepta sin preguntar; cualquier otra promo (ej. 10 x 5) frena el guardado con una confirmación que muestra cuántos bastidores se producirán (N por unidad x cantidad). Molduras: la medida real del bastidor en una promo ya no se descarta por ser chica (10x10 se lee bien).`,
  '2.6.4': `Listas de precios: las imágenes vuelven a mostrarse. El panel se recargaba en bucle y revocaba la imagen antes de que se dibujara, así que aparecía el ícono de imagen rota. Ese bucle además descargaba las listas sin parar y ralentizaba el resto de la app; ahora carga una sola vez y libera la memoria al cerrar.`,
  '2.6.3': `Listas de precios: las imágenes vuelven a cargar cuando el backend devuelve/usa URLs externas (Supabase Storage); el token de la app solo se envía a endpoints de la API, evitando 400/401 al precargar las imágenes.`,
  '2.6.2': `Facturación: el campo Taller tiene un botón para elegir entre todas sus direcciones conocidas, guardar la dirección actual y borrar direcciones guardadas del taller con confirmación; al elegir un taller ya no se fuerza una sola dirección.
Facturación: las promos "N x M" ya no se invierten al ordenar medidas — "Promo 23 x 1" se conserva tal cual y el bastidor sigue ordenándose menor x mayor.
Conexión: todas las llamadas a la API y las imágenes (listas de precios, tareas y comprobantes) viajan con el token de la estación; la URL de la API se puede cambiar con VITE_API_URL.
Impresión remota: estaciones y trabajos usan el mismo token de autenticación.`,
  '2.6.1': `Productos: fusionar duplicados (por ejemplo Costura/Costuras) eligiendo el producto que queda, con precio y stock finales. Las ventas históricas se agrupan en estadísticas mediante alias, sin modificar facturas, y la fusión se puede deshacer desde el historial.
Estadísticas: los descuentos, las líneas negativas y las notas con cantidad 0 ya no se cuentan como productos ni como unidades vendidas; los totales en $ siguen siendo netos.
Molduras: reglas de palabras clave unificadas para que pantalla, modal, PDF del Kanban e impresión remota detecten las mismas molduras y materiales.
Direcciones: búsqueda centralizada en Nominatim con caché, límite de una consulta por segundo, cancelación de búsquedas anteriores y mejor normalización de calles, alturas y abreviaturas.`,
  '2.6.0': `Asistente interno (Ctrl+J): chat con herramientas reales para consultar y modificar clientes, facturas, pagos, gastos y tareas, con memoria, pendientes y deshacer. El historial y la API key se guardan en la nube y se comparten entre estaciones; la clave no viaja a las PCs.
Pagos: nueva pantalla con historial completo, filtros por texto, método, destino y fechas, orden por fecha o monto y resumen por método. Acceso directo desde la Ficha Semanal.
Estadísticas: nueva pestaña "Formas de pago" (12/24 meses o todo) con totales por método, promedio, clientes y método preferido por cliente.
Molduras: medidas con grosor (160x150x4), Tapacanto con la medida en su columna y el color en el tipo, ítems sin cantidad en una fila completa y detalle de cortes más limpio.
Precios: las sugerencias de productos priorizan la lista de precios de referencia.
Direcciones: búsqueda de Nominatim más precisa (número antes que calle), sin duplicados y con mejor limpieza de piso/depto.
Panel: edición de tareas y respuestas en modales con confirmación de borrado; reordenar guarda una sola posición.`,
  '2.5.2': `Accesibilidad: el zoom de la interfaz ahora es real (escala todo: textos, tablas, iconos e imágenes) con botones A− / A+ en la barra superior, atajos Ctrl +, Ctrl − y Ctrl 0, y Ctrl + rueda. Llega hasta 150%.
Accesibilidad: nueva Lupa. Se activa en la barra, mantenés apretado el clic izquierdo y la pantalla se amplía sobre lo que estás mirando; al soltar vuelve sola. Esc para salir.`,
  '2.5.1': `Facturación: la búsqueda de direcciones trae hasta 5 resultados de Maps, separados de las direcciones guardadas, con "Buscando…", aviso de "no encontrada" y descarte de respuestas viejas si seguís tipeando.
Proveedores: al cargar compras y pagos elegís el medio (Transferencia / Efectivo) y cada movimiento muestra el saldo paso a paso.
Estimación: la regla de corte ya no aparece en bastidores por la palabra "tela" (coincidencia estricta) y un tope 0 dejó de mandar todo a "primero".
Molduras: en pedidos solo varilla se ocultan las columnas Larguero/Travesaño en pantalla y PDF.
Gastos: los modales de edición y eliminación se cierran con Escape.
Windows: scripts tauri:dev y tauri:build con entorno MSVC.`,
  '2.5.0': `Estimación oversize y cortes: nuevo modal "Estimación" en el menú (métodos perímetro / m2 / lineal mayor, k-vecinos, margen, redondeo, mínimo, desperdicio, tope y recargo oversize), con explicación paso a paso y sugerencias integradas en Facturación.
Panel: tareas reordenables con drag & drop (SortableJS), orden manual vs automático por fecha, con persistencia de posición.
Estadísticas: nueva pestaña "Entregas" con tiempos creación→entrega (promedio, mediana, p90, ≤7/≤15/>30 días), histograma, evolución mensual, por producto y por tipo de pedido (entelado, sin tela, pintura, rollo, otros) con subgrupos movibles.
Precios de referencia: eliminar fila individual o todos (doble confirmación).
Mapa: editar dirección del cliente desde el popup, con prueba de geocodificación y formato corto estandarizado.
FODA: menú por ítem (Editar/Eliminar) con modal de edición.
Kanban: badge verde "ENTREGADO".
Impresión múltiple: ya no cierra el modal si cancelás la confirmación de reimpresión.`,
  '2.4.1': `Revisión de saldos: en la Ficha Semanal, las facturas entregadas con saldo parcial o pendiente se pueden enviar a revisión con un check.
Panel: botón "Revisión" en la tarjeta de Actividad — lista los saldos en revisión con pago rápido en Efectivo, Otro medio (modal de pago) o No pagado (vuelve a la ficha).
Ficha Semanal: la fecha junto a LISTO ahora es la fecha real de entrega.
Backend: la factura sale de revisión sola al registrar cualquier pago.`,
  '2.4.0': `Fórmula de molduras configurable: editor con preview en vivo, reglas de largueros y filas editables, offsets y grosor, historial de versiones con restaurar y volver a por defecto. Se comparte entre equipos (backend) con caché local.
Ordenar medidas ahora deja "menor x mayor" (antes "mayor x menor"), al pegar o salir del campo.
Purga de presupuestos no confirmados: pasa de 15 a 30 días antes de archivarse.
Papelera: pestañas Todos / No Confirmados, búsqueda por número o cliente, y columnas Estado y "Eliminado el".
Tareas: edición inline de tareas y de comentarios; los comentarios aceptan imágenes pegadas, arrastradas o adjuntadas.
Facturación: la entrega "Retiro y Envio" se imprime correctamente en presupuestos.`,
  '2.3.81': `Nuevo menú de navegación: todas las secciones en un solo menú, con iconos y descripción.
Facturación: botón "No confirmado" al guardar, para que la factura nueva caiga directo en No Confirmado del Kanban.
Facturación: el teléfono autocompleta y busca por nombre o número; elige el cliente solo.
Facturación: arreglo en "Ordenar medidas" — ahora sí se aplica al salir del campo o al guardar con F1 (antes solo ordenaba la pantalla y se guardaba sin ordenar).
Facturación: arreglo en el catálogo de productos — "bastidor 100x50" ya no crea un producto duplicado del que estaba guardado como "50x100".
Facturación: se factura la dirección cuando faltan coordenadas, no solo cuando cambia.
Facturación: los presupuestos con entrega "Retira" imprimen "Entrega: Retira" en vez de "Envio".
Configuración: nueva opción "Molduras V2" — consolida varillas iguales de bastidores sin larguero ni travesaño (2×45 + 2×45 → 4×45).
Mapa: botón "Ubicar todas" para geocodificar en lote las direcciones pendientes, con progreso. Usa la dirección por defecto del cliente si la factura no tiene domicilio, y estandariza al formato corto (calle, barrio, CABA) al corregir.
Proveedores: los movimientos se cargan al abrir el proveedor, no todos al arrancar — la lista inicial abre mucho más rápido.
PDF: los rangos de fecha de entrega usan el día abreviado (Lun 14 - Vie 18).`,
  '2.3.80': `FODA: ahora imprime como facturas y molduras — genera el PDF y lo envía a la impresora (botón Imprimir) o lo abre en el visor (botón Abrir PDF).
Mapa: se quita el selector de estilos del mapa; siempre OpenStreetMap.`,
  '2.3.79': `Estadísticas: nueva sección "Recurrencia de clientes" (6/12/24 meses o toda la historia, conteo por ocasiones o facturas): tasa de recurrencia, distribución por compras, nuevos vs recuperados, intervalo promedio, top 10 recurrentes y clientes de alta frecuencia + interpretación. Nueva tarjeta KPI de Clientes.
Ficha semanal: filas animadas (se desactivan con muchas filas) y pago/entrega se reflejan al instante, con recarga en segundo plano.
Reglas de precio: redondeo con modo Cercano/Arriba y múltiplo aparte, visible en cada regla.
Facturación: eliminar direcciones guardadas del cliente desde el desplegable (con confirmación) y cierre al hacer click afuera.
FODA: modal más ancho y cuadrantes en columnas cuando hay muchos ítems; se ven todos sin cortarse.
Nuevo modal de confirmación reutilizable.`,
  '2.3.78': `Facturación: sugerencias de precio canonicalizan alias y abreviaturas (pi→Pintura, ta→Tapacanto, sin→Sin Tela) sin duplicar texto
Molduras: umbrales de largueros generalizados (75-84 especial, 85-129=1, 130-189=2, ≥190=3) + botón para limpiar correcciones redundantes`,
  '2.3.77': `Notas: nueva pestana Archivos, mini-drive de excels de prospectos (subir, ver, descargar) con links clicables a web e Instagram
Nuevo analisis FODA en Panel
PDF: se quita el guion cuando no hay fecha de entrega`,
  '2.3.76': `Facturas PDF: nueva seccion de entrega con fecha destacada y sin relleno gris
Configuracion: nuevo template "Original test", igual al Original pero mostrando solo la fecha de entrega en gris medio
PDF: la fecha de entrega ahora entiende rangos y muestra el dia de la semana de forma mas clara
, Agregado nuevo opcion de copiar ruta en mapas luego de trazar la ruta, 
Arreglado bugs y agregado 2 opciones para eliminar de Ordenes de Produccion Materiales o Articulos completos, 
Nuevo boton, seleccionar factura: agrega facturas para imprimir multiples a la vez desde el historial`,
  '2.3.75': `⚙️ Molduras: nuevo "Sin materiales" configurable (ej. tapiz, corte de tela) — ya no genera Varilla/Larguero/Travesaño aunque traiga A x B
🧾 Facturas PDF: se elimina la copia gris duplicada, ahora 2 facturas por hoja A4 y facturas largas en hoja completa
📍 Panel: muestra domicilio/piso de la primera factura y avisa +N direcciones si el cliente tiene varias
🧹 Limpieza "No moldura": ahora muestra nombre/medida sin repetir texto ni resucitar materiales por correcciones`,
  '2.3.74': `🧹 Presupuestos sin confirmar se archivan solos a los 15 días
📌 Tareas con chincheta y respuestas con fotos
🧩 Fusionar clientes más seguro, sin duplicar direcciones
📐 Molduras más prolijas y precios sugeridos más precisos`,
  '2.3.73': `○ Círculos en molduras: productos con "círculo/circulo/circular" (con/sin tilde, plural) ahora entran a molduras y al PDF como producto a hacer, sin varilla/larguero/travesaño — solo fila resumen Ø30
• Promos en molduras: si la descripción trae "Promo N x M" (ej. 4 x 3, 10 x 8), N se usa como cantidad de bastidores por unidad y se multiplica por cantidad del item (2 promos 4x3 = 8 bastidores) — busca la medida real del bastidor en cualquier token de la descripción
• Fix: promo ya no duplica "PROMO 4X3 · PROMO 4X3 ..." en tarjeta/PDF, ahora "PROMO 4X3 · LIENZO PROFESIONAL"`,
  '2.3.72': `☀️ Modo oscuro ahora en la barra superior, más a mano
🔍 Zoom se puede probar y cancelar sin guardar — al cerrar vuelve como estaba
👥 Buscar cliente ahora encuentra mejor por nombre (prioridad al nombre exacto)
📄 Facturación: arrastrá una fila para duplicarla en varias, con vista previa y desplazamiento automático
➕ Agregá una fila vacía donde quieras con el botón + o Shift+Enter
💰 Costo de envío y totales más confiables
📋 Panel: tocá la flecha de una factura para ver sus productos sin abrir Facturación
✂️ Molduras: detalle "Tajos: N" más claro`,
  '2.3.71': `• Molduras: "Tajos:N" en azul en lugar de flecha/vacío (referencia varilla), quitado Larga/Corta bajo medida — PDF y cards
• PanelControl: lista tareas ordenable recientes arriba/abajo con botón 2 flechas (estética papelera), tachadas siempre al fondo — aplica a papelera, orden backend por antigüedad
• Historial Facturación: filtro "No Confirmadas" ve todas (fetch server ?estado_kanban con with_items:false), chip naranja con contador, combinado con búsqueda
• Backend: GET /invoices filtra por estado_kanban, GET /tasks ordena por done/antigüedad
• Updater: check automático al abrir la app con botón flotante abajo-derecha (versión/notes, "Más tarde" recuerda)
• Fix release: carrera local vs CI corregida (workflow_dispatch), v2.3.7 re-firmado
  `,
  '2.3.7': `• Facturación: botón Buscar en Maps abre Google Maps en ventana hija dockeada a la derecha, vacío abre Maps genérico
  Ventana hija reutilizable (componente BuscarLugar) — precarga la búsqueda del domicilio
  Fix: vacío ya no busca "Buscar en Maps"
  `,
  '2.3.6': `• Molduras: detalle de cortes por varilla (larga/corta) en cards, PDF y modal de detalle
  PDF y cards: varilla larga muestra larguero, varilla corta muestra travesaño con flecha ➡
  Corregida la asociación larguero/travesaño según dónde se incrustan en las varillas
  Kanban: detección de inconsistencias entre estado de entrega y columna kanban con banner de aviso
  Ficha Semanal: sincroniza estado kanban al marcar entrega
`,
  '2.3.5': `• Molduras PDF: layout A4 en 2 columnas con la altura real de cada tarjeta y margenes correctos (sin doble margen)
  Reordenamiento de molduras con previsualizacion por altura medida
  Facturacion: nueva gestion de talleres (guardar/editar/eliminar) y autocompletar taller a direccion
  Items de retirar ya no se muestran como costo en facturas y presupuestos PDF
  Kanban: urgencia y filtros por fecha de entrega final
  Corregido el nombre de la regla en las sugerencias de precio
`,
  '2.3.4': `• PDF de molduras: paginado en 2 columnas por hoja A4 con altura real de cada tarjeta
  - Ya no se cortan tarjetas entre paginas: se acomodan por altura medida
  - Cabeceras alternadas (caja a izquierda/derecha) para marcar las columnas
  Corregido el guardado de items en el Kanban de proceso (recarga la lista)
  Panel de control: aviso de viajes bajo el minimo como icono en la cabecera
  Mas sugerencias de precio al facturar (8) y coincidencias exactas primero
`,
  '2.3.3': `• Modulo de Gastos completo
  - Proveedores: carpetas, timeline con filtros (Todo/Financiero/Stock), movimientos de compra/pago/stock y deuda
  - Gastos con categorias, edicion y pagos divididos (transferencia/efectivo)
  - Sueldos: empleados, pagos y asistencia diaria
  - Gasto Rapido con entrada por texto natural
  - Dashboard de gastos con totales y filtros por fecha
  Corregido el orden del timeline de proveedores y de las listas de gastos por fecha (soporta fechas YYYY-MM-DD y DD/MM/YYYY)
`,
  '2.3.2': `• Panel de control: lee siempre los mismos datos que el mapa
  - Los grupos de viaje son los mismos en mapa y panel
  - Ya no aparecen facturas entregadas en el panel
  - El panel se actualiza solo cada 60 segundos
  - Doble clic sobre un cliente de entregas pendientes abre su factura en Facturación
  Mapas: ya no recalcula el plan al abrir (solo con facturas nuevas) y detecta direcciones nuevas de forma correcta
  Corregido el conteo de entregas pendientes en el panel
`,
  '2.2.14': `• Gastos agregados, nuevo panel de comprobantes y automatizacion por whatsapp
  Desde el Kanban de proceso se puede eliminar items que no deben ir a moldura tachandolos
  Conexion con whatsapp de comprobantes para enviar presupuestos y facturas, de gastos y de asistencia
  revisar el panel de asistencia, Gastos, categorias, etc. para ver las nuevas funcionalidades.
`,
}
