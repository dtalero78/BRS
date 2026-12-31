/**
 * Gráficas y tablas de los informes PDF (PDFKit).
 *
 * Todas son planas, miden sus textos antes de dibujar (ningún nombre se corta
 * ni se monta sobre la fila siguiente) y dejan doc.y debajo de lo dibujado.
 * Los colores de nivel solo se usan para niveles; un conteo va en azul-turquesa.
 */
const T = require('./pdf-theme');
const { COLORS, FONT } = T;

const RISK_COLORS = {
  sin_riesgo: '#029967',
  riesgo_bajo: '#8fcf9a',
  riesgo_medio: '#f2c744',
  riesgo_alto: '#e97f2e',
  riesgo_muy_alto: '#c8323f',
  no_calculable: '#a9b5c2' // gris neutro: dimension sin el minimo de items (Manual Paso 2)
};

// Orden de los niveles de riesgo para series/columnas de distribucion.
// no_calculable NO es un nivel de riesgo: no entra en las graficas de distribucion,
// se reporta como "No Calculable" en las vistas individuales.
const RISK_ORDER = ['sin_riesgo', 'riesgo_bajo', 'riesgo_medio', 'riesgo_alto', 'riesgo_muy_alto'];

const RISK_LABELS = {
  sin_riesgo: 'Sin Riesgo',
  riesgo_bajo: 'Riesgo Bajo',
  riesgo_medio: 'Riesgo Medio',
  riesgo_alto: 'Riesgo Alto',
  riesgo_muy_alto: 'Riesgo Muy Alto',
  no_calculable: 'No Calculable'
};

// SOFI-SM (fatiga laboral): 4 niveles de los autores. Se reutilizan los tonos
// de la escala de riesgo para que el lector no aprenda una paleta nueva:
// aceptable = sin riesgo, inadecuado = medio, inadecuado II = alto,
// inaceptable = muy alto.
const SOFI_ORDER = ['aceptable', 'inadecuado', 'inadecuado_ii', 'inaceptable'];
const SOFI_COLORS = {
  aceptable: RISK_COLORS.sin_riesgo,
  inadecuado: RISK_COLORS.riesgo_medio,
  inadecuado_ii: RISK_COLORS.riesgo_alto,
  inaceptable: RISK_COLORS.riesgo_muy_alto
};
const SOFI_LABELS = {
  aceptable: 'Aceptable',
  inadecuado: 'Inadecuado',
  inadecuado_ii: 'Inadecuado II',
  inaceptable: 'Inaceptable'
};

// Afrontamiento (Brief COPE): usar mucho una estrategia no es un riesgo, así
// que va en una escala de un solo tono y no en la de verde a rojo.
const COPING_ORDER = ['muy_bajo', 'bajo', 'medio', 'alto', 'muy_alto'];
const COPING_COLORS = {
  muy_bajo: '#cfe9ec',
  bajo: '#97d0d3',
  medio: '#4bb0b0',
  alto: '#0a8391',
  muy_alto: '#00567a'
};

// Insignias: fondo claro + texto oscuro del mismo tono.
const TONES = {
  green: { bg: '#d3f2e4', fg: '#02694a' },
  lime: { bg: '#e6f5e4', fg: '#39713f' },
  yellow: { bg: '#fff3cd', fg: '#7a5b00' },
  orange: { bg: '#ffe5d0', fg: '#a03f00' },
  red: { bg: '#f8d7da', fg: '#8a1c27' },
  gray: { bg: '#edf2f7', fg: '#4a5568' }
};
const LEVEL_TONES = {
  sin_riesgo: TONES.green, riesgo_bajo: TONES.lime, riesgo_medio: TONES.yellow,
  riesgo_alto: TONES.orange, riesgo_muy_alto: TONES.red, no_calculable: TONES.gray,
  aceptable: TONES.green, inadecuado: TONES.yellow, inadecuado_ii: TONES.orange, inaceptable: TONES.red,
  muy_bajo: { bg: '#edf7f8', fg: '#2c6470' }, bajo: { bg: '#d9eff0', fg: '#1d5f69' },
  medio: { bg: '#bfe3e4', fg: '#0b525c' }, alto: { bg: '#0a8391', fg: '#ffffff' },
  muy_alto: { bg: '#00567a', fg: '#ffffff' }
};
const levelTone = level => LEVEL_TONES[level] || TONES.gray;
const levelColor = level => RISK_COLORS[level] || SOFI_COLORS[level] || COPING_COLORS[level] || COLORS.noData;

