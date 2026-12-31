/**
 * Presentación de PowerPoint del informe organizacional.
 *
 * Es el material con el que el psicólogo EXPONE los resultados a la empresa:
 * pocas cifras por diapositiva, gráficas grandes y, en las notas del orador,
 * lo que conviene decir en cada una. No reemplaza al informe PDF (que es el
 * documento técnico): lo resume.
 *
 * Invariante: aquí NO se calcula nada nuevo. Todo sale del mismo `payload` que
 * arma `loadOrganizationalData()` para el PDF (routes/reports.js), así que la
 * presentación y el informe nunca muestran cifras distintas.
 *
 * Las gráficas son nativas de PowerPoint (no imágenes): el psicólogo puede
 * cambiar colores, textos o quitar una serie antes de exponer.
 */
const PptxGenJS = require('pptxgenjs');
const templates = require('./report-templates');
const { RISK_COLORS, RISK_ORDER, RISK_LABELS, SOFI_ORDER, SOFI_COLORS, SOFI_LABELS, COPING_ORDER, COPING_COLORS } = require('./pdf-charts');
const { sumCounts, summarizeSofi } = require('./report-data-aggregator');
const { BRAND_NAME } = require('../config/brand');

// Lienzo 16:9 de PowerPoint (pulgadas).
const W = 13.333;
const H = 7.5;
const MX = 0.6;
const CONTENT_Y = 1.65;
const CONTENT_H = 5.1;
const FONT = 'Calibri';

// Misma familia visual que el informe PDF (utils/pdf-theme.js): la empresa
// recibe los dos documentos juntos.
const C = {
  navy: '004A68',
  blue: '00668E',
  ink: '0F172A',
  text: '334155',
  muted: '64748B',
  line: 'E2E8F0',
  soft: 'F1F5F9',
  white: 'FFFFFF',
  teal: '03978F',
};

const hex = (color) => String(color || '').replace('#', '').toUpperCase();
const RISK_HEX = RISK_ORDER.map(k => hex(RISK_COLORS[k]));
const HIGH_LEVELS = ['riesgo_alto', 'riesgo_muy_alto'];
const LOW_LEVELS = ['sin_riesgo', 'riesgo_bajo'];

const COMPANY_FACTOR_LABELS = {
  intra: 'Intralaboral',
  extra: 'Extralaboral',
  estres: 'Estrés',
  general: 'General (intralaboral + extralaboral)',
};

const COPING_CATEGORY_LABELS = { problem_focused_total: 'Centrado en el problema', emotion_focused_total: 'Centrado en la emoción', avoidant_total: 'Evitativo' };
const COPING_LABELS = { muy_bajo: 'Muy bajo', bajo: 'Bajo', medio: 'Medio', alto: 'Alto', muy_alto: 'Muy alto' };
// Escala neutra: en el COPE un nivel alto no es "riesgo".
const COPING_HEX = COPING_ORDER.map(k => hex(COPING_COLORS[k]));

// Tortas demográficas: sin los colores de riesgo, que aquí no significan nada.
const DEMOGRAPHIC_HEX = ['00668E', '03978F', '6D5BA6', '4A5568', '8A4F7D', '64748B'];

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// ------------------------------------------------------------
// Cifras (funciones puras, sin PowerPoint)
// ------------------------------------------------------------

const fmt1 = (n) => String((Number(n) || 0).toFixed(1)).replace('.', ',');
const pctTxt = (n) => `${fmt1(n)}%`;
const persona = (n) => (n === 1 ? '1 persona' : `${n} personas`);

function share(counts, levels) {
  const total = sumCounts(counts || {});
  if (!total) return null;
  const n = levels.reduce((s, l) => s + ((counts || {})[l] || 0), 0);
  return { n, total, pct: (n / total) * 100 };
}
const highShare = (counts) => share(counts, HIGH_LEVELS);
const lowShare = (counts) => share(counts, LOW_LEVELS);

function combine(a = {}, b = {}) {
  const out = {};
  for (const level of RISK_ORDER) out[level] = (a[level] || 0) + (b[level] || 0);
  return out;
}

// Color del acento según el % en riesgo alto o muy alto, con los cortes de 40%
// y 20% de classifyGroupRisk. Es solo un color: el nivel de riesgo que da el
// informe sale de esa función, que además mira el nivel predominante.
function toneForHigh(pct) {
  if (pct >= 40) return hex(RISK_COLORS.riesgo_muy_alto);
  if (pct >= 20) return hex(RISK_COLORS.riesgo_medio);
  return hex(RISK_COLORS.sin_riesgo);
}

const dimName = (key) => templates.DIMENSION_SHORT_NAMES[key] || templates.DIMENSION_DISPLAY_NAMES[key] || key;

// XML 1.0 no admite caracteres de control (salvo tab y saltos de línea) y
// pptxgenjs no los quita: uno solo en el nombre de la empresa, pegado desde
// Word, deja un .pptx que PowerPoint se niega a abrir.
const stripControl = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '') : v);

function cleanDeep(value) {
  if (typeof value === 'string') return stripControl(value);
  if (Array.isArray(value)) return value.map(cleanDeep);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleanDeep(v)]));
  return value;
}

