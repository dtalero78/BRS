/**
 * Nivel de riesgo psicosocial de la EMPRESA (no de cada persona), según el
 * parágrafo del artículo 3 de la Resolución 2764 de 2022:
 *
 *   "se debe establecer el promedio del puntaje bruto total de los trabajadores",
 *   transformarlo con la fórmula del Manual del Usuario de la Batería e
 *   "identificar el nivel de riesgo en los baremos". Según el mismo parágrafo, el
 *   intralaboral se calcula por separado para la Forma A y la Forma B, y si
 *   cualquiera de las dos queda en riesgo alto o muy alto la evaluación es anual;
 *   con riesgo intralaboral medio o bajo, cada dos años. Aplicar el mismo
 *   procedimiento al extralaboral, al estrés y al general es decisión de este
 *   informe, no texto de la norma.
 *
 * Los factores de transformación son los mismos del motor (calculate-results.js):
 * un total válido siempre usa el factor completo, porque las dimensiones
 * condicionales que no aplican entran con puntaje 0 sobre su máximo.
 *   - Intralaboral: Forma A 492, Forma B 388 (Tabla 25).
 *   - Extralaboral: 124 (Tabla 14). Baremo de jefes con Forma A, de auxiliares con B.
 *   - Estrés: 61.16 sobre el puntaje ponderado. Baremo por grupo ocupacional (Tabla 6).
 *   - General intra + extra: Forma A 616, Forma B 512 (Tabla 34).
 *
 * Solo entran personas con el total válido de ese cuestionario (rawScore no nulo):
 * un total "no calculable" no tiene puntaje bruto que promediar.
 */
const { BAREMOS_BRS, getRiskLevel } = require('./baremos-completos');

const FACTORS = {
  intra: { A: 492, B: 388 },
  extra: 124,
  estres: 61.16,
  general: { A: 616, B: 512 },
};

const BAREMOS = {
  intra: { A: BAREMOS_BRS.intralaboral_forma_a.puntaje_total, B: BAREMOS_BRS.intralaboral_forma_b.puntaje_total },
  extra: { A: BAREMOS_BRS.extralaboral_jefes.total, B: BAREMOS_BRS.extralaboral_auxiliares.total },
  estres: { A: BAREMOS_BRS.estres_jefes, B: BAREMOS_BRS.estres_auxiliares },
  general: { A: BAREMOS_BRS.puntaje_total_general.forma_a_extralaboral, B: BAREMOS_BRS.puntaje_total_general.forma_b_extralaboral },
};

const HIGH = new Set(['riesgo_alto', 'riesgo_muy_alto']);

// Un decimal por redondeo, igual que transformScore del motor (Manual, Paso 3):
// con otro redondeo el puntaje cae en los huecos de 0.1 de los baremos.
function transform(raw, factor) {
  return Math.round((raw / factor) * 100 * 10) / 10;
}

/**
 * Puntaje bruto total de una fila, o:
 *  - null si el total no es calculable (no hay puntaje que promediar);
 *  - INCONSISTENTE si el bruto guardado no corresponde al factor completo.
 * Lo segundo pasa con resultados calculados antes del 2026-07-20: el motor de
 * entonces sacaba del denominador las dimensiones sin respuestas, así que un
 * total "válido" podía venir de un cuestionario incompleto. Promediar ese bruto
 * sobre 492/388 bajaría el nivel de la empresa (y podía cambiar anual → cada dos
 * años). Se detecta comparando bruto/factor con el transformado guardado.
 */
const INCONSISTENTE = Symbol('inconsistente');
function totalRaw(row, dimension, factor) {
  const parsed = typeof row.results === 'string' ? JSON.parse(row.results) : (row.results || []);
  // Sin fila de total (el primer motor, sep-2025 a feb-2026, no la escribía):
  // tampoco se puede usar, pero NO es "no calculable por preguntas sin
  // responder". Se trata como resultado de una versión anterior.
  if (!Array.isArray(parsed)) return INCONSISTENTE;
  const item = parsed.find(r => r && r.dimension === dimension);
  if (!item) return INCONSISTENTE;
  const raw = item.rawScore;
  if (!(typeof raw === 'number' && Number.isFinite(raw))) return null;
  const stored = item.transformedScore;
  if (typeof stored === 'number' && Math.abs((raw / factor) * 100 - stored) > 0.06) return INCONSISTENTE;
  return raw;
}