// Texto legible sobre un relleno: oscuro en los tonos claros, blanco en el resto.
function textOn(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 145 ? COLORS.text : '#ffffff';
}

const sum = (counts, order) => order.reduce((s, k) => s + ((counts || {})[k] || 0), 0);

// Barra redondeada sobre su pista. Un valor mayor que cero siempre se ve.
function drawTrackBar(doc, x, y, w, h, fraction, fill) {
  T.roundedRect(doc, x, y, w, h, h / 2, COLORS.track);
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  if (f === 0) return;
  const bw = Math.max(f * w, 2.5);
  T.roundedRect(doc, x, y, bw, h, h / 2, fill || T.brandGradient(doc, x, y, bw));
}

// Reserva `needed` para el bloque y, si trae `heading` ({ text, ...estilo de
// ui.subheading }), dibuja ese título en la misma página que el bloque.
function startBlock(doc, needed, heading) {
  if (!heading) { T.ensureSpace(doc, needed); return; }
  const { text, ...style } = heading;
  T.subheading(doc, text, { ...style, space: needed });
}

function chartTitle(doc, title, width) {
  if (!title) return;
  const style = { size: 11, font: FONT.semi, color: COLORS.text };
  const h = T.measure(doc, title, width, style);
  const y = doc.y;
  T.write(doc, title, T.left(doc), y, width, style);
  doc.x = T.left(doc);
  doc.y = y + h + 5;
}

// ============================================================
// LISTA DE BARRAS (una categoría por fila)
// ============================================================
/**
 * @param {Array<{label: string, value: number, color?: string}>} data - sin
 *   color va el degradado de marca
 * @param {object} options - { title, maxValue, labelWidth, suffix, after, keepWith }
 *   maxValue: valor que llena la pista (p. ej. el total de evaluados o 100).
 *   keepWith: alto de lo que sigue y debe quedar en la misma página.
 */
function drawBarList(doc, data, options = {}) {
  if (!data || data.length === 0) return;
  const x = T.left(doc);
  const w = T.contentWidth(doc);
  const labelW = options.labelWidth || 175;
  const valueW = 44;
  const barX = x + labelW + 10;
  const barW = w - labelW - 10 - valueW;
  const max = options.maxValue || Math.max(...data.map(d => d.value), 1);
  const lStyle = { size: 8.5, color: COLORS.text };
  const heights = data.map(d => Math.max(T.measure(doc, d.label, labelW, lStyle) + 7, 18));
  const total = heights.reduce((s, h) => s + h, 0);
  T.ensureSpace(doc, Math.min(total + 24 + (options.keepWith || 0), 560));
  chartTitle(doc, options.title, w);

  data.forEach((d, i) => {
    const h = heights[i];
    T.ensureSpace(doc, h);
    const y = doc.y;
    T.write(doc, d.label, x, y + 3.5, labelW, lStyle);
    drawTrackBar(doc, barX, y + h / 2 - 4.5, barW, 8, d.value / max, d.color);
    T.write(doc, `${d.value}${options.suffix || ''}`, x + w - valueW, y + h / 2 - 6, valueW, {
      size: 9, font: FONT.bold, color: COLORS.blue, align: 'right'
    });
    doc.moveTo(x, y + h).lineTo(x + w, y + h).lineWidth(0.5).strokeColor(COLORS.line).stroke();
    doc.y = y + h;
  });
  doc.x = x;
  doc.y += options.after != null ? options.after : 8;
}

// ============================================================
// DONA CON LEYENDA AL LADO
// ============================================================
/**
 * @param {Array<{label: string, value: number, color: string}>} data
 * @param {object} options - { title, arcLabel(slice, pct), legendLabel(slice, pct), note }
 *   note: párrafo de análisis que va debajo de la leyenda, al lado de la dona.
 */