function truncate(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

function uniqueNames(dims, n) {
  // Una dimensión puede salir dos veces (Forma A y Forma B): se nombra una sola.
  return [...new Set(dims.map(d => dimName(d.dimension)))].slice(0, n);
}

function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Entradas de una distribución { etiqueta: n } con n > 0, de mayor a menor. */
function distEntries(dist, { keepOrder = false, topN = 0 } = {}) {
  let entries = Object.entries(dist || {}).filter(([label, n]) => label && Number(n) > 0);
  if (!keepOrder) entries.sort((a, b) => b[1] - a[1]);
  if (topN && entries.length > topN) {
    const head = entries.slice(0, topN - 1);
    const rest = entries.slice(topN - 1);
    // El resto se suma en "Otros" para que las barras sigan dando el total real.
    head.push([`Otros (${rest.length})`, rest.reduce((s, [, n]) => s + n, 0)]);
    entries = head;
  }
  return entries;
}

/**
 * Las cifras que encabezan la presentación. Es lo único "derivado" del módulo
 * y por eso está aparte y con prueba: son sumas y porcentajes sobre conteos
 * que el agregador ya entregó.
 */
function buildHeadline(payload) {
  const agg = payload.aggResults;
  const pop = agg.population || { total: 0, formaA: 0, formaB: 0 };
  const intra = combine(agg.intralaboralA.overall, agg.intralaboralB.overall);
  const factors = [
    { key: 'intra', label: 'Condiciones intralaborales', counts: intra },
    { key: 'extra', label: 'Condiciones extralaborales', counts: agg.extralaboral.general.overall },
    { key: 'estres', label: 'Síntomas de estrés', counts: agg.estres.general },
  ].map(f => ({ ...f, high: highShare(f.counts) })).filter(f => f.high);

  // Mismo corte que el resumen ejecutivo del PDF: 20% o más, hasta 8.
  const priority = (payload.atRiskDimensions || []).filter(d => d.highRiskPct >= 20).slice(0, 8);

  // Factores protectores: 60% o más sin riesgo o en riesgo bajo (criterio de
  // generateGroupDimensionsSummary) y por debajo del corte de prioridad.
  const protective = (payload.atRiskDimensions || [])
    .map(d => ({ ...d, low: lowShare(d.riskCounts) }))
    .filter(d => d.low && d.low.pct >= 60 && d.highRiskPct < 20)
    .sort((a, b) => b.low.pct - a.low.pct)
    .slice(0, 8);

  const convocados = payload.totalParticipants || 0;
  return {
    pop,
    convocados,
    coverage: convocados > 0 ? Math.min(100, (pop.total / convocados) * 100) : null,
    factors,
    priority,
    protective,
  };
}

/** Bloques del plan de intervención, primero los de mayor proporción en riesgo alto. */
function rankInterventionPlan(aggResults) {
  const countsFor = (key) => {
    if (key === 'extralaboral') return aggResults.extralaboral.general.overall;
    if (key === 'estres') return aggResults.estres.general;
    return combine(aggResults.intralaboralA.domains[key], aggResults.intralaboralB.domains[key]);
  };
  return templates.INTERVENTION_PLAN_ORDER
    .map((key, i) => ({ key, i, plan: templates.INTERVENTION_PLAN[key], title: templates.INTERVENTION_PLAN_TITLES[key], high: highShare(countsFor(key)) }))
    .filter(b => b.plan)
    // Sin datos, al final; el empate conserva el orden del informe.
    .sort((a, b) => ((b.high ? b.high.pct : -1) - (a.high ? a.high.pct : -1)) || (a.i - b.i));
}

function seguimientoText(companyRisk) {
  if (!companyRisk) return null;
  if (companyRisk.periodicity === 'anual') {
    return 'Realizar la evaluación de factores de riesgo psicosocial de forma anual, conforme al artículo 3 de la Resolución 2764 de 2022, por el nivel de riesgo intralaboral identificado.';
  }
  if (companyRisk.periodicity === 'bienal') {
    return 'Realizar la evaluación de factores de riesgo psicosocial cada dos años, conforme al artículo 3 de la Resolución 2764 de 2022, o de forma anual si se identifican efectos negativos en la salud, el bienestar o el trabajo.';
  }
  return null;
}

/** Tamaño en px de un PNG/JPEG en data URL; null si no se puede leer. */
function imageSize(dataUrl) {
  try {
    const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(String(dataUrl || '').trim());
    if (!m) return null;
    const buf = Buffer.from(m[2], 'base64');
    if (/png/i.test(m[1])) {
      if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    // JPEG: buscar el marcador SOFn.
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
    return null;
  } catch (_) {
    return null;
  }
}

// ------------------------------------------------------------
// Piezas de diapositiva
// ------------------------------------------------------------

function defineMasters(pptx, footerText) {
  pptx.defineSlideMaster({
    title: 'CONTENT',
    background: { color: C.white },
    objects: [
      { rect: { x: MX, y: 0.55, w: 0.09, h: 0.78, fill: { color: C.blue } } },
      { rect: { x: MX, y: 6.98, w: W - MX * 2, h: 0.012, fill: { color: C.line } } },
      { text: { text: footerText, options: { x: MX, y: 7.03, w: 10, h: 0.3, fontFace: FONT, fontSize: 10, color: C.muted } } },
    ],
    slideNumber: { x: W - MX - 0.6, y: 7.03, w: 0.6, h: 0.3, fontFace: FONT, fontSize: 10, color: C.muted, align: 'right' },
  });
  pptx.defineSlideMaster({
    title: 'SECTION',
    background: { color: C.navy },
    objects: [
      { rect: { x: MX, y: 3.05, w: 1.1, h: 0.07, fill: { color: hex(RISK_COLORS.riesgo_medio) } } },
    ],
  });
}

function contentSlide(pptx, title, subtitle, notes) {
  const slide = pptx.addSlide({ masterName: 'CONTENT' });
  slide.addText(title, { x: MX + 0.28, y: 0.48, w: W - MX * 2 - 0.3, h: 0.55, fontFace: FONT, fontSize: 26, bold: true, color: C.ink, valign: 'middle', margin: 0 });
  if (subtitle) {
    slide.addText(subtitle, { x: MX + 0.28, y: 1.0, w: W - MX * 2 - 0.3, h: 0.36, fontFace: FONT, fontSize: 13, color: C.muted, valign: 'middle', margin: 0 });
  }
  if (notes) slide.addNotes(notes);
  return slide;
}

function sectionSlide(pptx, kicker, title, notes) {
  const slide = pptx.addSlide({ masterName: 'SECTION' });
  slide.addText(kicker, { x: MX, y: 2.45, w: W - MX * 2, h: 0.45, fontFace: FONT, fontSize: 14, color: 'B9DCE8', charSpacing: 3, bold: true, margin: 0 });
  slide.addText(title, { x: MX, y: 3.3, w: W - MX * 2, h: 1.2, fontFace: FONT, fontSize: 40, bold: true, color: C.white, valign: 'top', margin: 0 });
  if (notes) slide.addNotes(notes);
  return slide;
}

function card(slide, pptx, { x, y, w, h, fill = C.soft, accent = null }) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h, fill: { color: fill }, line: { color: fill, width: 0 }, rectRadius: 0.08 });
  if (accent) slide.addShape(pptx.ShapeType.rect, { x, y: y + 0.12, w: 0.07, h: h - 0.24, fill: { color: accent }, line: { color: accent, width: 0 } });
}

function kpi(slide, pptx, { x, y, w, h, value, label, detail, accent }) {
  card(slide, pptx, { x, y, w, h, accent });
  slide.addText(String(value), { x: x + 0.3, y: y + 0.18, w: w - 0.5, h: h * 0.48, fontFace: FONT, fontSize: 40, bold: true, color: C.ink, valign: 'middle', margin: 0, fit: 'shrink' });
  slide.addText(label, { x: x + 0.3, y: y + h * 0.56, w: w - 0.5, h: 0.4, fontFace: FONT, fontSize: 14, bold: true, color: C.text, valign: 'top', margin: 0 });
  if (detail) slide.addText(detail, { x: x + 0.3, y: y + h * 0.56 + 0.4, w: w - 0.5, h: h * 0.44 - 0.5, fontFace: FONT, fontSize: 11, color: C.muted, valign: 'top', margin: 0 });
}

function bullets(slide, items, { x, y, w, h, fontSize = 16, color = C.text, numbered = false }) {
  if (!items.length) return;
  slide.addText(items.map(t => ({
    text: String(t),
    options: { bullet: numbered ? { type: 'number' } : { indent: 18 }, paraSpaceAfter: 8, breakLine: true },
  })), { x, y, w, h, fontFace: FONT, fontSize, color, valign: 'top', margin: 0, fit: 'shrink' });
}

function callout(slide, pptx, text, { x, y, w, h, accent = C.blue }) {
  card(slide, pptx, { x, y, w, h, accent });
  slide.addText(text, { x: x + 0.3, y, w: w - 0.45, h, fontFace: FONT, fontSize: 13, color: C.text, valign: 'middle', margin: 0, fit: 'shrink' });
}

const CHART_BASE = {
  catAxisLabelFontFace: FONT,
  catAxisLabelColor: C.text,
  valAxisLabelFontFace: FONT,
  valAxisLabelColor: C.muted,
  legendFontFace: FONT,
  legendColor: C.text,
  dataLabelFontFace: FONT,
};

/**
 * Barras apiladas al 100% con los cinco niveles de riesgo. Una barra por fila.
 * Se grafican porcentajes (no conteos) para que filas con distinto número de
 * personas se puedan comparar; el n va en la etiqueta de cada fila.
 */
function riskStackedChart(slide, pptx, rows, box, { order = RISK_ORDER, labels = RISK_LABELS, colors = RISK_HEX, fontSize = 11 } = {}) {
  const valid = rows.filter(r => sumCounts(r.counts || {}) > 0);
  if (!valid.length) return false;
  const cats = valid.map(r => `${r.label} (n=${sumCounts(r.counts)})`);
  const data = order.map(level => ({
    name: labels[level],
    labels: cats,
    values: valid.map(r => ((r.counts[level] || 0) / sumCounts(r.counts)) * 100),
  }));
  slide.addChart(pptx.ChartType.bar, data, {
    ...CHART_BASE,
    ...box,
    barDir: 'bar',
    barGrouping: 'stacked',
    barGapWidthPct: valid.length <= 3 ? 90 : 45,
    chartColors: colors,
    catAxisOrientation: 'maxMin',
    catAxisLabelFontSize: fontSize,
    valAxisMinVal: 0,
    valAxisMaxVal: 100,
    valAxisHidden: true,
    valGridLine: { style: 'none' },
    showLegend: true,
    legendPos: 'b',
    legendFontSize: 11,
    showValue: true,
    // Las franjas menores al 6% no llevan etiqueta: no cabe y ensucia.
    dataLabelFormatCode: '[>=6]0"%";;',
    dataLabelFontSize: Math.min(10, fontSize),
    dataLabelColor: C.ink,
  });
  return true;
}

