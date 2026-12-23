/**
 * ¿La evaluación ya no recibe respuestas del participante?
 *
 * Cerrada si:
 *  - el evaluador la cerró a mano (status 'completed' o 'archived'), o
 *  - tiene `auto_close` y ya pasó el día de su fecha de cierre (hora de
 *    Colombia; el día de cierre todavía se puede responder).
 *
 * El cierre automático es opcional y está apagado por defecto: en dic-2026,
 * 459 de 481 evaluaciones activas tenían la fecha vencida y 313 personas
 * respondieron después de esa fecha en 90 días. Cerrar por fecha a todas
 * habría cortado campañas en curso.
 */
const CLOSED_STATUSES = new Set(['completed', 'archived']);

function todayInColombia(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(now);
}

/** La columna es `date`: node-pg la entrega como Date a medianoche local. */
function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** @returns {null | 'manual' | 'auto'} */
function evaluationClosedReason(evaluation, now = new Date()) {
  if (!evaluation) return null;
  if (CLOSED_STATUSES.has(evaluation.status)) return 'manual';
  if (evaluation.auto_close) {
    const fin = dateOnly(evaluation.end_date);
    if (fin && todayInColombia(now) > fin) return 'auto';
  }
  return null;
}

function isEvaluationClosed(evaluation, now = new Date()) {
  return evaluationClosedReason(evaluation, now) !== null;
}

/** ¿La fecha de cierre ya pasó? (para la insignia "Fecha vencida"). */
function isPastEndDate(evaluation, now = new Date()) {
  const fin = dateOnly(evaluation && evaluation.end_date);
  return !!fin && todayInColombia(now) > fin;
}

// Las evaluaciones contenedoras de la integración con BSL (integration.js)
// siguen recibiendo participantes nuevos: cerrarlas dejaría cada enlace nuevo
// respondiendo "ya cerró" mientras la provisión sigue devolviendo 200.
const INTEGRATION_CONTAINER_RE = / - Integración BSL( \(re-eval .*\))?$/;
function isIntegrationContainer(evaluation) {
  return !!evaluation && typeof evaluation.name === 'string' && INTEGRATION_CONTAINER_RE.test(evaluation.name);
}

module.exports = {
  isIntegrationContainer, evaluationClosedReason, isEvaluationClosed, isPastEndDate, todayInColombia, dateOnly };