function drawDonutChart(doc, data, options = {}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) return;
  const x = T.left(doc);
  const w = T.contentWidth(doc);
  const R = 62;
  const r = 36;
  const pctOf = d => (d.value / total) * 100;
  const legendLabel = options.legendLabel || (d => `${d.label} (${d.value})`);
  const arcLabel = options.arcLabel || ((d, pct) => `${pct.toFixed(0)}%`);
  const lx = x + R * 2 + 32;
  const lw = w - R * 2 - 32;
  const lStyle = { size: 9, color: COLORS.text };
  const nStyle = { size: 9, color: COLORS.soft, lineGap: 2 };
  const legend = data.map(d => ({ d, text: legendLabel(d, pctOf(d)) }));
  const legendH = legend.reduce((s, l) => s + T.measure(doc, l.text, lw - 16, lStyle) + 6, 0);
  const noteH = options.note ? T.measure(doc, options.note, lw, nStyle) + 6 : 0;
  const bodyH = Math.max(R * 2, legendH + noteH);
  T.ensureSpace(doc, bodyH + 34);
  chartTitle(doc, options.title, w);

  const top = doc.y + 4;
  const cx = x + R + 4;
  const cy = top + bodyH / 2;
  const nonZero = data.filter(d => d.value > 0);
  let a0 = -Math.PI / 2;
  nonZero.forEach(d => {
    const sweep = (d.value / total) * 2 * Math.PI;
    const a1 = a0 + sweep;
    if (nonZero.length === 1) {
      doc.circle(cx, cy, R).fill(d.color);
      doc.circle(cx, cy, r).fill('#ffffff');
    } else {
      const p = (rad, a) => `${cx + rad * Math.cos(a)} ${cy + rad * Math.sin(a)}`;
      const large = sweep > Math.PI ? 1 : 0;
      doc.path(`M ${p(R, a0)} A ${R} ${R} 0 ${large} 1 ${p(R, a1)} L ${p(r, a1)} A ${r} ${r} 0 ${large} 0 ${p(r, a0)} Z`)
        .lineWidth(1.2).fillAndStroke(d.color, '#ffffff');
    }
    if (sweep > 0.45) {
      const mid = a0 + sweep / 2;
      const lr = (R + r) / 2;
      T.write(doc, arcLabel(d, pctOf(d)), cx + lr * Math.cos(mid) - 20, cy + lr * Math.sin(mid) - 4.5, 40, {
        size: 7.5, font: FONT.bold, color: textOn(d.color), align: 'center'
      });
    }
    a0 = a1;
  });

  let ly = top + (bodyH - legendH - noteH) / 2;
  legend.forEach(({ d, text }) => {
    const h = T.measure(doc, text, lw - 16, lStyle);
    T.roundedRect(doc, lx, ly + 1, 9, 9, 2, d.color);
    T.write(doc, text, lx + 16, ly, lw - 16, lStyle);
    ly += h + 6;
  });
  if (options.note) T.write(doc, options.note, lx, ly + 4, lw, nStyle);
  doc.x = x;
  doc.y = top + bodyH + 14;
}

// ============================================================
// MEDIDOR SEMICIRCULAR
// ============================================================
/** Medidor de 0 a 1 (`fraction`) con el valor en el centro. */
function drawGauge(doc, cx, cy, radius, { fraction, color, value, label }) {
  const inner = radius * 0.68;
  const arc = (from, to, fill) => {
    const p = (rad, f) => `${cx + rad * Math.cos(Math.PI * (1 + f))} ${cy + rad * Math.sin(Math.PI * (1 + f))}`;
    doc.path(`M ${p(radius, from)} A ${radius} ${radius} 0 0 1 ${p(radius, to)} L ${p(inner, to)} A ${inner} ${inner} 0 0 0 ${p(inner, from)} Z`).fill(fill);
  };
  arc(0, 1, COLORS.track);
  if (fraction > 0) arc(0, Math.min(1, fraction), color);
  T.write(doc, value, cx - inner, cy - 24, inner * 2, { size: 20, font: FONT.bold, color: COLORS.text, align: 'center' });
  if (label) T.write(doc, label, cx - radius, cy + 5, radius * 2, { size: 7.5, color: COLORS.faint, align: 'center' });
}