/** Barras simples de una distribución { etiqueta: n }. */
function distributionChart(slide, pptx, entries, box, { horizontal = false, color = C.blue } = {}) {
  slide.addChart(pptx.ChartType.bar, [{ name: 'Personas', labels: entries.map(e => truncate(e[0], 38)), values: entries.map(e => e[1]) }], {
    ...CHART_BASE,
    ...box,
    barDir: horizontal ? 'bar' : 'col',
    barGapWidthPct: 55,
    chartColors: [color],
    catAxisOrientation: horizontal ? 'maxMin' : 'minMax',
    catAxisLabelFontSize: 11,
    valAxisHidden: true,
    valAxisMinVal: 0,
    valGridLine: { style: 'none' },
    showLegend: false,
    showValue: true,
    dataLabelPosition: 'outEnd',
    dataLabelFontSize: 11,
    dataLabelColor: C.ink,
    dataLabelFormatCode: '0',
  });
}

function doughnutChart(slide, pptx, entries, box, colors) {
  slide.addChart(pptx.ChartType.doughnut, [{ name: 'Distribución', labels: entries.map(e => e[0]), values: entries.map(e => e[1]) }], {
    ...CHART_BASE,
    ...box,
    holeSize: 58,
    chartColors: colors,
    showLegend: true,
    legendPos: 'r',
    legendFontSize: 12,
    showPercent: true,
    showValue: false,
    showLeaderLines: false,
    dataLabelFontSize: 12,
    dataLabelColor: C.white,
    dataLabelFormatCode: '0%',
    dataBorder: { pt: 1, color: C.white },
  });
}

function chartTitle(slide, text, { x, y, w }) {
  slide.addText(text, { x, y, w, h: 0.35, fontFace: FONT, fontSize: 14, bold: true, color: C.text, margin: 0 });
}

// ------------------------------------------------------------
// Diapositivas
// ------------------------------------------------------------

/**
 * Lo que dice la portada. La comparte la vista previa previa al pago
 * (routes/payments.js), para que lo que se ve antes de comprar sea lo mismo que
 * sale en el archivo.
 */
function coverContent({ evaluation, evaluator, texts }) {
  const now = new Date();
  const city = String((texts && texts.ciudad) || templates.DEFAULT_REPORT_CITY).trim();
  return {
    companyName: evaluation.company_name || '',
    evaluationName: evaluation.name || '',
    author: [evaluator.fullName, evaluator.title, evaluator.license ? `T.P. No. ${evaluator.license}` : null].filter(Boolean),
    dateLine: `${city} · ${MESES[now.getMonth()]} de ${now.getFullYear()}`,
  };
}

function coverSlide(pptx, payload) {
  const { evaluation, evaluator } = payload;
  const cover = coverContent(payload);
  const slide = pptx.addSlide();
  slide.background = { color: C.white };
  slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 4.6, h: H, fill: { color: C.navy }, line: { color: C.navy, width: 0 } });
  // Franja con los cinco niveles de riesgo: es el código de color de todo el material.
  RISK_HEX.forEach((color, i) => {
    slide.addShape(pptx.ShapeType.rect, { x: 0.6 + i * 0.5, y: 6.3, w: 0.42, h: 0.1, fill: { color }, line: { color, width: 0 } });
  });
  slide.addText('BATERÍA DE RIESGO PSICOSOCIAL', { x: 0.6, y: 0.7, w: 3.6, h: 0.8, fontFace: FONT, fontSize: 13, bold: true, color: 'B9DCE8', charSpacing: 3, margin: 0, valign: 'top' });
  slide.addText('Ministerio de la Protección Social\nResolución 2646 de 2008 · Resolución 2764 de 2022', { x: 0.6, y: 5.3, w: 3.7, h: 0.8, fontFace: FONT, fontSize: 11, color: 'D9ECF3', margin: 0, valign: 'bottom' });

  const logoSize = imageSize(evaluator && evaluator.logoImage);
  let top = 1.0;
  if (logoSize && logoSize.w > 0 && logoSize.h > 0) {
    // Caja fija de 2.6 x 1.0 in: un logo apaisado y uno cuadrado ocupan parecido.
    const scale = Math.min(2.6 / logoSize.w, 1.0 / logoSize.h);
    slide.addImage({ data: String(evaluator.logoImage).trim().replace(/^data:/, ''), x: 5.3, y: top, w: logoSize.w * scale, h: logoSize.h * scale });
    top += 1.3;
  }
  slide.addText('Resultados de la evaluación de factores de riesgo psicosocial', { x: 5.3, y: top + 0.3, w: 7.4, h: 1.7, fontFace: FONT, fontSize: 34, bold: true, color: C.ink, margin: 0, valign: 'top', fit: 'shrink' });
  slide.addText(evaluation.company_name || '', { x: 5.3, y: top + 2.15, w: 7.4, h: 0.6, fontFace: FONT, fontSize: 22, bold: true, color: C.blue, margin: 0, fit: 'shrink' });
  if (evaluation.name) slide.addText(evaluation.name, { x: 5.3, y: top + 2.75, w: 7.4, h: 0.4, fontFace: FONT, fontSize: 14, color: C.muted, margin: 0, fit: 'shrink' });

  slide.addText(cover.author.join('\n'), { x: 5.3, y: 5.55, w: 7.4, h: 0.95, fontFace: FONT, fontSize: 12, color: C.text, margin: 0, valign: 'bottom' });
  slide.addText(cover.dateLine, { x: 5.3, y: 6.55, w: 7.4, h: 0.35, fontFace: FONT, fontSize: 12, color: C.muted, margin: 0 });
  slide.addNotes(`Presentación de resultados de ${evaluation.company_name}. Antes de empezar, recuerde al auditorio que los resultados son grupales: no se muestra ni se comenta el resultado de ninguna persona.`);
}

function agendaSlide(pptx, sections) {
  const slide = contentSlide(pptx, 'Agenda', 'Lo que vamos a revisar en esta sesión',
    'Recorra la agenda en 30 segundos. El mayor tiempo debe ir a los resultados y al plan de acción.');
  sections.forEach((s, i) => {
    const y = CONTENT_Y + 0.1 + i * 0.82;
    slide.addShape(pptx.ShapeType.ellipse, { x: MX + 0.3, y, w: 0.55, h: 0.55, fill: { color: C.blue }, line: { color: C.blue, width: 0 } });
    slide.addText(String(i + 1), { x: MX + 0.3, y, w: 0.55, h: 0.55, fontFace: FONT, fontSize: 16, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0 });
    slide.addText([
      { text: s.title, options: { bold: true, color: C.ink, fontSize: 18, breakLine: true } },
      { text: s.detail, options: { color: C.muted, fontSize: 12 } },
    ], { x: MX + 1.1, y: y - 0.08, w: 10.5, h: 0.72, fontFace: FONT, valign: 'middle', margin: 0 });
  });
}

function whySlide(pptx, payload) {
  const slide = contentSlide(pptx, '¿Por qué hacemos esta medición?', 'Marco legal y propósito',
    'Mensaje clave: no es un trámite. La norma obliga a identificar y a intervenir; esta sesión es el puente entre el diagnóstico y las acciones. Insista en la confidencialidad: solo se presentan resultados de grupo.');
  const cards = [
    { t: 'Resolución 2646 de 2008', d: 'Define las responsabilidades de la empresa para identificar, evaluar, prevenir, intervenir y monitorear de forma permanente la exposición a factores de riesgo psicosocial.' },
    { t: 'Resolución 2764 de 2022', d: 'Adopta la Batería de Instrumentos como referente técnico obligatorio y fija cada cuánto debe repetirse la evaluación según el nivel de riesgo (artículo 3).' },
    { t: 'Confidencialidad', d: 'La información es reservada (Ley 1090 de 2006 y Ley 1581 de 2012). Se presentan únicamente resultados de grupo; los individuales los custodia el psicólogo responsable.' },
  ];
  const w = (W - MX * 2 - 0.6) / 3;
  cards.forEach((c, i) => {
    const x = MX + i * (w + 0.3);
    card(slide, pptx, { x, y: CONTENT_Y, w, h: 2.75, accent: C.blue });
    slide.addText(c.t, { x: x + 0.3, y: CONTENT_Y + 0.2, w: w - 0.5, h: 0.5, fontFace: FONT, fontSize: 18, bold: true, color: C.ink, margin: 0 });
    slide.addText(c.d, { x: x + 0.3, y: CONTENT_Y + 0.8, w: w - 0.5, h: 1.8, fontFace: FONT, fontSize: 13, color: C.text, valign: 'top', margin: 0, fit: 'shrink' });
  });
  // "S.A.S." al final de la frase deja dos puntos seguidos.
  const objetivo = String((payload.texts && payload.texts.objetivoGeneral) || '').trim().replace(/([^.])\.\.$/, '$1.');
  if (objetivo) {
    slide.addText('OBJETIVO', { x: MX, y: CONTENT_Y + 3.15, w: 3, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: C.blue, charSpacing: 2, margin: 0 });
    slide.addText(truncate(objetivo, 420), { x: MX, y: CONTENT_Y + 3.5, w: W - MX * 2, h: 1.3, fontFace: FONT, fontSize: 18, color: C.ink, valign: 'top', margin: 0, fit: 'shrink' });
  }
}

