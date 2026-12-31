/**
 * Quién puede armar qué informe de empresa, y qué le falta por pagar.
 *
 * Lo comparten el informe organizacional, la presentación de PowerPoint
 * (routes/reports.js) y el cobro de la presentación (routes/payments.js). Vive
 * en un solo sitio a propósito: si el checkout y la descarga validaran por
 * separado, alguien podría pagar una presentación que después no le deja bajar.
 */
const db = require('../config/database');
const { getOwnedCompanyIds, isSuperAdmin } = require('../middleware/auth');

const MAX_EVALUATIONS = 60;

/**
 * Valida los ids y trae las evaluaciones, solo si TODAS existen, son del
 * usuario y son de la misma empresa: un informe que mezcle empresas no tiene
 * sentido y filtraría datos.
 *
 * Devuelve `{ http: { status, body } }` o `{ evalIds, rows, principal }`.
 */
async function resolveReportEvaluations(user, evaluationId, evaluationIds) {
  const fail = (status, error) => ({ http: { status, body: { error } } });
  if (!evaluationId) return fail(400, 'evaluationId es requerido');

  const extraIds = Array.isArray(evaluationIds) ? evaluationIds : [];
  // Tope antes de recorrer la lista; solo ids escalares (no arreglos anidados).
  if (extraIds.length > MAX_EVALUATIONS || [evaluationId, ...extraIds].some(v => typeof v !== 'string' && typeof v !== 'number')) {
    return fail(400, 'evaluationIds inválido');
  }
  if ([evaluationId, ...extraIds].some(v => !/^\d{1,9}$/.test(String(v)))) return fail(400, 'evaluationIds inválido');
  const evalIds = [...new Set([evaluationId, ...extraIds].map(v => String(Number(v))))];
  if (evalIds.length > MAX_EVALUATIONS) return fail(400, 'evaluationIds inválido');

  const query = db('evaluations as e')
    .join('companies as c', 'e.company_id', 'c.id')
    .whereIn('e.id', evalIds)
    .select(
      'e.id', 'e.name', 'e.description', 'e.start_date', 'e.end_date', 'e.status', 'e.paid',
      'e.include_coping',
      'e.include_sofi',
      'e.report_text_overrides',
      'e.company_id',
      'c.name as company_name', 'c.nit as company_nit'
    );
  if (!isSuperAdmin(user)) {
    query.whereIn('e.company_id', await getOwnedCompanyIds(user.userId));
  }
  const rows = await query;
  if (rows.length !== evalIds.length || new Set(rows.map(e => e.company_id)).size > 1) {
    return fail(404, 'Evaluación no encontrada');
  }
  return { evalIds, rows, principal: rows.find(e => String(e.id) === evalIds[0]) };
}

/** Nombre de la evaluación en la portada: el suyo, o el del consolidado. */
function reportEvaluationName(rows, principal) {
  return rows.length > 1 ? `Informe consolidado (${rows.length} evaluaciones)` : principal.name;
}

/**
 * Pruebas CON resultados que siguen sin pagar. Las que no tienen resultados no
 * cuentan: no aportan nada al informe. Las evaluaciones que el admin liberó
 * completas (`paid`) tampoco.
 */
async function countUnpaidTests(rows) {
  const ids = rows.filter(e => !e.paid).map(e => e.id);
  if (!ids.length) return 0;
  const row = await db('participant_evaluations as pe')
    .whereIn('pe.evaluation_id', ids)
    .whereNull('pe.paid_at')
    .whereExists(db('results as r').whereRaw('r.participant_evaluation_id = pe.id'))
    .count('* as c')
    .first();
  return parseInt(row.c) || 0;
}

/**
 * Qué cubre una compra de presentación: el conjunto EXACTO de evaluaciones, sin
 * importar el orden. Pagar la de A+B no libera la de A sola ni la de A+B+C: si
 * no, una sola compra con todas las evaluaciones de la empresa las liberaría
 * una por una.
 */
function presentationKey(evalIds) {
  return [...new Set(evalIds.map(Number))].sort((a, b) => a - b).join('-');
}

/**
 * ¿Ya está pagada? La liberación es la orden aprobada misma: no hay una segunda
 * marca que pueda quedar desincronizada de `payments`.
 */
async function isPresentationPurchased(evalIds) {
  const row = await db('payments')
    .where({ kind: 'presentation', presentation_key: presentationKey(evalIds), status: 'approved' })
    .first('id');
  return !!row;
}

/**
 * Orden de esta presentación que Wompi ya recibió y todavía no resuelve (PSE y
 * Bancolombia tardan). Una orden `pending` SIN transacción es solo alguien que
 * abrió el checkout y lo cerró: esa no cuenta, o nadie podría reintentar.
 * Pasadas 24 h se deja de esperar, por si el aviso final nunca llegó.
 */
async function findPaymentInProcess(evalIds) {
  const row = await db('payments')
    .where({ kind: 'presentation', presentation_key: presentationKey(evalIds), status: 'pending' })
    .whereNotNull('wompi_transaction_id')
    .where('created_at', '>', new Date(Date.now() - 24 * 60 * 60 * 1000))
    .orderBy('id', 'desc')
    .first('reference', 'wompi_transaction_id');
  return row || null;
}

/**
 * Textos guardados que aplican a este informe. En un consolidado los que
 * dependen de la población (conclusiones con el número de evaluados, ciudad)
 * son de la evaluación principal y no describen al conjunto: se descartan.
 */
function applicableTextOverrides(overrides, isConsolidated) {
  if (!overrides || !isConsolidated) return overrides;
  const { conclusiones, ciudad, ...resto } = overrides;
  return resto;
}

module.exports = {
  findPaymentInProcess,
  applicableTextOverrides,
  resolveReportEvaluations,
  reportEvaluationName,
  countUnpaidTests,
  presentationKey,
  isPresentationPurchased,
};