// ============================================================
// TARJETAS DE NIVELES (distribución de un grupo, un nivel por fila)
// ============================================================
/**
 * Una tarjeta por grupo con una fila por nivel. Reemplaza a las barras
 * verticales: el nombre del nivel, la barra y la cifra se leen en línea.
 * @param {Array<{title: string, counts: object}>} cards - las que no tienen datos se omiten, salvo con keepEmpty
 * @param {object} options - { columns, show: 'pct' | 'count', keepEmpty }
 */
function drawLevelCards(doc, cards, options = {}) {
  const visible = options.keepEmpty ? cards : cards.filter(c => sum(c.counts, RISK_ORDER) > 0);
  if (visible.length === 0) return;
  const columns = options.columns || 3;
  const order = [...RISK_ORDER].reverse();
  const shortLabels = { riesgo_muy_alto: 'muy alto', riesgo_alto: 'alto', riesgo_medio: 'medio', riesgo_bajo: 'bajo', sin_riesgo: 'sin riesgo' };
  const rowH = 16;
  const tStyle = { size: 10, font: FONT.semi, color: COLORS.blue };
  T.grid(doc, visible, { columns, gap: 10, after: 14 },
    (c, w) => 26 + T.measure(doc, c.title, w - 24, tStyle) + rowH * order.length,
    (c, x, y, w, h) => {
      T.roundedRect(doc, x, y, w, h, 6, COLORS.bg);
      const th = T.measure(doc, c.title, w - 24, tStyle);
      T.write(doc, c.title, x + 12, y + 11, w - 24, tStyle);
      const total = sum(c.counts, RISK_ORDER) || 1;
      const labelW = 47;
      const valueW = 28;
      const barX = x + 12 + labelW;
      const barW = w - 24 - labelW - valueW;
      order.forEach((k, i) => {
        const ry = y + 18 + th + i * rowH;
        const n = c.counts[k] || 0;
        T.write(doc, shortLabels[k], x + 12, ry, labelW, { size: 8, color: COLORS.soft });
        drawTrackBar(doc, barX, ry + 1.5, barW, 7.5, n / total, RISK_COLORS[k]);
        T.write(doc, options.show === 'count' ? n : `${(n / total * 100).toFixed(0)}%`, barX + barW, ry - 0.5, valueW, {
          size: 8.5, font: FONT.bold, color: COLORS.text, align: 'right'
        });
      });
    });
}

// ============================================================
// TABLA
// ============================================================
/**
 * Tabla con salto de página automático que repite el encabezado. Todas las
 * alturas (encabezado incluido) se miden.
 *
 * rows: arreglos de celdas, o { isDomain: true, label } para una fila de grupo.
 * Una celda es un texto o { text, tone, fill, color, bold, bar, barColor }:
 *   tone     insignia de color ({ bg, fg })
 *   fill     fondo de toda la celda
 *   bar      0 a 1: barra a la izquierda del texto
 * @param {Array<{label: string, width: number, align?: string}>} headers - width en fracción (0-1)
 * @param {object} options - { heading, fontSize, cellPadding, rowPadding, light, boldFirst, after, keepWith }
 *   keepWith: alto de la nota que sigue a la tabla y no debe quedar sola.
 *   light: encabezado pequeño sobre línea azul, en vez de la banda azul.
 */