function instrumentSlide(pptx) {
  const slide = contentSlide(pptx, '¿Qué mide la batería?', 'Tres frentes y una misma escala de cinco niveles',
    'Explique en lenguaje sencillo: lo intralaboral es lo que pasa dentro del trabajo; lo extralaboral, lo que rodea al trabajador fuera de él; el estrés son los síntomas que la persona reporta. Deje claro cómo se leen los colores: se van a repetir en todas las gráficas.');
  const cols = [
    { t: 'Condiciones intralaborales', d: 'Cómo se organiza y se vive el trabajo.', items: templates.DOMAIN_ORDER.map(k => templates.DOMAIN_DISPLAY_NAMES[k]) },
    { t: 'Condiciones extralaborales', d: 'El entorno familiar, social y económico.', items: ['Tiempo fuera del trabajo', 'Relaciones familiares', 'Situación económica', 'Vivienda y desplazamientos'] },
    { t: 'Síntomas de estrés', d: 'Lo que el cuerpo y el ánimo ya están mostrando.', items: ['Fisiológicos', 'De comportamiento social', 'Intelectuales y laborales', 'Psicoemocionales'] },
  ];
  const w = (W - MX * 2 - 0.6) / 3;
  cols.forEach((c, i) => {
    const x = MX + i * (w + 0.3);
    card(slide, pptx, { x, y: CONTENT_Y, w, h: 3.1 });
    slide.addText(c.t, { x: x + 0.3, y: CONTENT_Y + 0.18, w: w - 0.5, h: 0.45, fontFace: FONT, fontSize: 18, bold: true, color: C.ink, margin: 0 });
    slide.addText(c.d, { x: x + 0.3, y: CONTENT_Y + 0.62, w: w - 0.5, h: 0.35, fontFace: FONT, fontSize: 12, color: C.muted, margin: 0 });
    bullets(slide, c.items, { x: x + 0.3, y: CONTENT_Y + 1.1, w: w - 0.5, h: 1.9, fontSize: 13 });
  });
  const lecturas = ['Mantener', 'Mantener', 'Prevenir', 'Intervenir', 'Intervenir ya'];
  const cw = (W - MX * 2 - 0.4) / 5;
  RISK_ORDER.forEach((level, i) => {
    const x = MX + i * (cw + 0.1);
    const y = CONTENT_Y + 3.45;
    slide.addShape(pptx.ShapeType.roundRect, { x, y, w: cw, h: 0.62, fill: { color: RISK_HEX[i] }, line: { color: RISK_HEX[i], width: 0 }, rectRadius: 0.06 });
    slide.addText(RISK_LABELS[level], { x, y, w: cw, h: 0.62, fontFace: FONT, fontSize: 14, bold: true, color: C.ink, align: 'center', valign: 'middle', margin: 0 });
    slide.addText(lecturas[i], { x, y: y + 0.68, w: cw, h: 0.32, fontFace: FONT, fontSize: 12, color: C.muted, align: 'center', margin: 0 });
  });
}

function populationSlide(pptx, payload, head) {
  const { pop, convocados, coverage } = head;
  const coverageText = templates.buildCoverageText({ convocados, evaluados: pop.total, noAutorizaron: payload.declinedParticipants || 0 });
  const slide = contentSlide(pptx, '¿A quiénes evaluamos?', 'Población y cobertura de la medición',
    [
      `Se convocaron ${convocados} personas y ${pop.total} conforman la población de este informe.`,
      coverageText,
      'La Forma A se aplica a jefes, profesionales y técnicos; la Forma B, a auxiliares y operarios. Cada forma tiene sus propios baremos, por eso los resultados se muestran por separado.',
    ].filter(Boolean).join(' '));
  const items = [
    { value: convocados, label: 'Convocados', detail: 'Personas incluidas en la evaluación' },
    { value: pop.total, label: 'Evaluados', detail: coverage != null ? `Cobertura del ${pctTxt(coverage)}` : 'Con resultados calculados' },
    { value: pop.formaA, label: 'Forma A', detail: 'Jefes, profesionales y técnicos' },
    { value: pop.formaB, label: 'Forma B', detail: 'Auxiliares y operarios' },
  ];
  const w = (W - MX * 2 - 0.9) / 4;
  items.forEach((k, i) => kpi(slide, pptx, { x: MX + i * (w + 0.3), y: CONTENT_Y, w, h: 2.5, accent: C.blue, ...k }));
  callout(slide, pptx, coverageText || `Las ${pop.total} personas convocadas con resultados calculados conforman la población analizada.`, { x: MX, y: CONTENT_Y + 2.9, w: W - MX * 2, h: 1.1 });
  if ((payload.evaluacionesOmitidas || []).length > 0) {
    slide.addText(`Por confidencialidad no se muestran por separado los grupos con menos de 5 personas (${payload.evaluacionesOmitidas.length}); sí cuentan en el total.`, { x: MX, y: CONTENT_Y + 4.2, w: W - MX * 2, h: 0.5, fontFace: FONT, fontSize: 12, color: C.muted, margin: 0 });
  }
}

function demographicSlides(pptx, payload) {
  const d = payload.demographics || {};
  const charts = [
    { title: 'Género', entries: distEntries(d.gender), kind: 'doughnut' },
    { title: 'Edad', entries: distEntries(d.ageRanges, { keepOrder: true }), kind: 'col' },
    { title: 'Nivel de estudios', entries: distEntries(d.education, { topN: 8 }), kind: 'bar' },
    { title: 'Antigüedad en la empresa', entries: distEntries(d.antiguedadEmpresa, { keepOrder: true }), kind: 'col' },
    { title: 'Tipo de cargo', entries: distEntries(d.tipoCargo, { topN: 8 }), kind: 'bar' },
    { title: 'Tipo de contrato', entries: distEntries(d.tipoContrato, { topN: 8 }), kind: 'bar' },
  ].filter(c => c.entries.length > 0);
  const palette = DEMOGRAPHIC_HEX;
  chunk(charts, 2).forEach((pair, idx) => {
    const slide = contentSlide(pptx, 'Perfil de la población', idx === 0 ? 'Quiénes respondieron la batería' : 'Condiciones de vinculación y formación',
      'No se detenga en cada barra: nombre el rasgo predominante de la población y por qué importa al leer el riesgo (por ejemplo, antigüedad baja o predominio de un tipo de cargo). Las personas sin ficha no aparecen en estas gráficas.');
    const w = pair.length === 1 ? W - MX * 2 : (W - MX * 2 - 0.5) / 2;
    pair.forEach((c, i) => {
      const x = MX + i * (w + 0.5);
      chartTitle(slide, c.title, { x, y: CONTENT_Y - 0.05, w });
      const box = { x, y: CONTENT_Y + 0.35, w, h: CONTENT_H - 0.45 };
      if (c.kind === 'doughnut') doughnutChart(slide, pptx, c.entries, box, palette);
      else distributionChart(slide, pptx, c.entries, box, { horizontal: c.kind === 'bar' });
    });
  });
}

