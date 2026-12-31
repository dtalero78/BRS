/**
 * Tema visual de los informes PDF: colores, letra, márgenes y bloques de
 * página (portada, títulos, párrafos, tarjetas, encabezado y pie).
 *
 * Sigue el diseño del informe de condiciones de salud de BSL Utilidades
 * (templates/informe_pdf.html), para que ambos documentos se vean de la misma
 * familia. Aquí no va ningún texto del informe ni ninguna cifra.
 *
 * Convención: cada bloque dibuja desde doc.y, con el alto MEDIDO del texto, y
 * deja doc.x en el margen y doc.y debajo de lo que dibujó. Nada reserva alturas
 * a ojo: eso era lo que cortaba textos y dejaba páginas casi vacías.
 */
const path = require('path');

const COLORS = {
  blue: '#00668e',
  teal: '#03978f',
  green: '#047857',
  text: '#1f2937',
  soft: '#4a5568',
  faint: '#5a6779',
  line: '#e2e8f0',
  bg: '#f5f8fa',
  track: '#e8eef3',
  noData: '#a9b5c2',
  callout: '#eef7f3'
};

// Inter recortada a los caracteres latinos y sin kerning, que juntaba la coma
// con las cifras (licencia OFL en assets/fonts). La
// Helvetica estándar de PDFKit solo cubre WinAnsi e imprimía basura con otros.
const FONT = { regular: 'Inter', semi: 'Inter-SemiBold', bold: 'Inter-Bold' };
const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');

const MARGINS = { top: 74, bottom: 58, left: 50, right: 50 };

function createReportDoc(PDFDocument) {
  // bufferPages: el encabezado y el pie se escriben al final, con el total de páginas.
  const doc = new PDFDocument({
    size: 'A4', margins: { ...MARGINS }, bufferPages: true,
    // Sin letra inicial: si se pasa aquí el archivo, PDFKit no reconoce después
    // el nombre registrado y vuelve a abrir la letra en cada texto (10 veces
    // más lento y el doble de memoria).
    font: null
  });
  doc.registerFont(FONT.regular, path.join(FONT_DIR, 'Inter-Regular.ttf'));
  doc.registerFont(FONT.semi, path.join(FONT_DIR, 'Inter-SemiBold.ttf'));
  doc.registerFont(FONT.bold, path.join(FONT_DIR, 'Inter-Bold.ttf'));
  doc.font(FONT.regular);
  return doc;
}

const left = doc => doc.page.margins.left;
const contentWidth = doc => doc.page.width - doc.page.margins.left - doc.page.margins.right;
const bottomLimit = doc => doc.page.height - doc.page.margins.bottom;
const atPageTop = doc => doc.y <= doc.page.margins.top + 1;

function ensureSpace(doc, needed) {
  if (doc.y + needed > bottomLimit(doc) && !atPageTop(doc)) {
    doc.addPage();
    doc.x = left(doc);
    return true;
  }
  return false;
}

function setText(doc, { size = 9.5, font = FONT.regular, color = COLORS.text } = {}) {
  return doc.font(font).fontSize(size).fillColor(color);
}

// Un texto pegado desde un Mac o un PDF trae la tilde como carácter aparte, que
// se montaría sobre la letra vecina.
const str = text => String(text).normalize('NFC');

function measure(doc, text, width, style = {}) {
  setText(doc, style);
  return doc.heightOfString(str(text), { width, lineGap: style.lineGap || 0, characterSpacing: style.spacing || 0 });
}

function write(doc, text, x, y, width, style = {}) {
  setText(doc, style);
  doc.text(str(text), x, y, {
    width, align: style.align || 'left', lineGap: style.lineGap || 0, characterSpacing: style.spacing || 0
  });
}

function roundedRect(doc, x, y, w, h, r, fill) {
  if (w <= 0 || h <= 0) return;
  doc.roundedRect(x, y, w, h, Math.min(r, w / 2, h / 2)).fill(fill);
}

function brandGradient(doc, x, y, w) {
  // El extremo es más oscuro que `teal`: encima va texto blanco pequeño.
  return doc.linearGradient(x, y, x + Math.max(w, 1), y).stop(0, COLORS.blue).stop(1, '#027f78');
}

