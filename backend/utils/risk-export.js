/**
 * Nivel de riesgo por persona para el Excel de Resultados.
 *
 * Pedido de Shaddai (2026-12-17): la psicóloga necesita, por persona, el nivel en
 * intralaboral, extralaboral y estrés —y el de cada dominio y dimensión— para
 * ubicar los casos a intervenir. Antes el Excel traía una sola columna ("nivel de
 * riesgo general"), que en realidad era solo el total intralaboral.
 *
 * Lee las filas ya calculadas de `results`; no recalcula nada.
 */
const templates = require('./report-templates');

const TOTALS = {
  intralaboral: 'puntaje_total_intralaboral',
  extralaboral: 'puntaje_total_extralaboral',
  estres: 'puntaje_total_estres',
};

/**
 * Columnas del detalle, en el orden del informe: cada dominio intralaboral con
 * sus dimensiones (Forma A ∪ Forma B), el total intralaboral, las dimensiones
 * extralaborales, el total extralaboral y el estrés.
 * @returns {Array<{key: string, label: string}>}
 */
function riskDetailColumns() {
  const cols = [];
  const name = k => templates.DIMENSION_DISPLAY_NAMES[k] || k;
  for (const domain of templates.DOMAIN_ORDER) {
    cols.push({ key: `${domain}_total`, label: `Dominio: ${templates.DOMAIN_DISPLAY_NAMES[domain]}` });
    const dims = [...new Set([
      ...(templates.DOMAIN_DIMENSIONS[domain].A || []),
      ...(templates.DOMAIN_DIMENSIONS[domain].B || []),
    ])];
    dims.forEach(k => cols.push({ key: k, label: name(k) }));
  }
  cols.push({ key: TOTALS.intralaboral, label: 'TOTAL INTRALABORAL' });
  templates.EXTRALABORAL_DIMENSIONS.forEach(k => cols.push({ key: k, label: `Extralaboral: ${name(k)}` }));
  cols.push({ key: TOTALS.extralaboral, label: 'TOTAL EXTRALABORAL' });
  cols.push({ key: TOTALS.estres, label: 'ESTRÉS' });
  return cols;
}

const BATTERY_TYPES = new Set(['intralaboral_a', 'intralaboral_b', 'extralaboral', 'estres']);

/**
 * @param {Array<{questionnaire_type: string, results: any}>} rows - filas de `results` de UNA persona
 * @param {'A'|'B'|null} formType - forma asignada; solo decide si la persona tiene
 *   filas de las DOS formas (borrador de la forma anterior, "forma fantasma"):
 *   sin esto ganaba la última fila que devolviera Postgres, distinta en cada export.
 * @returns {{ totals: Object<string,string|null>, totalScores: Object<string,number|null>, detail: Object<string,string>, scores: Object<string,number> }}
 */
function extractRisk(rows = [], formType = null) {
  const detail = {};
  // Puntaje transformado (0-100) que se compara con el baremo; pedido Shaddai
  // 2026-12-18 para ver qué tan cerca del corte quedó cada persona.
  const scores = {};
  const tipos = new Set(rows.map(r => r.questionnaire_type));
  const ambas = tipos.has('intralaboral_a') && tipos.has('intralaboral_b');
  const descartar = ambas && (formType === 'A' || formType === 'B')
    ? (formType === 'A' ? 'intralaboral_b' : 'intralaboral_a')
    : (ambas ? 'intralaboral_a' : null);
  for (const row of rows) {
    if (!BATTERY_TYPES.has(row.questionnaire_type)) continue;
    if (row.questionnaire_type === descartar) continue;
    let parsed;
    try {
      parsed = typeof row.results === 'string' ? JSON.parse(row.results) : (row.results || []);
    } catch (e) { continue; }
    if (!Array.isArray(parsed)) continue;
    for (const d of parsed) {
      if (d && d.dimension && d.riskLevel) {
        detail[d.dimension] = d.riskLevel;
        if (typeof d.transformedScore === 'number' && Number.isFinite(d.transformedScore)) scores[d.dimension] = d.transformedScore;
        else delete scores[d.dimension];
      }
    }
  }
  return {
    totals: {
      intralaboral: detail[TOTALS.intralaboral] || null,
      extralaboral: detail[TOTALS.extralaboral] || null,
      estres: detail[TOTALS.estres] || null,
    },
    totalScores: {
      intralaboral: scores[TOTALS.intralaboral] ?? null,
      extralaboral: scores[TOTALS.extralaboral] ?? null,
      estres: scores[TOTALS.estres] ?? null,
    },
    detail,
    scores,
  };
}

module.exports = { riskDetailColumns, extractRisk };