function headlineSlide(pptx, payload, head) {
  const slide = contentSlide(pptx, 'Los resultados en una mirada', 'Trabajadores en riesgo alto o muy alto, por factor',
    [
      'Esta es la diapositiva para quien solo se queda con una. Lea cada porcentaje como "de cada 100 trabajadores, tantos están en riesgo alto o muy alto".',
      ...head.factors.map(f => `${f.label}: ${pctTxt(f.high.pct)} (${f.high.n} de ${f.high.total}).`),
    ].join(' '));
  if (!head.factors.length) {
    callout(slide, pptx, 'Aún no hay resultados calculados para esta evaluación.', { x: MX, y: CONTENT_Y, w: W - MX * 2, h: 1.2 });
    return;
  }
  const n = head.factors.length;
  const w = (W - MX * 2 - 0.3 * (n - 1)) / n;
  head.factors.forEach((f, i) => {
    const x = MX + i * (w + 0.3);
    const tone = toneForHigh(f.high.pct);
    card(slide, pptx, { x, y: CONTENT_Y, w, h: 3.6, accent: tone });
    slide.addText(f.label, { x: x + 0.35, y: CONTENT_Y + 0.25, w: w - 0.6, h: 0.45, fontFace: FONT, fontSize: 18, bold: true, color: C.text, margin: 0 });
    slide.addText(pctTxt(f.high.pct), { x: x + 0.35, y: CONTENT_Y + 0.8, w: w - 0.6, h: 1.5, fontFace: FONT, fontSize: 66, bold: true, color: C.ink, valign: 'middle', margin: 0, fit: 'shrink' });
    slide.addText(`${f.high.n} de ${persona(f.high.total)} en riesgo alto o muy alto`, { x: x + 0.35, y: CONTENT_Y + 2.45, w: w - 0.6, h: 0.9, fontFace: FONT, fontSize: 13, color: C.muted, valign: 'top', margin: 0 });
  });
  const top = head.priority[0];
  const cierre = top
    ? `La dimensión con mayor proporción en riesgo alto o muy alto es "${dimName(top.dimension)}" (${pctTxt(top.highRiskPct)}).`
    : 'Ninguna dimensión tiene un 20% o más de trabajadores en riesgo alto o muy alto.';
  callout(slide, pptx, cierre, { x: MX, y: CONTENT_Y + 3.95, w: W - MX * 2, h: 0.95, accent: top ? toneForHigh(top.highRiskPct) : hex(RISK_COLORS.sin_riesgo) });
}

function companyRiskSlide(pptx, payload) {
  const cr = payload.companyRisk;
  if (!cr || !cr.rows || cr.rows.length === 0) return;
  const notes = [
    'Este es el nivel de riesgo de la EMPRESA según el artículo 3 de la Resolución 2764 de 2022: se promedia el puntaje bruto total de los trabajadores, se transforma y se busca en el baremo, por separado para la Forma A y la Forma B.',
    'Es distinto de las gráficas de distribución: aquellas muestran cuántas personas hay en cada nivel; esta tabla da un único nivel para el grupo.',
    'La periodicidad la define únicamente el factor intralaboral.',
  ];
  if (cr.excluidos > 0) notes.push(`${persona(cr.excluidos)} con resultados de una versión anterior de la plataforma no ${cr.excluidos === 1 ? 'entra' : 'entran'} en los factores afectados.`);
  const slide = contentSlide(pptx, 'Nivel de riesgo psicosocial de la empresa', 'Resolución 2764 de 2022, artículo 3', notes.join(' '));
  const headCell = (text, align = 'center') => ({ text, options: { bold: true, color: C.white, fill: { color: C.navy }, align, fontFace: FONT, fontSize: 13 } });
  const cell = (text, opts = {}) => ({ text, options: { color: C.text, fontFace: FONT, fontSize: 13, align: 'center', ...opts } });
  const rows = [
    [headCell('Factor', 'left'), headCell('Forma'), headCell('Personas'), headCell('Puntaje transformado'), headCell('Nivel de riesgo')],
    ...cr.rows.map(r => [
      cell(COMPANY_FACTOR_LABELS[r.factor] || r.factor, { align: 'left', bold: true, color: C.ink }),
      cell(`Forma ${r.form}`),
      cell(String(r.n)),
      cell(fmt1(r.score)),
      cell((RISK_LABELS[r.level] || r.level).toUpperCase(), { bold: true, color: C.ink, fill: { color: hex(RISK_COLORS[r.level] || C.soft) } }),
    ]),
  ];
  const rowH = Math.min(0.44, 3.3 / rows.length);
  slide.addTable(rows, { x: MX, y: CONTENT_Y, w: W - MX * 2, colW: [4.6, 1.6, 1.6, 2.2, 2.13], rowH, border: { type: 'solid', color: C.line, pt: 0.75 }, valign: 'middle', margin: [0.04, 0.12, 0.04, 0.12] });
  const yCall = CONTENT_Y + rowH * rows.length + 0.35;
  if (cr.periodicity) {
    const anual = cr.periodicity === 'anual';
    callout(slide, pptx, anual
      ? 'Próxima evaluación: ANUAL. Al menos una forma tiene nivel intralaboral alto o muy alto; se requiere intervención inmediata en la fuente, dentro del sistema de vigilancia epidemiológica.'
      : 'Próxima evaluación: CADA DOS AÑOS. Ninguna forma tiene nivel intralaboral alto o muy alto. Si aparecen efectos negativos en la salud, el bienestar o el trabajo, debe hacerse anual.',
    { x: MX, y: yCall, w: W - MX * 2, h: Math.min(1.1, CONTENT_Y + CONTENT_H - yCall), accent: hex(anual ? RISK_COLORS.riesgo_alto : RISK_COLORS.sin_riesgo) });
  }
}

function intralaboralSlides(pptx, payload) {
  const agg = payload.aggResults;
  const forms = [
    { form: 'A', data: agg.intralaboralA, who: 'jefes, profesionales y técnicos' },
    { form: 'B', data: agg.intralaboralB, who: 'auxiliares y operarios' },
  ].filter(f => sumCounts(f.data.overall) > 0 || Object.keys(f.data.dimensions).length > 0);
  if (!forms.length) return;

  // 1. Resultado general por forma. Los resultados del primer motor no traen
  // el puntaje total intralaboral: sin él esta diapositiva quedaría en blanco,
  // así que se omite y siguen los dominios y las dimensiones.
  if (forms.some(f => sumCounts(f.data.overall) > 0)) {
    const general = contentSlide(pptx, 'Condiciones intralaborales', 'Resultado general: cómo se distribuyen los trabajadores por nivel de riesgo',
      forms.map(f => templates.generateFormGeneralAnalysis('intralaboral', f.data.overall, `Forma ${f.form}`)).filter(Boolean).join(' ')
        || 'Resultado general del cuestionario intralaboral por forma.');
    const rows = forms.map(f => ({ label: `Forma ${f.form}`, counts: f.data.overall }));
    if (forms.length > 1) rows.push({ label: 'Total', counts: combine(agg.intralaboralA.overall, agg.intralaboralB.overall) });
    riskStackedChart(general, pptx, rows, { x: MX, y: CONTENT_Y, w: 8.2, h: CONTENT_H }, { fontSize: 13 });
    forms.forEach((f, i) => {
      const hs = highShare(f.data.overall);
      if (!hs) return;
      kpi(general, pptx, { x: 9.2, y: CONTENT_Y + i * 2.6, w: W - MX - 9.2, h: 2.35, value: pctTxt(hs.pct), label: `Forma ${f.form} en riesgo alto o muy alto`, detail: `${hs.n} de ${persona(hs.total)} · ${f.who}`, accent: toneForHigh(hs.pct) });
    });
  }

  // 2. Dominios y 3. dimensiones, por forma
  forms.forEach(f => {
    const domainRows = templates.DOMAIN_ORDER.map(k => ({ key: k, label: templates.DOMAIN_DISPLAY_NAMES[k], counts: f.data.domains[k] || {} }))
      .filter(r => sumCounts(r.counts) > 0);
    if (domainRows.length) {
      const ranked = domainRows.map(r => ({ ...r, high: highShare(r.counts) })).sort((a, b) => b.high.pct - a.high.pct);
      const slide = contentSlide(pptx, `Dominios intralaborales · Forma ${f.form}`, `Los cuatro dominios en ${f.who}`,
        ranked.map(r => templates.generateDomainConclusion(r.key, r.counts)).filter(Boolean).join(' ')
          || 'Compare los cuatro dominios: empiece por el que tiene mayor proporción en riesgo alto o muy alto.');
      riskStackedChart(slide, pptx, domainRows, { x: MX, y: CONTENT_Y, w: 8.6, h: CONTENT_H }, { fontSize: 12 });
      const x = 9.5;
      slide.addText('LECTURA', { x, y: CONTENT_Y, w: 3.2, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: C.blue, charSpacing: 2, margin: 0 });
      const peor = ranked[0];
      const mejor = ranked[ranked.length - 1];
      kpi(slide, pptx, { x, y: CONTENT_Y + 0.4, w: W - MX - x, h: 2.1, value: pctTxt(peor.high.pct), label: 'Mayor riesgo alto o muy alto', detail: peor.label, accent: toneForHigh(peor.high.pct) });
      if (ranked.length > 1) {
        kpi(slide, pptx, { x, y: CONTENT_Y + 2.7, w: W - MX - x, h: 2.1, value: pctTxt(mejor.high.pct), label: 'Menor riesgo alto o muy alto', detail: mejor.label, accent: toneForHigh(mejor.high.pct) });
      }
    }

    const dimRows = Object.entries(f.data.dimensions)
      .map(([key, counts]) => ({ key, label: dimName(key), counts, high: highShare(counts) }))
      .filter(r => r.high)
      .sort((a, b) => b.high.pct - a.high.pct);
    if (dimRows.length) {
      const top = dimRows.slice(0, 3).map(r => `${r.label} (${pctTxt(r.high.pct)})`).join(', ');
      // Hasta 10 barras por diapositiva: con las 19 de la Forma A en una sola
      // la letra queda ilegible proyectada.
      const parts = dimRows.length > 10 ? chunk(dimRows, Math.ceil(dimRows.length / 2)) : [dimRows];
      parts.forEach((part, i) => {
        const slide = contentSlide(pptx, `Dimensiones intralaborales · Forma ${f.form}${parts.length > 1 ? ` (${i + 1} de ${parts.length})` : ''}`,
          'Ordenadas de mayor a menor proporción en riesgo alto o muy alto',
          dimensionNotes(part, i === 0));
        riskStackedChart(slide, pptx, part, { x: MX, y: CONTENT_Y - 0.15, w: W - MX * 2, h: CONTENT_H + 0.25 }, { fontSize: 11 });
      });
    }
  });
}