// ---------------------------------------------------------------- títulos

// Título de sección: fluye en la página actual y solo salta si no caben el
// título y el comienzo de su contenido (`space`).
function sectionTitle(doc, title, { space = 110 } = {}) {
  const w = contentWidth(doc);
  const style = { size: 17, font: FONT.bold, color: COLORS.blue };
  const h = measure(doc, title, w, style);
  if (!ensureSpace(doc, 20 + h + space) && !atPageTop(doc)) doc.y += 20;
  const x = left(doc);
  const y = doc.y;
  write(doc, title, x, y, w, style);
  doc.moveTo(x, y + h + 5).lineTo(x + w, y + h + 5).lineWidth(2).strokeColor(COLORS.teal).stroke();
  doc.x = x;
  doc.y = y + h + 17;
}

// Apertura de capítulo: banda de color y, si la hay, la introducción de la
// sección como bajada. Salta de página salvo que quede `space` libre: forzar el
// salto siempre dejaba páginas con una sola línea.
function chapter(doc, title, intro, { space = 330 } = {}) {
  if (!ensureSpace(doc, space) && !atPageTop(doc)) doc.y += 18;
  const x = left(doc);
  const w = contentWidth(doc);
  const pad = 20;
  const inner = w - pad * 2;
  const tStyle = { size: 20, font: FONT.bold, color: '#ffffff' };
  const iStyle = { size: 9.5, color: '#ffffff', lineGap: 2 };
  const th = measure(doc, title, inner, tStyle);
  const ih = intro ? measure(doc, intro, inner, iStyle) + 8 : 0;
  const y = doc.y;
  const h = pad * 2 + th + ih - 4;
  roundedRect(doc, x, y, w, h, 10, brandGradient(doc, x, y, w));
  write(doc, title, x + pad, y + pad - 2, inner, tStyle);
  if (intro) write(doc, intro, x + pad, y + pad - 2 + th + 8, inner, iStyle);
  doc.x = x;
  doc.y = y + h + 18;
}

// `space`: alto de lo que sigue y debe quedar en la misma página. Si lo que
// sigue es una tabla o unas barras apiladas, pasarles el título como `heading`:
// ellas sí conocen su alto.
function subheading(doc, text, { size = 13, color = COLORS.blue, space = 60, before = 8, after = 6 } = {}) {
  const w = contentWidth(doc);
  const style = { size, font: FONT.semi, color };
  const h = measure(doc, text, w, style);
  if (!ensureSpace(doc, before + h + after + space) && !atPageTop(doc)) doc.y += before;
  const y = doc.y;
  write(doc, text, left(doc), y, w, style);
  doc.x = left(doc);
  doc.y = y + h + after;
}

// ---------------------------------------------------------------- texto

function paragraph(doc, text, opts = {}) {
  if (!text) return;
  const { size = 9.5, color = COLORS.soft, font = FONT.regular, after = 7, align = 'justify', lineGap = 2 } = opts;
  const w = contentWidth(doc);
  const h = measure(doc, text, w, { size, font, lineGap });
  // Un párrafo largo puede partirse, pero no dejar una línea suelta al pie.
  ensureSpace(doc, Math.min(h, size * 4.2));
  write(doc, text, left(doc), doc.y, w, { size, font, color, align, lineGap });
  doc.x = left(doc);
  doc.y += after;
}

/**
 * Lista de viñetas. Cada item: string, o { label, text } con la etiqueta en
 * negrita. `numbered` pone el número en un círculo.
 */