function drawTable(doc, headers, rows, options = {}) {
  const x = T.left(doc);
  const w = T.contentWidth(doc);
  const fontSize = options.fontSize || 8.5;
  const padX = options.cellPadding || 7;
  const padY = options.rowPadding || 4.5;
  const light = !!options.light;
  const colW = headers.map(h => h.width * w);
  const hStyle = light
    ? { size: 7, font: FONT.semi, color: COLORS.faint, spacing: 0.3 }
    : { size: fontSize, font: FONT.semi, color: '#ffffff' };
  const hText = h => light ? h.label.toUpperCase() : h.label;
  const asCell = c => (c != null && typeof c === 'object' ? c : { text: c });
  const cellText = c => (c.text == null ? '' : String(c.text));
  const cellStyle = (c, ci) => ({
    size: c.tone ? fontSize - 0.5 : fontSize,
    font: c.bold || c.tone || (options.boldFirst && ci === 0) ? FONT.semi : FONT.regular,
    color: c.color || (c.tone ? c.tone.fg : COLORS.text),
    lineGap: 1
  });
  const innerW = ci => colW[ci] - padX * 2;
  const textW = (c, ci) => innerW(ci) - (c.tone ? 10 : 0) - (c.bar != null ? innerW(ci) * 0.68 : 0);

  const headerH = Math.max(...headers.map((h, i) => T.measure(doc, hText(h), innerW(i), hStyle))) + padY * 2 + (light ? 0 : 2);
  const gStyle = { size: fontSize, font: FONT.bold, color: COLORS.blue };
  const rowHeight = row => row.isDomain
    ? T.measure(doc, row.label, w - padX * 2, gStyle) + padY * 2
    : Math.max(...headers.map((_, ci) => {
      const c = asCell(row[ci]);
      return T.measure(doc, cellText(c), textW(c, ci), cellStyle(c, ci)) + (c.tone ? 3 : 0);
    })) + padY * 2;

  const drawHeader = () => {
    const y = doc.y;
    if (light) doc.moveTo(x, y + headerH).lineTo(x + w, y + headerH).lineWidth(1.5).strokeColor(COLORS.blue).stroke();
    else doc.rect(x, y, w, headerH).fill(COLORS.blue);
    let cx = x;
    headers.forEach((h, i) => {
      const th = T.measure(doc, hText(h), innerW(i), hStyle);
      T.write(doc, hText(h), cx + padX, y + (headerH - th) / 2, innerW(i), { ...hStyle, align: h.align });
      cx += colW[i];
    });
    doc.y = y + headerH;
  };

  const heights = rows.map(rowHeight);
  // Una tabla corta va entera en una página; una larga, al menos con sus dos
  // primeras filas, para que el encabezado no quede solo al pie.
  const total = heights.reduce((s, h) => s + h, 0);
  startBlock(doc, headerH + (total <= 190 ? total + (options.keepWith || 0) : (heights[0] || 0) + (heights[1] || 0)), options.heading);
  drawHeader();

  let stripe = 0;
  rows.forEach((row, ri) => {
    const h = heights[ri];
    // Una fila de grupo viaja con su primera fila, y la penúltima con la
    // última (y con `keepWith`): ninguna queda sola al pie o al comienzo de una
    // página. Se encadena porque un grupo puede empezar en la antepenúltima.
    let needed = h;
    let last = ri;
    while (last < rows.length - 1 && (rows[last].isDomain || last === rows.length - 2)) needed += heights[++last];
    if (last === rows.length - 1) needed += options.keepWith || 0;
    if (T.ensureSpace(doc, needed)) { drawHeader(); stripe = 0; }
    const y = doc.y;
    if (row.isDomain) {
      doc.rect(x, y, w, h).fill('#e3eff4');
      T.write(doc, row.label, x + padX, y + padY, w - padX * 2, gStyle);
      stripe = 0;
    } else {
      if (!light && stripe % 2 === 1) doc.rect(x, y, w, h).fill(COLORS.bg);
      stripe++;
      let cx = x;
      headers.forEach((head, ci) => {
        const c = asCell(row[ci]);
        const style = cellStyle(c, ci);
        const text = cellText(c);
        const tw = textW(c, ci);
        const th = T.measure(doc, text, tw, style);
        const ty = y + (h - th) / 2 + 0.5;
        if (c.fill) doc.rect(cx, y, colW[ci], h).fill(c.fill);
        if (c.tone && text) {
          const pw = Math.min(T.setText(doc, style).widthOfString(text), tw) + 14;
          const px = head.align === 'center' ? cx + (colW[ci] - pw) / 2 : cx + padX;
          T.roundedRect(doc, px, ty - 2.5, pw, th + 4, 7, c.tone.bg);
          T.write(doc, text, px + 5, ty, pw - 10, { ...style, align: 'center' });
        } else if (c.bar != null) {
          const bw = innerW(ci) * 0.66;
          drawTrackBar(doc, cx + padX, y + h / 2 - 3.5, bw, 7, c.bar, c.barColor);
          T.write(doc, text, cx + padX + innerW(ci) - tw, ty, tw, { ...style, align: 'right' });
        } else {
          T.write(doc, text, cx + padX, ty, tw, { ...style, align: head.align });
        }
        cx += colW[ci];
      });
    }
    doc.moveTo(x, y + h).lineTo(x + w, y + h).lineWidth(0.5).strokeColor(COLORS.line).stroke();
    doc.x = x;
    doc.y = y + h;
  });
  doc.x = x;
  doc.y += options.after != null ? options.after : 12;
}