/**
 * Nota del orador de una diapositiva de dimensiones. Lo que afirma depende de
 * los datos: no se llama "protectora" a una dimensión con 20% o más en riesgo
 * alto, ni "prioritaria" a una que está por debajo.
 */
function dimensionNotes(part, isFirst) {
  const piden = part.filter(r => r.high.pct >= 20);
  const out = [];
  if (piden.length) {
    out.push(`Piden atención (20% o más en riesgo alto o muy alto): ${piden.slice(0, 4).map(r => `${r.label} (${pctTxt(r.high.pct)})`).join(', ')}.`);
    if (isFirst) out.push(piden.slice(0, 3).map(r => templates.generateDimensionNarrative(r.key, r.counts)).filter(Boolean).join(' '));
  }
  if (piden.length < part.length) {
    out.push(piden.length
      ? 'Las demás dimensiones de esta diapositiva están por debajo del 20% en riesgo alto o muy alto.'
      : 'Ninguna dimensión de esta diapositiva llega al 20% en riesgo alto o muy alto: son condiciones que hoy no representan una carga para el grupo.');
  }
  return out.filter(Boolean).join(' ');
}

function extralaboralSlide(pptx, payload) {
  const extra = payload.aggResults.extralaboral;
  const dims = templates.EXTRALABORAL_DIMENSIONS
    .map(key => ({ key, label: dimName(key), counts: extra.general.dimensions[key] || {}, high: highShare(extra.general.dimensions[key]) }))
    .filter(r => r.high)
    .sort((a, b) => b.high.pct - a.high.pct);
  const total = sumCounts(extra.general.overall);
  if (!dims.length && !total) return;
  const slide = contentSlide(pptx, 'Condiciones extralaborales', 'Lo que rodea al trabajador fuera del trabajo',
    [templates.generateFormGeneralAnalysis('extralaboral', extra.general.overall, null),
      'La empresa no controla estas condiciones, pero sí puede acompañarlas: horarios, bienestar, educación financiera, apoyo a la familia.']
      .filter(Boolean).join(' '));
  const rows = [];
  if (total) rows.push({ label: 'Total extralaboral', counts: extra.general.overall });
  rows.push(...dims);
  riskStackedChart(slide, pptx, rows, { x: MX, y: CONTENT_Y - 0.1, w: W - MX * 2, h: CONTENT_H + 0.2 }, { fontSize: 12 });
}