function list(doc, items, { numbered = false, marker = true, size = 9.5, gap = 4, after = 6, indent = 0 } = {}) {
  const x0 = left(doc) + indent;
  const markW = numbered ? 24 : marker ? 13 : 0;
  const w = contentWidth(doc) - indent - markW;
  const lineGap = 2;
  items.forEach((item, i) => {
    const label = typeof item === 'object' ? item.label : null;
    const text = typeof item === 'object' ? item.text : String(item);
    const h = measure(doc, `${label || ''}${text}`, w, { size, lineGap, font: label ? FONT.semi : FONT.regular });
    ensureSpace(doc, Math.max(Math.min(h, size * 6), numbered ? 17 : 0));
    const y = doc.y;
    if (numbered) {
      doc.circle(x0 + 8, y + 6, 8).fill(COLORS.blue);
      write(doc, i + 1, x0, y + 2, 16, { size: 7.5, font: FONT.bold, color: '#ffffff', align: 'center' });
    } else if (marker) {
      doc.circle(x0 + 4, y + size * 0.62, 1.9).fill(COLORS.teal);
    }
    if (label) {
      setText(doc, { size, font: FONT.semi, color: COLORS.text });
      doc.text(str(label), x0 + markW, y, { width: w, continued: true, lineGap });
      setText(doc, { size, color: COLORS.soft });
      doc.text(str(text), { width: w, lineGap });
    } else {
      write(doc, text, x0 + markW, y, w, { size, color: COLORS.soft, lineGap });
    }
    doc.y = Math.max(doc.y, numbered && doc.y > y ? y + 17 : 0) + gap;
  });
  doc.x = left(doc);
  doc.y += after;
}

// Caja con borde de color a la izquierda. `keepWith`: alto de la nota que la
// sigue y no debe quedar sola en la página siguiente.
function callout(doc, { title, text, bg = COLORS.callout, accent = COLORS.green, size = 9.5, after = 12, keepWith = 0 }) {
  if (!text) return;
  const x = left(doc);
  const w = contentWidth(doc);
  const inner = w - 30;
  const tStyle = { size: 7.5, font: FONT.bold, color: accent, spacing: 0.8 };
  const bStyle = { size, color: COLORS.text, lineGap: 2 };
  const th = title ? measure(doc, title.toUpperCase(), inner, tStyle) + 4 : 0;
  const bh = measure(doc, text, inner, bStyle);
  const h = th + bh + 20;
  // Un texto escrito por el profesional puede no caber en una página: ahí va
  // como párrafo corrido, que sí se parte.
  if (h > bottomLimit(doc) - doc.page.margins.top) {
    if (title) subheading(doc, title, { size: 11 });
    paragraph(doc, text, { size });
    return;
  }
  ensureSpace(doc, h + keepWith);
  const y = doc.y;
  doc.rect(x, y, w, h).fill(bg);
  doc.rect(x, y, 4, h).fill(accent);
  if (title) write(doc, title.toUpperCase(), x + 17, y + 10, inner, tStyle);
  write(doc, text, x + 17, y + 10 + th, inner, bStyle);
  doc.x = x;
  doc.y = y + h + after;
}

// ---------------------------------------------------------------- tarjetas

// Rejilla de tarjetas: mide cada fila por su tarjeta más alta.
function grid(doc, items, { columns = 2, gap = 10, after = 12 }, measureItem, drawItem) {
  const x0 = left(doc);
  const colW = (contentWidth(doc) - gap * (columns - 1)) / columns;
  for (let i = 0; i < items.length; i += columns) {
    const rowItems = items.slice(i, i + columns);
    const h = Math.max(...rowItems.map(it => measureItem(it, colW)));
    ensureSpace(doc, h);
    const y = doc.y;
    rowItems.forEach((it, ci) => drawItem(it, x0 + ci * (colW + gap), y, colW, h, i + ci));
    doc.x = x0;
    doc.y = y + h + gap;
  }
  doc.y += after - gap;
}

// Cifra grande con su rótulo: [{ value, label }]
function statCards(doc, items, opts = {}) {
  const vStyle = { size: 24, font: FONT.bold, color: COLORS.blue };
  const lStyle = { size: 8.5, color: COLORS.soft, lineGap: 1 };
  grid(doc, items, { columns: 3, ...opts },
    (it, w) => 20 + measure(doc, it.value, w - 28, vStyle) + measure(doc, it.label, w - 28, lStyle),
    (it, x, y, w, h) => {
      doc.rect(x, y, w, h).fill(COLORS.bg);
      doc.rect(x, y, 3, h).fill(COLORS.teal);
      const vh = measure(doc, it.value, w - 28, vStyle);
      write(doc, it.value, x + 16, y + 9, w - 28, vStyle);
      write(doc, it.label, x + 16, y + 9 + vh, w - 28, lStyle);
    });
}