// ============================================================
// TABLA DE DISTRIBUCIÓN POR NIVEL DE RIESGO
// ============================================================
/** data: filas { label, sin_riesgo, … } o { isDomain, label }. options: las de drawTable. */
function drawColorCodedRiskTable(doc, data, options = {}) {
  const labels = ['sin riesgo', 'bajo', 'medio', 'alto', 'muy alto'];
  const headers = [
    { label: 'Dominio', width: 0.36 },
    ...labels.map(label => ({ label, width: 0.107, align: 'center' })),
    { label: 'Total', width: 0.105, align: 'center' }
  ];
  const rows = data.map(row => {
    if (row.isDomain) return row;
    const total = sum(row, RISK_ORDER);
    const pcts = RISK_ORDER.map(k => (total > 0 ? (row[k] || 0) / total * 100 : 0));
    const lowSum = pcts[0] + pcts[1];
    const highSum = pcts[3] + pcts[4];
    // Mismos umbrales de siempre: verde con 60% o más en los dos niveles
    // bajos, rojo con 40% o más en los dos altos.
    const toneAt = i => (i < 2 && lowSum >= 60 ? TONES.green : i > 2 && highSum >= 40 ? TONES.red : null);
    return [
      row.label || '',
      ...pcts.map((p, i) => {
        const tone = toneAt(i);
        const text = `${p.toFixed(1)} %`;
        return tone ? { text, fill: tone.bg, color: tone.fg, bold: true } : text;
      }),
      { text: '100,0 %', color: COLORS.faint }
    ];
  });
  drawTable(doc, headers, rows, { fontSize: 8, ...options });
}

// ============================================================
// MATRIZ DE PRIORIZACIÓN
// ============================================================
// Solo columnas derivadas de los datos reales. Se retiraron "Indice Asociacion"
// (constante 0.3-0.5 inventada) y "Estres" (estimación cruzada arbitraria), que
// se publicaban como si fueran estadísticos calculados.
function drawRiskPrioritizationMatrix(doc, data) {
  // Los cortes son los de la nota que acompaña la matriz en el informe.
  const colorFor = m => (m > 80 ? RISK_COLORS.riesgo_muy_alto : m >= 60 ? RISK_COLORS.riesgo_alto
    : m >= 40 ? RISK_COLORS.riesgo_medio : RISK_COLORS.sin_riesgo);
  drawTable(doc, [
    { label: 'Dominio / Dimensión', width: 0.46 },
    { label: 'Magnitud', width: 0.34 },
    { label: 'Riesgo alto/muy alto', width: 0.2, align: 'center' }
  ], data.map(row => (row.isDomain ? row : [
    row.label,
    { text: `${row.magnitud.toFixed(0)} %`, bar: row.magnitud / 100, barColor: colorFor(row.magnitud), bold: true },
    String(row.intra)
  ])), { fontSize: 8.5, light: true });
}

// ============================================================
// MAPA DE CONTEOS (categorías × niveles)
// ============================================================
/** El tono de cada celda crece con la proporción de personas de su fila. */
function drawHeatTable(doc, firstLabel, rows, order, labels, options = {}) {
  const hex = v => Math.round(v).toString(16).padStart(2, '0');
  const mix = f => `#${hex(255 - (255 - 3) * f)}${hex(255 - (255 - 151) * f)}${hex(255 - (255 - 143) * f)}`;
  drawTable(doc, [
    { label: firstLabel, width: 0.4 },
    ...order.map(k => ({ label: labels[k], width: 0.6 / order.length, align: 'center' }))
  ], rows.map(({ label, counts }) => {
    const total = sum(counts, order);
    return [label, ...order.map(k => {
      const n = (counts || {})[k] || 0;
      const fill = mix(total > 0 ? n / total : 0);
      return { text: n, fill, color: textOn(fill), bold: n > 0 };
    })];
  }), { fontSize: 8.5, ...options });
}