function stressSlide(pptx, payload) {
  const estres = payload.aggResults.estres;
  if (!sumCounts(estres.general)) return;
  const typology = Object.entries(payload.stressTypology || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const slide = contentSlide(pptx, 'Síntomas de estrés', 'Lo que los trabajadores ya están sintiendo',
    [...templates.generateStressAnalysis(estres.general, null),
      typology.length ? `El tipo de síntoma que más aporta al puntaje del grupo es "${typology[0][0]}" (${typology[0][1]}%).` : null]
      .filter(Boolean).join(' '));
  const rows = [{ label: 'Total', counts: estres.general }];
  if (sumCounts(estres.formaA) && sumCounts(estres.formaB)) {
    rows.push({ label: 'Forma A', counts: estres.formaA }, { label: 'Forma B', counts: estres.formaB });
  }
  const leftW = typology.length ? 7.4 : W - MX * 2;
  chartTitle(slide, 'Distribución por nivel', { x: MX, y: CONTENT_Y - 0.05, w: leftW });
  riskStackedChart(slide, pptx, rows, { x: MX, y: CONTENT_Y + 0.3, w: leftW, h: CONTENT_H - 0.4 }, { fontSize: 13 });
  if (typology.length) {
    const x = MX + leftW + 0.4;
    chartTitle(slide, 'Aporte por tipo de síntoma (%)', { x, y: CONTENT_Y - 0.05, w: W - MX - x });
    distributionChart(slide, pptx, typology, { x, y: CONTENT_Y + 0.3, w: W - MX - x, h: CONTENT_H - 0.4 }, { horizontal: true, color: hex(RISK_COLORS.riesgo_alto) });
  }
}

function sofiSlide(pptx, payload) {
  const sofi = summarizeSofi(payload.aggResults.sofi);
  // Mismo criterio que el PDF: basta con que alguien lo haya respondido.
  if (!sofi.n) return;
  const conIndice = sumCounts(sofi.indexCounts) > 0;
  const dims = templates.SOFI_DIMENSIONS.filter(k => sofi.dimAverages[k] != null)
    .map(k => [templates.DIMENSION_DISPLAY_NAMES[k] || k.replace(/_/g, ' '), Math.round(sofi.dimAverages[k] * 10) / 10])
    .sort((a, b) => b[1] - a[1]);
  // Sin índice clasificado ni promedios no hay nada que graficar.
  if (!conIndice && !dims.length) return;
  const slide = contentSlide(pptx, 'Fatiga laboral (SOFI-SM)', `Prueba adicional · ${persona(sofi.n)}`,
    [templates.SOFI_INTRO, ...(templates.generateSofiAnalysis(sofi) || [])].filter(Boolean).join(' '));
  if (conIndice) chartTitle(slide, 'Índice global de fatiga por nivel', { x: MX, y: CONTENT_Y - 0.05, w: 5.8 });
  if (conIndice) doughnutChart(slide, pptx, SOFI_ORDER.map(k => [SOFI_LABELS[k], sofi.indexCounts[k] || 0]).filter(e => e[1] > 0),
    { x: MX, y: CONTENT_Y + 0.3, w: 5.8, h: CONTENT_H - 0.4 },
    SOFI_ORDER.filter(k => (sofi.indexCounts[k] || 0) > 0).map(k => hex(SOFI_COLORS[k])));
  if (dims.length) {
    const x = conIndice ? 6.9 : MX;
    chartTitle(slide, 'Promedio por dimensión (0 a 100)', { x, y: CONTENT_Y - 0.05, w: W - MX - x });
    distributionChart(slide, pptx, dims, { x, y: CONTENT_Y + 0.3, w: W - MX - x, h: CONTENT_H - 0.4 }, { horizontal: true, color: C.teal });
  }
}

function copingSlide(pptx, payload) {
  const coping = payload.aggResults.coping;
  if (!sumCounts(coping.overall)) return;
  const slide = contentSlide(pptx, 'Estrategias de afrontamiento (Brief COPE)', `Prueba adicional · ${persona(coping.participantCount)}`,
    'El Brief COPE no hace parte de la batería oficial: describe con qué recursos cuenta el grupo para manejar el estrés. Un nivel alto aquí no es riesgo; es un recurso sobre el cual se pueden apoyar las acciones del plan.');
  const present = COPING_ORDER.filter(k => (coping.overall[k] || 0) > 0);
  chartTitle(slide, 'Nivel general de afrontamiento', { x: MX, y: CONTENT_Y - 0.05, w: 6 });
  doughnutChart(slide, pptx, present.map(k => [COPING_LABELS[k], coping.overall[k]]), { x: MX, y: CONTENT_Y + 0.3, w: 6, h: CONTENT_H - 0.4 },
    present.map(k => COPING_HEX[COPING_ORDER.indexOf(k)]));
  const cats = Object.entries(coping.categories).map(([key, counts]) => ({ label: COPING_CATEGORY_LABELS[key] || templates.DIMENSION_DISPLAY_NAMES[key] || key, counts }));
  if (cats.length) {
    const x = 7.1;
    chartTitle(slide, 'Por tipo de estrategia', { x, y: CONTENT_Y - 0.05, w: W - MX - x });
    riskStackedChart(slide, pptx, cats, { x, y: CONTENT_Y + 0.3, w: W - MX - x, h: CONTENT_H - 0.4 }, { order: COPING_ORDER, labels: COPING_LABELS, colors: COPING_HEX, fontSize: 11 });
  }
}

function prioritySlide(pptx, head) {
  const formaTxt = (f) => (f === 'TODOS' ? 'Extralaboral' : `Forma ${f}`);
  const slide = contentSlide(pptx, 'Dónde intervenir primero', 'Dimensiones con 20% o más de trabajadores en riesgo alto o muy alto',
    head.priority.length
      ? `Estas son las dimensiones que deben entrar primero al plan de acción. ${head.priority.slice(0, 3).map(d => `${dimName(d.dimension)}: ${templates.INTERVENTION_RECOMMENDATIONS[d.dimension] || ''}`).join(' ')}`
      : 'Ninguna dimensión alcanza el 20% en riesgo alto o muy alto. El foco pasa a mantener las condiciones actuales y a las acciones preventivas.');
  if (!head.priority.length) {
    callout(slide, pptx, 'Ninguna dimensión intralaboral o extralaboral tiene un 20% o más de trabajadores en riesgo alto o muy alto. La recomendación es sostener las condiciones actuales y trabajar en prevención.', { x: MX, y: CONTENT_Y, w: W - MX * 2, h: 1.4, accent: hex(RISK_COLORS.sin_riesgo) });
    return;
  }
  const entries = head.priority.map(d => [`${dimName(d.dimension)} · ${formaTxt(d.form)}`, Math.round(d.highRiskPct * 10) / 10]);
  slide.addChart(pptx.ChartType.bar, [{ name: '% en riesgo alto o muy alto', labels: entries.map(e => e[0]), values: entries.map(e => e[1]) }], {
    ...CHART_BASE, x: MX, y: CONTENT_Y - 0.1, w: W - MX * 2, h: CONTENT_H + 0.15, barDir: 'bar', barGapWidthPct: 45,
    chartColors: [hex(RISK_COLORS.riesgo_alto)], catAxisOrientation: 'maxMin', catAxisLabelFontSize: 12,
    valAxisHidden: true, valAxisMinVal: 0, valAxisMaxVal: 100, valGridLine: { style: 'none' }, showLegend: false,
    showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 12, dataLabelColor: C.ink, dataLabelFormatCode: '0.0"%"',
  });
}

function protectiveSlide(pptx, head) {
  if (!head.protective.length) return;
  const formaTxt = (f) => (f === 'TODOS' ? 'Extralaboral' : `Forma ${f}`);
  const slide = contentSlide(pptx, 'Lo que hoy protege al grupo', 'Dimensiones con 60% o más de trabajadores sin riesgo o en riesgo bajo',
    'No todo es riesgo. Estas condiciones son fortalezas de la organización: nómbrelas y pida que se mantengan. Un buen plan de acción se apoya en ellas.');
  const entries = head.protective.map(d => [`${dimName(d.dimension)} · ${formaTxt(d.form)}`, Math.round(d.low.pct * 10) / 10]);
  slide.addChart(pptx.ChartType.bar, [{ name: '% sin riesgo o en riesgo bajo', labels: entries.map(e => e[0]), values: entries.map(e => e[1]) }], {
    ...CHART_BASE, x: MX, y: CONTENT_Y - 0.1, w: W - MX * 2, h: CONTENT_H + 0.15, barDir: 'bar', barGapWidthPct: 45,
    chartColors: [hex(RISK_COLORS.sin_riesgo)], catAxisOrientation: 'maxMin', catAxisLabelFontSize: 12,
    valAxisHidden: true, valAxisMinVal: 0, valAxisMaxVal: 100, valGridLine: { style: 'none' }, showLegend: false,
    showValue: true, dataLabelPosition: 'outEnd', dataLabelFontSize: 12, dataLabelColor: C.ink, dataLabelFormatCode: '0.0"%"',
  });
}

function groupsSlides(pptx, payload) {
  const groups = (payload.evaluationGroups || [])
    .map(g => ({ label: truncate(g.name, 46), counts: combine(g.agg.intralaboralA.overall, g.agg.intralaboralB.overall) }))
    .filter(g => sumCounts(g.counts) > 0);
  if (!groups.length) return;
  chunk(groups, 10).forEach((part, i, all) => {
    const slide = contentSlide(pptx, `Resultado intralaboral por evaluación${all.length > 1 ? ` (${i + 1} de ${all.length})` : ''}`, 'Cada barra es una de las evaluaciones que componen este consolidado',
      'Compare los grupos entre sí. Solo aparecen los que tienen 5 o más personas evaluadas; los demás cuentan en el total pero no se muestran por separado, para proteger la confidencialidad.');
    riskStackedChart(slide, pptx, part, { x: MX, y: CONTENT_Y - 0.1, w: W - MX * 2, h: CONTENT_H + 0.2 }, { fontSize: 11 });
  });
}

function planSlides(pptx, payload) {
  const blocks = rankInterventionPlan(payload.aggResults);
  chunk(blocks, 2).forEach((pair, i, all) => {
    const slide = contentSlide(pptx, `Plan de intervención${all.length > 1 ? ` (${i + 1} de ${all.length})` : ''}`, 'Ordenado de mayor a menor proporción de trabajadores en riesgo alto o muy alto',
      `${pair.map(b => `${b.title}: ${b.plan.objetivo}`).join(' ')} Cierre cada bloque preguntando quién será el responsable y en qué fecha se revisa.`);
    const w = (W - MX * 2 - 0.4) / 2;
    pair.forEach((b, j) => {
      const x = MX + j * (w + 0.4);
      const tone = b.high ? toneForHigh(b.high.pct) : C.muted;
      card(slide, pptx, { x, y: CONTENT_Y, w, h: CONTENT_H, accent: tone });
      slide.addText(b.title, { x: x + 0.3, y: CONTENT_Y + 0.15, w: w - 2.2, h: 0.6, fontFace: FONT, fontSize: 17, bold: true, color: C.ink, valign: 'middle', margin: 0, fit: 'shrink' });
      if (b.high) {
        slide.addText([
          { text: pctTxt(b.high.pct), options: { bold: true, fontSize: 18, color: C.ink, breakLine: true } },
          { text: 'en riesgo alto o muy alto', options: { fontSize: 9, color: C.muted } },
        ], { x: x + w - 1.85, y: CONTENT_Y + 0.12, w: 1.7, h: 0.66, fontFace: FONT, align: 'right', valign: 'middle', margin: 0 });
      }
      slide.addText(b.plan.objetivo, { x: x + 0.3, y: CONTENT_Y + 0.85, w: w - 0.5, h: 0.95, fontFace: FONT, fontSize: 12, italic: true, color: C.text, valign: 'top', margin: 0, fit: 'shrink' });
      bullets(slide, b.plan.acciones, { x: x + 0.3, y: CONTENT_Y + 1.9, w: w - 0.5, h: CONTENT_H - 2.05, fontSize: 13 });
    });
  });
}

function recommendationsSlides(pptx, payload) {
  const seguimiento = seguimientoText(payload.companyRisk);
  const items = (Array.isArray(payload.texts && payload.texts.recomendaciones) ? payload.texts.recomendaciones : [])
    .map(p => String(p || '').trim()).filter(Boolean)
    // Igual que el PDF: el "cada 12 meses" de la plantilla se reemplaza por la periodicidad legal.
    .map(p => (seguimiento && p === templates.SEGUIMIENTO_12_MESES ? seguimiento : p));
  if (!items.length) return;
  chunk(items, 5).forEach((part, i, all) => {
    const slide = contentSlide(pptx, `Recomendaciones${all.length > 1 ? ` (${i + 1} de ${all.length})` : ''}`, 'Con base en los resultados obtenidos',
      'Estas son las recomendaciones del informe (las mismas que el profesional puede editar antes de generarlo). Léalas como compromisos, no como sugerencias.');
    part.forEach((text, j) => {
      const y = CONTENT_Y + j * 1.0;
      const n = i * 5 + j + 1;
      slide.addShape(pptx.ShapeType.ellipse, { x: MX, y: y + 0.12, w: 0.5, h: 0.5, fill: { color: C.blue }, line: { color: C.blue, width: 0 } });
      slide.addText(String(n), { x: MX, y: y + 0.12, w: 0.5, h: 0.5, fontFace: FONT, fontSize: 14, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0 });
      slide.addText(truncate(text, 330), { x: MX + 0.75, y, w: W - MX * 2 - 0.75, h: 0.9, fontFace: FONT, fontSize: 14, color: C.text, valign: 'middle', margin: 0, fit: 'shrink' });
    });
  });
}

function conclusionsSlide(pptx, payload, head) {
  const cr = payload.companyRisk;
  const points = [
    `Se evaluaron ${head.pop.total} trabajadores de ${payload.evaluation.company_name}${head.coverage != null && head.coverage < 100 ? ` (cobertura del ${pctTxt(head.coverage)})` : ''}.`,
    ...head.factors.map(f => `${f.label}: ${pctTxt(f.high.pct)} de los trabajadores en riesgo alto o muy alto.`),
  ];
  if (head.priority.length) {
    points.push(`Prioridad de intervención: ${uniqueNames(head.priority, 3).join(', ')}.`);
  } else {
    points.push('Ninguna dimensión alcanza el 20% en riesgo alto o muy alto: el foco es mantener y prevenir.');
  }
  if (head.protective.length) points.push(`Fortalezas a mantener: ${uniqueNames(head.protective, 3).join(', ')}.`);
  if (cr && cr.periodicity) points.push(`Próxima evaluación: ${cr.periodicity === 'anual' ? 'anual' : 'cada dos años'} (Resolución 2764 de 2022, artículo 3).`);
  const conclusiones = (Array.isArray(payload.texts && payload.texts.conclusiones) ? payload.texts.conclusiones : []).filter(Boolean).join(' ');
  const slide = contentSlide(pptx, 'Conclusiones', 'Lo que nos llevamos de esta medición',
    conclusiones || 'Cierre con las tres ideas principales y pase a acordar responsables y fechas.');
  bullets(slide, points, { x: MX + 0.1, y: CONTENT_Y, w: W - MX * 2 - 0.2, h: CONTENT_H, fontSize: 18 });
}

function closingSlide(pptx, payload) {
  const { evaluator } = payload;
  const slide = pptx.addSlide({ masterName: 'SECTION' });
  slide.addText('GRACIAS', { x: MX, y: 2.45, w: W - MX * 2, h: 0.45, fontFace: FONT, fontSize: 14, color: 'B9DCE8', charSpacing: 3, bold: true, margin: 0 });
  slide.addText('¿Preguntas?', { x: MX, y: 3.3, w: W - MX * 2, h: 1.0, fontFace: FONT, fontSize: 40, bold: true, color: C.white, valign: 'top', margin: 0 });
  slide.addText([evaluator.fullName, evaluator.title, evaluator.license ? `T.P. No. ${evaluator.license}` : null, evaluator.email].filter(Boolean).join('\n'),
    { x: MX, y: 4.7, w: W - MX * 2, h: 1.4, fontFace: FONT, fontSize: 14, color: 'D9ECF3', valign: 'top', margin: 0 });
  slide.addNotes('Antes de cerrar, acuerde con la empresa el responsable del plan de acción y la fecha de la primera revisión de avance.');
}

// ------------------------------------------------------------
// Ensamble
// ------------------------------------------------------------

/**
 * @param {object} payload - el mismo objeto que recibe generateOrganizationalPDF
 * @returns {PptxGenJS} presentación lista para `.write({ outputType: 'nodebuffer' })`
 */
function buildOrganizationalPresentation(rawPayload) {
  // Solo los textos escritos por personas; las cifras no se tocan.
  const payload = {
    ...rawPayload,
    evaluation: cleanDeep(rawPayload.evaluation),
    evaluator: cleanDeep(rawPayload.evaluator),
    texts: cleanDeep(rawPayload.texts),
    evaluationGroups: (rawPayload.evaluationGroups || []).map(g => ({ ...g, name: stripControl(g.name) })),
  };
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = payload.evaluator.fullName || BRAND_NAME;
  pptx.company = BRAND_NAME;
  pptx.title = `Resultados riesgo psicosocial - ${payload.evaluation.company_name}`;
  pptx.subject = 'Evaluación de factores de riesgo psicosocial';
  pptx.theme = { headFontFace: FONT, bodyFontFace: FONT };
  defineMasters(pptx, `${payload.evaluation.company_name} · Evaluación de factores de riesgo psicosocial`);

  // Todo el texto se marca como español: sin esto PowerPoint lo revisa como
  // inglés y subraya en rojo cada palabra cuando el psicólogo edita.
  const addSlide = pptx.addSlide.bind(pptx);
  pptx.addSlide = (...args) => {
    const slide = addSlide(...args);
    const addText = slide.addText.bind(slide);
    slide.addText = (text, options = {}) => addText(cleanDeep(text), { lang: 'es-CO', ...options });
    const addNotes = slide.addNotes.bind(slide);
    slide.addNotes = (notes) => addNotes(stripControl(String(notes || '')));
    // Las etiquetas de las gráficas vienen de datos libres (nivel de estudios,
    // tipo de contrato de un Excel de cliente) y van al XML y a la hoja embebida.
    const addChart = slide.addChart.bind(slide);
    slide.addChart = (type, data, options) => addChart(type, cleanDeep(data), options);
    const addTable = slide.addTable.bind(slide);
    slide.addTable = (rows, options) => addTable(cleanDeep(rows), options);
    return slide;
  };

  const head = buildHeadline(payload);

  coverSlide(pptx, payload);
  agendaSlide(pptx, [
    { title: 'Por qué medimos', detail: 'Marco legal, propósito y confidencialidad' },
    { title: 'A quiénes evaluamos', detail: 'Población, cobertura y perfil sociodemográfico' },
    { title: 'Resultados', detail: 'Condiciones intralaborales, extralaborales y síntomas de estrés' },
    { title: 'Dónde intervenir primero', detail: 'Dimensiones prioritarias y factores protectores' },
    { title: 'Plan de acción', detail: 'Intervención, recomendaciones y próxima evaluación' },
  ]);
  whySlide(pptx, payload);
  instrumentSlide(pptx);
  populationSlide(pptx, payload, head);
  demographicSlides(pptx, payload);

  sectionSlide(pptx, 'RESULTADOS', 'Qué encontramos',
    'A partir de aquí todos los resultados son de grupo. Los colores significan lo mismo en todas las gráficas: verde es favorable, rojo exige intervención.');
  headlineSlide(pptx, payload, head);
  companyRiskSlide(pptx, payload);
  intralaboralSlides(pptx, payload);
  extralaboralSlide(pptx, payload);
  stressSlide(pptx, payload);
  sofiSlide(pptx, payload);
  copingSlide(pptx, payload);
  groupsSlides(pptx, payload);

  sectionSlide(pptx, 'PLAN DE ACCIÓN', 'Qué vamos a hacer',
    'El diagnóstico solo sirve si termina en acciones con responsable y fecha. Esta parte es para acordarlas con la empresa.');
  prioritySlide(pptx, head);
  protectiveSlide(pptx, head);
  planSlides(pptx, payload);
  recommendationsSlides(pptx, payload);
  conclusionsSlide(pptx, payload, head);
  closingSlide(pptx, payload);
  return pptx;
}

module.exports = {
  coverContent,
  buildOrganizationalPresentation,
  buildHeadline,
  rankInterventionPlan,
  imageSize,
};