// Rótulo pequeño y valor: [[label, value]]
function infoCards(doc, items, opts = {}) {
  const lStyle = { size: 7, font: FONT.semi, color: COLORS.faint, spacing: 0.5 };
  const vStyle = { size: 10, font: FONT.semi, color: COLORS.blue };
  grid(doc, items, { columns: 2, gap: 8, ...opts },
    ([l, v], w) => 19 + measure(doc, l.toUpperCase(), w - 24, lStyle) + measure(doc, v, w - 24, vStyle),
    ([l, v], x, y, w, h) => {
      roundedRect(doc, x, y, w, h, 6, COLORS.bg);
      const lh = measure(doc, l.toUpperCase(), w - 24, lStyle);
      write(doc, l.toUpperCase(), x + 12, y + 8, w - 24, lStyle);
      write(doc, v, x + 12, y + 11 + lh, w - 24, vStyle);
    });
}

// Insignias en línea, con salto de renglón: [{ text, tone: { bg, fg } }]
function chips(doc, items) {
  const x0 = left(doc);
  const right = x0 + contentWidth(doc);
  const style = { size: 8.5, font: FONT.semi };
  const h = 18;
  ensureSpace(doc, h);
  let x = x0;
  let y = doc.y;
  items.forEach(({ text, tone }) => {
    const w = setText(doc, style).widthOfString(text) + 20;
    if (x > x0 && x + w > right) { x = x0; y += h + 5; }
    roundedRect(doc, x, y, w, h, 9, tone.bg);
    write(doc, text, x + 5, y + 4, w - 10, { ...style, color: tone.fg, align: 'center' });
    x += w + 7;
  });
  doc.x = x0;
  doc.y = y + h + 12;
}

// Texto numerado en tarjetas (objetivos, instrumentos).
function numberedCards(doc, items, { topBorder = false, ...opts } = {}) {
  const tStyle = { size: 9, color: COLORS.soft, lineGap: 1.5 };
  const nW = 26;
  // Una tarjeta no se parte entre páginas: si un texto del profesional no cabe
  // en una, todos van como lista numerada, que sí se parte.
  const cardW = (contentWidth(doc) - 10) / 2 - 24 - nW;
  const maxH = bottomLimit(doc) - doc.page.margins.top - 22;
  if (items.some(it => measure(doc, it, cardW, tStyle) > maxH)) {
    list(doc, items, { numbered: true });
    return;
  }
  grid(doc, items, { columns: 2, ...opts },
    (it, w) => 22 + Math.max(measure(doc, it, w - 24 - nW, tStyle), 20),
    (it, x, y, w, h, i) => {
      if (topBorder) {
        doc.rect(x, y, w, h).fill(COLORS.bg);
        doc.rect(x, y, w, 3).fill(COLORS.teal);
      } else {
        roundedRect(doc, x, y, w, h, 6, COLORS.bg);
      }
      write(doc, i + 1, x + 12, y + 9, nW, { size: 17, font: FONT.bold, color: COLORS.teal });
      write(doc, it, x + 12 + nW, y + 12, w - 24 - nW, tStyle);
    });
}

// ---------------------------------------------------------------- portada

function decodeImage(doc, dataUrl) {
  if (!dataUrl) return null;
  try {
    return doc.openImage(Buffer.from(dataUrl.replace(/^data:image\/[\w.+-]+;base64,/, ''), 'base64'));
  } catch (e) {
    return null; // imagen corrupta: el informe sale sin ella en vez de fallar
  }
}

/**
 * Portada. `eyebrow` va pequeño sobre el título, `subtitle` debajo, y `footer`
 * es [{ strong, lines }] en tarjetas al pie.
 */