// ============================================================
// BARRAS APILADAS AL 100%
// ============================================================
/**
 * Una barra horizontal por fila; cada segmento es un nivel.
 * @param {Array<{label: string, counts: object}>} rows
 * @param {object} options - { heading, title, labelWidth, scale, keepWith }
 *   scale: otra escala de niveles (SOFI-SM): { order, colors, labels, highKeys, highLabel }
 */
function drawStackedRiskBars(doc, rows, options = {}) {
  const scale = options.scale || {};
  const order = scale.order || RISK_ORDER;
  const colors = scale.colors || RISK_COLORS;
  const labels = scale.labels || RISK_LABELS;
  const highKeys = scale.highKeys || ['riesgo_alto', 'riesgo_muy_alto'];
  const data = (rows || []).filter(r => r && sum(r.counts, order) > 0);
  if (data.length === 0) return;

  const x = T.left(doc);
  const w = T.contentWidth(doc);
  const labelW = options.labelWidth || 165;
  const highW = 42;
  const plotX = x + labelW + 10;
  const plotW = w - labelW - 10 - highW;
  const barH = 13;
  const lStyle = { size: 8, color: COLORS.text };
  const heights = data.map(r => Math.max(T.measure(doc, r.label, labelW, lStyle) + 5, barH + 7));
  const bodyH = heights.reduce((s, h) => s + h, 0);
  startBlock(doc, bodyH + 60 + (options.keepWith || 0), options.heading);
  chartTitle(doc, options.title, w);

  // Leyenda arriba: se lee antes que las barras.
  let lx = x;
  const legendY = doc.y + 1;
  order.forEach(k => {
    T.roundedRect(doc, lx, legendY + 1, 8, 8, 2, colors[k]);
    T.setText(doc, { size: 7.5, color: COLORS.soft });
    const tw = doc.widthOfString(labels[k]) + 2;
    T.write(doc, labels[k], lx + 12, legendY, tw, { size: 7.5, color: COLORS.soft });
    lx += tw + 26;
  });
  T.write(doc, scale.highLabel || '% alto', plotX + plotW, legendY, highW, { size: 7.5, font: FONT.semi, color: COLORS.faint, align: 'right' });

  let y = legendY + 16;
  data.forEach((row, i) => {
    const h = heights[i];
    const total = sum(row.counts, order);
    const by = y + (h - barH) / 2;
    const lh = T.measure(doc, row.label, labelW, lStyle);
    T.write(doc, row.label, x, y + (h - lh) / 2, labelW, lStyle);
    doc.save();
    doc.roundedRect(plotX, by, plotW, barH, 4).clip();
    let sx = plotX;
    order.forEach(k => {
      const n = row.counts[k] || 0;
      if (n === 0) return;
      const sw = n / total * plotW;
      doc.rect(sx, by, sw, barH).fill(colors[k]);
      // Bajo ~9% el número se sale del segmento y se lee como del vecino.
      if (n / total * 100 >= 9) {
        T.write(doc, `${Math.round(n / total * 100)}%`, sx, by + 2, sw, { size: 7.5, font: FONT.bold, color: textOn(colors[k]), align: 'center' });
      }
      sx += sw;
      doc.rect(sx - 0.5, by, 0.5, barH).fill('#ffffff');
    });
    doc.restore();
    const high = highKeys.reduce((s, k) => s + (row.counts[k] || 0), 0) / total * 100;
    T.write(doc, `${high.toFixed(0)}%`, plotX + plotW, by + 1, highW, {
      size: 8.5, font: FONT.bold, color: high >= 20 ? RISK_COLORS.riesgo_muy_alto : COLORS.faint, align: 'right'
    });
    y += h;
  });
  doc.x = x;
  doc.y = y + 10;
}

module.exports = {
  drawBarList,
  drawDonutChart,
  drawGauge,
  drawLevelCards,
  drawTable,
  drawColorCodedRiskTable,
  drawRiskPrioritizationMatrix,
  drawHeatTable,
  drawStackedRiskBars,
  levelTone,
  levelColor,
  RISK_COLORS,
  RISK_ORDER,
  RISK_LABELS,
  SOFI_ORDER,
  SOFI_COLORS,
  SOFI_LABELS,
  COPING_ORDER,
  COPING_COLORS
};