function levelFor(values, factor, baremo) {
  if (values.length === 0) return null;
  const avgRaw = values.reduce((s, v) => s + v, 0) / values.length;
  const score = transform(avgRaw, factor);
  return { n: values.length, avgRaw: Math.round(avgRaw * 100) / 100, score, level: getRiskLevel(score, baremo) };
}

/**
 * @param {Array<{participant_evaluation_id, questionnaire_type, results}>} allResults
 * @returns {{ rows: Array<{factor, form, n, avgRaw, score, level}>, periodicity: 'anual'|'bienal'|null, sinForma: number, excluidos: number, noCalculables: {A: {intra, extra, estres}, B: {intra, extra, estres}} }}
 */
function computeCompanyRiskLevel(allResults = []) {
  const byPe = new Map();
  for (const row of allResults) {
    const pe = row.participant_evaluation_id;
    if (!byPe.has(pe)) byPe.set(pe, {});
    const p = byPe.get(pe);
    if (!p.has) p.has = new Set();
    const tipo = row.questionnaire_type;
    p.has.add(tipo.startsWith('intralaboral') ? 'intra' : tipo === 'extralaboral' ? 'extra' : tipo);
    if (row.questionnaire_type === 'intralaboral_a') { p.form = 'A'; p.intra = totalRaw(row, 'puntaje_total_intralaboral', FACTORS.intra.A); }
    else if (row.questionnaire_type === 'intralaboral_b') { p.form = 'B'; p.intra = totalRaw(row, 'puntaje_total_intralaboral', FACTORS.intra.B); }
    else if (row.questionnaire_type === 'extralaboral') p.extra = totalRaw(row, 'puntaje_total_extralaboral', FACTORS.extra);
    else if (row.questionnaire_type === 'estres') p.estres = totalRaw(row, 'puntaje_total_estres', FACTORS.estres);
  }

  // Personas con algún total guardado con reglas viejas: no entran en ese factor.
  let excluidos = 0;
  for (const p of byPe.values()) {
    let alguno = false;
    for (const k of ['intra', 'extra', 'estres']) {
      if (p[k] === INCONSISTENTE) { p[k] = null; alguno = true; if (!p.inc) p.inc = new Set(); p.inc.add(k); }
    }
    if (alguno) excluidos++;
  }

  const buckets = { A: { intra: [], extra: [], estres: [], general: [] }, B: { intra: [], extra: [], estres: [], general: [] } };
  let sinForma = 0;
  // Personas que respondieron el cuestionario pero cuyo total es "no
  // calculable" (alguna dimensión con preguntas sin responder, Manual). Sin
  // esta cuenta, la tabla mostraba n distintos por factor dentro de la misma
  // forma (Petroworks: Forma A intralaboral 77, extralaboral y estrés 78) sin
  // ninguna explicación.
  const noCalculables = { A: { intra: 0, extra: 0, estres: 0 }, B: { intra: 0, extra: 0, estres: 0 } };
  for (const p of byPe.values()) {
    if (p.form) {
      for (const k of ['intra', 'extra', 'estres']) {
        if (p.has.has(k) && p[k] == null && !(p.inc && p.inc.has(k))) noCalculables[p.form][k]++;
      }
    }
    // Sin intralaboral no se sabe qué baremo de extralaboral y estrés le toca
    // (jefes o auxiliares): esa persona no entra en el nivel por forma.
    if (!p.form) {
      if (p.extra != null || p.estres != null) sinForma++;
      continue;
    }
    const b = buckets[p.form];
    if (p.intra != null) b.intra.push(p.intra);
    if (p.extra != null) b.extra.push(p.extra);
    if (p.estres != null) b.estres.push(p.estres);
    if (p.intra != null && p.extra != null) b.general.push(p.intra + p.extra);
  }

  const rows = [];
  for (const factor of ['intra', 'extra', 'estres', 'general']) {
    for (const form of ['A', 'B']) {
      const f = typeof FACTORS[factor] === 'number' ? FACTORS[factor] : FACTORS[factor][form];
      const r = levelFor(buckets[form][factor], f, BAREMOS[factor][form]);
      if (r) rows.push({ factor, form, ...r });
    }
  }

  // La periodicidad la decide SOLO el intralaboral, por forma (art. 3).
  const intraRows = rows.filter(r => r.factor === 'intra');
  const periodicity = intraRows.length === 0 ? null
    : intraRows.some(r => HIGH.has(r.level)) ? 'anual' : 'bienal';

  return { rows, periodicity, sinForma, excluidos, noCalculables };
}

module.exports = { computeCompanyRiskLevel, FACTORS };