function cover(doc, { logo, eyebrow, title, subtitle, note, footer = [] }) {
  const x = left(doc);
  const w = contentWidth(doc);
  const img = decodeImage(doc, logo);
  if (img) {
    // Caja fija: un logo apaisado y uno cuadrado ocupan un alto parecido.
    try { doc.image(img, x, 56, { fit: [170, 74] }); } catch (e) { /* sin logo */ }
  }

  const bx = x + 26;
  const bw = w - 26;
  const blocks = [
    [eyebrow && eyebrow.toUpperCase(), { size: 10, font: FONT.semi, color: COLORS.teal, spacing: 1.2, lineGap: 3 }, 10],
    [title, { size: 34, font: FONT.bold, color: COLORS.blue }, 16],
    [subtitle, { size: 18, font: FONT.semi, color: COLORS.text }, 6],
    [note, { size: 10.5, color: COLORS.faint, lineGap: 2 }, 0]
  ].filter(([t]) => t).map(([t, style, after]) => ({ t, style, after, h: measure(doc, t, bw, style) }));
  const total = blocks.reduce((s, b) => s + b.h + b.after, 0);
  let y = Math.max(170, 370 - total / 2);
  doc.rect(x, y - 4, 6, total + 8).fill(COLORS.teal);
  blocks.forEach(b => {
    write(doc, b.t, bx, y, bw, b.style);
    y += b.h + b.after;
  });

  if (footer.length > 0) {
    const gap = 12;
    const cw = (w - gap * (footer.length - 1)) / footer.length;
    const sStyle = { size: 11.5, font: FONT.semi, color: COLORS.blue };
    const lStyle = { size: 9, color: COLORS.soft, lineGap: 1.5 };
    const hOf = f => 26 + measure(doc, f.strong, cw - 28, sStyle) + f.lines.reduce((s, l) => s + measure(doc, l, cw - 28, lStyle), 0);
    const h = Math.max(...footer.map(hOf));
    const fy = doc.page.height - 74 - h;
    footer.forEach((f, i) => {
      const fx = x + i * (cw + gap);
      roundedRect(doc, fx, fy, cw, h, 8, COLORS.bg);
      let ty = fy + 12;
      write(doc, f.strong, fx + 14, ty, cw - 28, sStyle);
      ty += measure(doc, f.strong, cw - 28, sStyle) + 2;
      f.lines.forEach(l => {
        write(doc, l, fx + 14, ty, cw - 28, lStyle);
        ty += measure(doc, l, cw - 28, lStyle);
      });
    });
  }
  doc.x = x;
}

// ---------------------------------------------------------------- encabezado y pie

/**
 * Encabezado y pie de todas las páginas menos la portada. Se llama una sola
 * vez, al final. `doc.reportMeta = { company, title }` lo fija cada informe.
 */
function addHeadersAndFooters(doc) {
  const { count } = doc.bufferedPageRange();
  const { company = '', title = '' } = doc.reportMeta || {};
  const dateStr = new Date().toLocaleString('es-CO');
  for (let i = 1; i < count; i++) {
    doc.switchToPage(i);
    const x = left(doc);
    const w = contentWidth(doc);
    // Sin margen inferior mientras se escribe el pie: PDFKit agregaría una
    // página nueva al escribir por debajo de él.
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const line = (text, tx, y, tw, style) => {
      setText(doc, style);
      doc.text(text, tx, y, { width: tw, align: style.align || 'left', height: 10, lineBreak: true, ellipsis: true });
    };
    line(company, x, 36, w * 0.58, { size: 8, font: FONT.semi, color: COLORS.blue });
    line(title, x + w * 0.6, 36, w * 0.4, { size: 8, color: COLORS.faint, align: 'right' });
    doc.moveTo(x, 51).lineTo(x + w, 51).lineWidth(0.6).strokeColor(COLORS.line).stroke();
    const fy = doc.page.height - 34;
    line(`Fecha: ${dateStr}`, x, fy, w * 0.5, { size: 7.5, color: COLORS.faint });
    line(`Página ${i + 1} de ${count}`, x + w * 0.5, fy, w * 0.5, { size: 7.5, color: COLORS.faint, align: 'right' });
    doc.page.margins.bottom = savedBottom;
  }
}

module.exports = {
  COLORS, FONT, createReportDoc,
  left, contentWidth, bottomLimit, atPageTop, ensureSpace,
  setText, measure, write, roundedRect, brandGradient,
  sectionTitle, chapter, subheading, paragraph, list, callout,
  grid, statCards, infoCards, chips, numberedCards, decodeImage, cover, addHeadersAndFooters
};
