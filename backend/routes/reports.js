const express = require('express');
const router = express.Router();
const PDFDocument = require('pdfkit');
const db = require('../config/database');
const { auth, getOwnedCompanyIds, isSuperAdmin } = require('../middleware/auth');
const { REQUIRE_PAID_EVALUATION } = require('../config/brand');
const { analyzeItemRisk } = require('../utils/item-risk-analysis');
const { buildAnswersAnnex } = require('../utils/answers-annex');
const { computeCompanyRiskLevel } = require('../utils/company-risk-level');
const ui = require('../utils/pdf-theme');
const { drawBarList, drawDonutChart, drawGauge, drawLevelCards, drawTable, drawColorCodedRiskTable, drawRiskPrioritizationMatrix, drawHeatTable, drawStackedRiskBars, levelTone, levelColor, RISK_ORDER, RISK_LABELS, SOFI_ORDER, SOFI_COLORS, SOFI_LABELS, COPING_ORDER, COPING_COLORS } = require('../utils/pdf-charts');
const { aggregateDemographics, aggregateExtendedDemographics, aggregateResultsByForm, summarizeSofi, getAtRiskDimensions, aggregateStressTypology, buildRiskPrioritizationMatrix, aggregateResultsByArea, aggregateResultsByCargo, buildDemandasPorCargo, resolveFicha, sumCounts } = require('../utils/report-data-aggregator');
const templates = require('../utils/report-templates');
const { buildOrganizationalPresentation } = require('../utils/presentation-pptx');
const { BRAND_NAME } = require('../config/brand');

// ============================================================
// INDIVIDUAL REPORT - PDF for a single participant
// ============================================================
router.post('/individual', auth, async (req, res) => {
  try {
    const { participantEvaluationId } = req.body;
    // Anexo con cada pregunta y su respuesta. Solo con true explícito: la UI lo
    // ofrece desmarcado, son datos sensibles de uso exclusivo del profesional.
    const includeAnswers = req.body.includeAnswers === true;

    if (!participantEvaluationId) {
      return res.status(400).json({ error: 'participantEvaluationId es requerido' });
    }

    // Get participant + evaluation + company data
    const participantQuery = db('participant_evaluations as pe')
      .join('participants as p', 'pe.participant_id', 'p.id')
      .join('evaluations as e', 'pe.evaluation_id', 'e.id')
      .join('companies as c', 'e.company_id', 'c.id')
      .where('pe.id', participantEvaluationId)
      .select(
        'pe.id as pe_id',
        'pe.status',
        'pe.completed_at',
        'p.email',
        'p.demographic_data',
        'e.id as evaluation_id',
        'e.name as evaluation_name',
        'e.description as evaluation_description',
        'e.paid as evaluation_paid',
        'pe.paid_at as pe_paid_at',
        'e.include_coping as evaluation_include_coping',
        'e.include_sofi as evaluation_include_sofi',
        'c.name as company_name',
        'c.nit as company_nit'
      );

    if (!isSuperAdmin(req.user)) {
      participantQuery.whereIn('e.company_id', await getOwnedCompanyIds(req.user.userId));
    }

    const participant = await participantQuery.first();

    if (!participant) {
      return res.status(404).json({ error: 'Participante no encontrado' });
    }

    // Liberada si la prueba se pago por Wompi (pe.paid_at) O si el admin
    // libero la evaluacion completa a mano (e.paid).
    if (REQUIRE_PAID_EVALUATION && !participant.evaluation_paid && !participant.pe_paid_at && !isSuperAdmin(req.user)) {
      return res.status(403).json({
        error: 'payment_required',
        message: 'Esta prueba está pendiente de pago. Págala en el menú "Pagos" para descargar el informe.'
      });
    }

    // Get pre-calculated results from DB.
    // Si la evaluación no aplica el Brief COPE, sus resultados no entran al
    // informe aunque existan en la base: pudieron quedar de antes de apagar la
    // bandera, y el informe debe reflejar el alcance contratado. Apagarla no
    // borra nada — volver a encenderla los reimprime.
    const incluyeCoping = participant.evaluation_include_coping !== false;
    // SOFI-SM: mismo criterio, pero al revés por defecto — solo se imprime si
    // la evaluación lo aplica explícitamente (include_sofi = true).
    const incluyeSofi = participant.evaluation_include_sofi === true;
    const resultRows = (await db('results')
      .where('participant_evaluation_id', participantEvaluationId)
      .orderBy('questionnaire_type')
      .select('*'))
      .filter(row => incluyeCoping || row.questionnaire_type !== 'coping')
      .filter(row => incluyeSofi || row.questionnaire_type !== 'sofi');

    if (resultRows.length === 0) {
      return res.status(400).json({ error: 'No hay resultados calculados. Primero calcule los resultados del participante.' });
    }

    // Parse results
    const resultsByType = {};
    resultRows.forEach(row => {
      const parsed = typeof row.results === 'string' ? JSON.parse(row.results) : (row.results || []);
      resultsByType[row.questionnaire_type] = parsed;
    });

    // Parse demographic data
    const demo = typeof participant.demographic_data === 'string'
      ? JSON.parse(participant.demographic_data)
      : (participant.demographic_data || {});

    // Get ficha_datos responses for this participant (for sociodemographic section)
    const fichaRow = await db('responses')
      .where('participant_evaluation_id', participantEvaluationId)
      .where('questionnaire_type', 'ficha_datos')
      .select('responses')
      .first();
    const ficha = fichaRow ? resolveFicha(fichaRow.responses) : null;

    // Get evaluator info
    const evaluatorRow = await db('users')
      .where('id', req.user.userId)
      .select('email', 'full_name', 'professional_title', 'license_number', 'signature_image', 'logo_image')
      .first();
    const evaluator = {
      email: evaluatorRow?.email || '',
      fullName: evaluatorRow?.full_name || evaluatorRow?.email || `Evaluador ${BRAND_NAME}`,
      title: evaluatorRow?.professional_title || 'Especialista en Psicología Ocupacional y Organizacional',
      license: evaluatorRow?.license_number || null,
      signatureImage: evaluatorRow?.signature_image || null,
      logoImage: evaluatorRow?.logo_image || null,
    };

    // El anexo se lee ANTES de abrir el PDF: un error de base a mitad del
    // stream ya no puede responder 500 y dejaría un PDF truncado.
    const answerAnnex = includeAnswers
      ? buildAnswersAnnex(await db('responses')
          .where('participant_evaluation_id', participantEvaluationId)
          .whereIn('questionnaire_type', ['ficha_datos', 'intralaboral_a', 'intralaboral_b', 'extralaboral', 'estres'])
          .select('questionnaire_type', 'responses'))
      : null;

    // Generate PDF
    const doc = ui.createReportDoc(PDFDocument);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=Reporte_BRS_Individual_${Date.now()}.pdf`);
    doc.pipe(res);

    generateIndividualPDF(doc, {
      participant,
      demo,
      resultsByType,
      ficha,
      evaluator,
      skipFooters: !!answerAnnex,
    });

    if (answerAnnex) {
      drawAnswersAnnex(doc, answerAnnex);
      ui.addHeadersAndFooters(doc);
    }

    doc.end();

  } catch (error) {
    console.error('Error generating individual report:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Error interno del servidor' });
    }
  }
});

// ============================================================
// ORGANIZATIONAL REPORT - PDF for an entire evaluation
// ============================================================
/**
 * Carga y agrega todo lo que necesita un entregable organizacional (el informe
 * PDF y la presentación de PowerPoint): permisos, candado de pago, resultados,
 * fichas y textos editables. Los dos entregables salen de aquí para que nunca
 * muestren cifras distintas ni se pueda saltar el cobro por uno de ellos.
 * Devuelve `{ http: { status, body } }` cuando hay que responder un error.
 */
async function loadOrganizationalData(req, { withIndividualSummaries = true } = {}) {
  const { evaluationId, texts: inlineTexts } = req.body;
  // La presentación no lleva resúmenes por persona: no se consultan.
  const includeIndividualSummaries = withIndividualSummaries && !!req.body.includeIndividualSummaries;

  if (!evaluationId) {
    return { http: { status: 400, body: { error: 'evaluationId es requerido' } } };
  }

  // Informe global de varias evaluaciones de la MISMA empresa (Petroworks,
  // dic-2026: una evaluación por centro de costo). `evaluationId` sigue
  // siendo la principal (portada, textos editados); `evaluationIds` suma
  // las demás. Cada una sale además en su propia sección.
  const extraIds = Array.isArray(req.body.evaluationIds) ? req.body.evaluationIds : [];
  // Tope antes de recorrer la lista; solo ids escalares (no arreglos anidados).
  if (extraIds.length > 60 || [evaluationId, ...extraIds].some(v => typeof v !== 'string' && typeof v !== 'number')) {
    return { http: { status: 400, body: { error: 'evaluationIds inválido' } } };
  }
  const evalIds = [...new Set([evaluationId, ...extraIds].map(v => String(v)))];
  if (evalIds.some(v => !/^\d{1,9}$/.test(v)) || evalIds.length > 60) {
    return { http: { status: 400, body: { error: 'evaluationIds inválido' } } };
  }
  const esConsolidado = evalIds.length > 1;

  // Get evaluation + company data
  const evaluationQuery = db('evaluations as e')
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

  if (!isSuperAdmin(req.user)) {
    evaluationQuery.whereIn('e.company_id', await getOwnedCompanyIds(req.user.userId));
  }

  const evaluacionesRows = await evaluationQuery;
  // Todas deben existir, ser del usuario y de la misma empresa: un informe
  // organizacional mezclando empresas no tiene sentido y filtraría datos.
  if (evaluacionesRows.length !== evalIds.length
    || new Set(evaluacionesRows.map(e => e.company_id)).size > 1) {
    return { http: { status: 404, body: { error: 'Evaluación no encontrada' } } };
  }
  const principal = evaluacionesRows.find(e => String(e.id) === String(evaluationId));
  const evaluation = principal && esConsolidado
    ? {
        ...principal,
        name: `Informe consolidado (${evalIds.length} evaluaciones)`,
        paid: evaluacionesRows.every(e => e.paid),
        start_date: evaluacionesRows.map(e => e.start_date).filter(Boolean).sort((a, b) => new Date(a) - new Date(b))[0] || principal.start_date,
        end_date: evaluacionesRows.map(e => e.end_date).filter(Boolean).sort((a, b) => new Date(a) - new Date(b)).slice(-1)[0] || principal.end_date,
      }
    : principal;
  const evalById = Object.fromEntries(evaluacionesRows.map(e => [String(e.id), e]));

  // El informe organizacional agrega TODAS las pruebas con resultados, asi
  // que se libera cuando ninguna de esas sigue sin pagar (o el admin libero
  // la evaluacion completa). Las pruebas sin resultados no cuentan: no
  // aportan nada al informe y no tiene sentido cobrarlas para verlo.
  if (REQUIRE_PAID_EVALUATION && evaluation && !evaluation.paid && !isSuperAdmin(req.user)) {
    const unpaidRow = await db('participant_evaluations as pe')
      // Solo las evaluaciones que el admin no liberó completas.
      .whereIn('pe.evaluation_id', evaluacionesRows.filter(e => !e.paid).map(e => e.id))
      .whereNull('pe.paid_at')
      .whereExists(db('results as r').whereRaw('r.participant_evaluation_id = pe.id'))
      .count('* as c')
      .first();
    const unpaid = parseInt(unpaidRow.c) || 0;
    if (unpaid > 0) {
      return { http: { status: 403, body: {
        error: 'payment_required',
        unpaidCount: unpaid,
        message: `Esta evaluación tiene ${unpaid} prueba(s) con resultados pendientes de pago. Págalas en el menú "Pagos" para descargar el informe.`
      } } };
    }
  }

  if (!evaluation) {
    return { http: { status: 404, body: { error: 'Evaluación no encontrada' } } };
  }

  // Get all results for all participants in this evaluation.
  // El Brief COPE queda fuera si la evaluación no lo aplica: sin sus filas,
  // el agregador no cuenta nada y la sección del informe no se dibuja.
  // Por evaluación: en un consolidado cada una conserva su propia bandera.
  const incluyeCopingDe = (id) => evalById[String(id)].include_coping !== false;
  // SOFI-SM: solo si la evaluación lo aplica (default false, al revés que el COPE).
  const incluyeSofiDe = (id) => evalById[String(id)].include_sofi === true;
  const allResults = (await db('results')
    .join('participant_evaluations as pe', 'results.participant_evaluation_id', 'pe.id')
    .join('participants as p', 'pe.participant_id', 'p.id')
    .whereIn('pe.evaluation_id', evalIds)
    .select('results.*', 'pe.evaluation_id', 'p.demographic_data', 'p.email'))
    .filter(row => incluyeCopingDe(row.evaluation_id) || row.questionnaire_type !== 'coping')
    .filter(row => incluyeSofiDe(row.evaluation_id) || row.questionnaire_type !== 'sofi');

  // Fetch per-participant data only if individual summaries are requested
  let participantSummaries = [];
  if (includeIndividualSummaries) {
    const completedPEs = await db('participant_evaluations as pe')
      .join('participants as p', 'pe.participant_id', 'p.id')
      .join('evaluations as e', 'pe.evaluation_id', 'e.id')
      .join('companies as c', 'e.company_id', 'c.id')
      .whereIn('pe.evaluation_id', evalIds)
      .where('pe.status', 'completed')
      .select(
        'pe.id as pe_id', 'pe.completed_at', 'pe.status', 'pe.evaluation_id',
        'p.email', 'p.demographic_data',
        'e.name as evaluation_name',
        'c.name as company_name', 'c.nit as company_nit'
      );

    for (const pe of completedPEs) {
      const resultRows = (await db('results')
        .where('participant_evaluation_id', pe.pe_id)
        .select('*'))
        .filter(row => incluyeCopingDe(pe.evaluation_id) || row.questionnaire_type !== 'coping')
        .filter(row => incluyeSofiDe(pe.evaluation_id) || row.questionnaire_type !== 'sofi');
      if (resultRows.length === 0) continue;
      const resultsByType = {};
      resultRows.forEach(row => {
        resultsByType[row.questionnaire_type] = typeof row.results === 'string' ? JSON.parse(row.results) : (row.results || []);
      });
      const fichaRow = await db('responses')
        .where('participant_evaluation_id', pe.pe_id)
        .where('questionnaire_type', 'ficha_datos')
        .select('responses')
        .first();
      const ficha = fichaRow ? resolveFicha(fichaRow.responses) : null;
      const demo = typeof pe.demographic_data === 'string' ? JSON.parse(pe.demographic_data) : (pe.demographic_data || {});
      participantSummaries.push({ participant: pe, demo, resultsByType, ficha });
    }
  }

  const totalParticipants = await db('participant_evaluations')
    .whereIn('evaluation_id', evalIds)
    .count('id as count')
    .first();

  const completedParticipants = await db('participant_evaluations')
    .whereIn('evaluation_id', evalIds)
    .where('status', 'completed')
    .count('id as count')
    .first();

  // La ficha y el estrés solo cuentan para quienes tienen resultados: es la
  // misma población que el resto del informe (aggResults.population.total).
  // Sin este filtro, quien llenó la ficha pero no terminó la batería inflaba
  // las gráficas sociodemográficas (Manuela Beltrán: 331 evaluados, género
  // sumaba 340).
  const evaluatedPeIds = new Set(allResults.map(r => r.participant_evaluation_id));

  // Get ficha_datos responses for demographic analysis
  const fichaResponses = (await db('responses')
    .join('participant_evaluations as pe', 'responses.participant_evaluation_id', 'pe.id')
    .whereIn('pe.evaluation_id', evalIds)
    .where('responses.questionnaire_type', 'ficha_datos')
    .select('responses.responses', 'pe.participant_id', 'pe.id as participant_evaluation_id'))
    .filter(r => evaluatedPeIds.has(r.participant_evaluation_id));

  // Get stress responses for typology analysis
  const stressResponses = (await db('responses')
    .join('participant_evaluations as pe', 'responses.participant_evaluation_id', 'pe.id')
    .whereIn('pe.evaluation_id', evalIds)
    .where('responses.questionnaire_type', 'estres')
    .select('responses.responses', 'pe.participant_id', 'pe.id as participant_evaluation_id'))
    .filter(r => evaluatedPeIds.has(r.participant_evaluation_id));

  // Preguntas con mayor proporción de respuestas de riesgo. Misma población
  // que el resto del informe: para cada cuestionario, solo los PE que tienen
  // resultados de ESE cuestionario (así una forma no mezcla a la otra).
  const ITEM_RISK_TYPES = ['intralaboral_a', 'intralaboral_b', 'extralaboral', 'estres'];
  const peConResultado = {};
  allResults.forEach(r => {
    (peConResultado[r.questionnaire_type] || (peConResultado[r.questionnaire_type] = new Set()))
      .add(r.participant_evaluation_id);
  });
  const itemRiskRows = await db('responses')
    .join('participant_evaluations as pe', 'responses.participant_evaluation_id', 'pe.id')
    .whereIn('pe.evaluation_id', evalIds)
    .whereIn('responses.questionnaire_type', ITEM_RISK_TYPES)
    .whereNotNull('responses.completed_at')
    .select('responses.responses', 'responses.questionnaire_type', 'pe.id as participant_evaluation_id');
  const itemRisk = {};
  ITEM_RISK_TYPES.forEach(type => {
    const ids = peConResultado[type] || new Set();
    itemRisk[type] = analyzeItemRisk(type, itemRiskRows.filter(r =>
      r.questionnaire_type === type && ids.has(r.participant_evaluation_id)));
  });

  // Quienes no autorizaron y NO están en la población del informe. El
  // rechazo se puede registrar después de haber respondido (o el evaluador
  // pudo cargar respuestas por foto/Excel): esa persona ya cuenta como
  // evaluada, y contarla también aquí la sumaba dos veces.
  const declinedNoEvaluados = (await db('participant_evaluations')
    .whereIn('evaluation_id', evalIds)
    .whereNotNull('consent_declined_at')
    .whereNot('status', 'completed')
    .select('id'))
    .filter(r => !evaluatedPeIds.has(r.id)).length;

  // Get evaluator info
  const evaluator = await db('users')
    .where('id', req.user.userId)
    .select('email', 'full_name', 'professional_title', 'license_number', 'signature_image', 'logo_image')
    .first();

  // Aggregate data
  const demographics = aggregateExtendedDemographics(fichaResponses);
  const aggResults = aggregateResultsByForm(allResults);
  const atRiskDimensions = getAtRiskDimensions(aggResults);
  // Las fichas solo se leen de personas evaluadas, pero alguien puede tener
  // resultados sin ficha (Petroworks, dic-2026: 373 evaluados, 372 fichas).
  // El total de la sección sociodemográfica es la población evaluada: si no,
  // el informe decía "373 participantes" en un párrafo y "de los 372" en el
  // siguiente, y quien no tiene ficha no aparecía como "Sin respuesta".
  if (aggResults.population.total > (demographics.total || 0)) {
    demographics.total = aggResults.population.total;
  }

  // Resolve editable report texts: defaults <- saved overrides <- inline (unsaved editor) overrides
  const defaultTexts = templates.buildDefaultOrgTexts({
    companyName: evaluation.company_name,
    totalEvaluated: aggResults.population.total,
    city: templates.resolveReportCity(demographics)
  });
  const savedOverrides = parseJsonMaybe(evaluation.report_text_overrides);
  let reportTexts = templates.mergeOrgTexts(defaultTexts, savedOverrides);
  if (inlineTexts) {
    reportTexts = templates.mergeOrgTexts(reportTexts, inlineTexts);
  }
  const stressTypology = aggregateStressTypology(stressResponses);
  const riskMatrix = buildRiskPrioritizationMatrix(aggResults);
  const areaResults = aggregateResultsByArea(allResults, fichaResponses);
  // En el consolidado, una sección por evaluación (centro de costo), en el
  // orden en que se eligieron. Mismo bloque de dibujo que las sedes.
  const evaluationGroups = esConsolidado
    ? evalIds
        .map(id => ({
          name: evalById[id].name,
          agg: aggregateResultsByForm(allResults.filter(r => String(r.evaluation_id) === id)),
        }))
        .filter(g => g.agg.population.total > 0)
    : [];
  // Confidencialidad: con menos de 5 personas la sección de una evaluación
  // serían casi los resultados de una persona entregados a la empresa. Mismo
  // umbral que las sedes; esas personas siguen contando en el total.
  const MIN_GRUPO = 5;
  const evaluacionesOmitidas = evaluationGroups.filter(g => g.agg.population.total < MIN_GRUPO).map(g => g.name);
  const evaluationGroupsVisibles = evaluationGroups.filter(g => g.agg.population.total >= MIN_GRUPO);
  const cargoResults = aggregateResultsByCargo(allResults, fichaResponses);
  const demandasPorCargo = buildDemandasPorCargo(cargoResults);

  const evaluatorObj = {
    email: evaluator?.email || '',
    fullName: evaluator?.full_name || evaluator?.email || `Evaluador ${BRAND_NAME}`,
    title: evaluator?.professional_title || 'Especialista en Psicología Ocupacional y Organizacional',
    license: evaluator?.license_number || null,
    signatureImage: evaluator?.signature_image || null,
    logoImage: evaluator?.logo_image || null,
  };

  return {
    includeIndividualSummaries,
    participantSummaries,
    evaluatorObj,
    payload: {
      evaluation,
      demographics,
      aggResults,
      atRiskDimensions,
      stressTypology,
      riskMatrix,
      areaResults,
      demandasPorCargo,
      totalParticipants: parseInt(totalParticipants.count),
      completedParticipants: parseInt(completedParticipants.count),
      evaluator: evaluatorObj,
      texts: reportTexts,
      itemRisk,
      declinedParticipants: declinedNoEvaluados,
      evaluationGroups: evaluationGroupsVisibles,
      // En el consolidado el desglose es por evaluación (centro de costo); las
      // secciones por ciudad/departamento repetían lo mismo cortado por otro eje
      // y la empresa pidió quitarlas (Petroworks, 2026-12-17).
      omitirSedes: esConsolidado,
      companyRisk: computeCompanyRiskLevel(allResults),
      evaluacionesOmitidas
    }
  };
}

router.post('/organizational', auth, async (req, res) => {
  try {
    const data = await loadOrganizationalData(req);
    if (data.http) return res.status(data.http.status).json(data.http.body);
    const { includeIndividualSummaries, participantSummaries, evaluatorObj, payload } = data;
    const { evaluation } = payload;

    // Generate PDF
    const doc = ui.createReportDoc(PDFDocument);

    doc.on('error', (err) => console.error('PDFKit error:', err));
    res.on('error', (err) => console.error('Response stream error:', err));

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=Informe_BRS_${evaluation.company_name.replace(/\s+/g, '_')}_${Date.now()}.pdf`);
    doc.pipe(res);

    generateOrganizationalPDF(doc, payload);

    // Append individual summaries if requested
    if (includeIndividualSummaries && participantSummaries.length > 0) {
      appendIndividualSummaries(doc, participantSummaries, evaluatorObj);
    }

    // Single footer pass covering all pages (org + individual summaries if any)
    ui.addHeadersAndFooters(doc);

    doc.end();

  } catch (error) {
    console.error('Error generating organizational report:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Error interno del servidor' });
    } else {
      try { res.destroy(); } catch (_) {}
    }
  }
});

// ============================================================
// ORGANIZATIONAL PRESENTATION - PowerPoint para exponer el informe
// ============================================================
// Mismo cuerpo que /organizational ({ evaluationId, evaluationIds?, texts? }) y
// mismos permisos y candado de pago: sale de loadOrganizationalData().
router.post('/presentation', auth, async (req, res) => {
  try {
    const data = await loadOrganizationalData(req, { withIndividualSummaries: false });
    if (data.http) return res.status(data.http.status).json(data.http.body);
    const { payload } = data;

    // Sin resultados no hay nada que exponer: mejor decirlo que entregar una
    // presentación con las diapositivas de resultados vacías.
    if (!payload.aggResults.population.total) {
      return res.status(400).json({
        error: 'NO_RESULTS',
        message: 'Esta evaluación todavía no tiene resultados calculados para armar la presentación.'
      });
    }

    // stream() y no write(): en pptxgenjs 3.12 es la única salida a Buffer que
    // respeta `compression` (cada gráfica embebe su hoja de datos; sin
    // comprimir el archivo pesa ~5 veces más).
    const buffer = await buildOrganizationalPresentation(payload).stream({ compression: true });
    const nombre = String(payload.evaluation.company_name || 'empresa').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'empresa';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.setHeader('Content-Disposition', `attachment; filename="Presentacion_BRS_${Date.now()}.pptx"; filename*=UTF-8''${encodeURIComponent(`Presentacion_BRS_${nombre}_${Date.now()}.pptx`)}`);
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  } catch (error) {
    console.error('Error generating organizational presentation:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Error interno del servidor' });
    } else {
      try { res.destroy(); } catch (_) {}
    }
  }
});

// ============================================================
// EDITABLE ORGANIZATIONAL REPORT TEXTS
// ============================================================

// GET the editable prose texts for an evaluation's organizational report:
// computed defaults merged with any saved overrides, plus the field schema so
// the frontend can render the editor.
router.get('/organizational/texts', auth, async (req, res) => {
  try {
    const { evaluationId } = req.query;
    if (!evaluationId) {
      return res.status(400).json({ error: 'evaluationId es requerido' });
    }
    // Informe consolidado: los textos por defecto (número de evaluados, ciudad)
    // se calculan sobre TODAS las evaluaciones, o el texto diría el número de
    // la principal sola ("se evaluó a 52") en un informe de 373. Los textos
    // guardados siguen siendo los de la principal.
    const extra = String(req.query.evaluationIds || '').split(',').map(v => v.trim()).filter(Boolean);
    if (extra.length > 60) return res.status(400).json({ error: 'evaluationIds inválido' });
    const evalIds = [...new Set([String(evaluationId), ...extra])];
    if (evalIds.some(v => !/^\d{1,9}$/.test(v))) {
      return res.status(400).json({ error: 'evaluationIds inválido' });
    }

    const evalQuery = db('evaluations as e')
      .join('companies as c', 'e.company_id', 'c.id')
      .whereIn('e.id', evalIds)
      .select('e.id', 'e.company_id', 'e.report_text_overrides', 'c.name as company_name');

    if (!isSuperAdmin(req.user)) {
      evalQuery.whereIn('e.company_id', await getOwnedCompanyIds(req.user.userId));
    }

    const evaluaciones = await evalQuery;
    const evaluation = evaluaciones.find(e => String(e.id) === String(evaluationId));
    if (!evaluation || evaluaciones.length !== evalIds.length
      || new Set(evaluaciones.map(e => e.company_id)).size > 1) {
      return res.status(404).json({ error: 'Evaluación no encontrada' });
    }

    // total evaluated = unique participant_evaluations that have results (matches population.total)
    const totalRow = await db('results')
      .join('participant_evaluations as pe', 'results.participant_evaluation_id', 'pe.id')
      .whereIn('pe.evaluation_id', evalIds)
      .countDistinct('results.participant_evaluation_id as count')
      .first();
    const totalEvaluated = parseInt(totalRow?.count || 0, 10);

    // La ciudad por defecto sale de las fichas, igual que en el PDF: si el editor
    // mostrara otro valor, el evaluador guardaría sin querer una ciudad distinta
    // a la que imprime el informe.
    const fichaRows = await db('responses')
      .join('participant_evaluations as pe', 'responses.participant_evaluation_id', 'pe.id')
      .whereIn('pe.evaluation_id', evalIds)
      .where('responses.questionnaire_type', 'ficha_datos')
      .select('responses.responses', 'pe.participant_id', 'pe.id as participant_evaluation_id');

    const defaults = templates.buildDefaultOrgTexts({
      companyName: evaluation.company_name,
      totalEvaluated,
      city: templates.resolveReportCity(aggregateExtendedDemographics(fichaRows))
    });
    const savedOverrides = parseJsonMaybe(evaluation.report_text_overrides);
    // Consolidado: los textos guardados son de la evaluación principal; los que
    // dependen de la población (conclusiones con el número de evaluados, ciudad)
    // se toman de los defaults calculados sobre todas.
    const overridesAplicables = evalIds.length > 1 && savedOverrides
      ? Object.fromEntries(Object.entries(savedOverrides).filter(([k]) => k !== 'conclusiones' && k !== 'ciudad'))
      : savedOverrides;
    const texts = templates.mergeOrgTexts(defaults, overridesAplicables);

    res.json({
      fields: templates.ORG_TEXT_FIELDS,
      texts,
      defaults,
      isCustomized: !!savedOverrides && Object.keys(savedOverrides).length > 0
    });
  } catch (error) {
    console.error('Error fetching organizational report texts:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// PUT persists (or resets, with { reset: true }) the editable texts for an
// evaluation's organizational report.
router.put('/organizational/texts', auth, async (req, res) => {
  try {
    const { evaluationId, texts, reset } = req.body;
    if (!evaluationId) {
      return res.status(400).json({ error: 'evaluationId es requerido' });
    }

    const evalQuery = db('evaluations as e')
      .where('e.id', evaluationId)
      .select('e.id', 'e.company_id');

    if (!isSuperAdmin(req.user)) {
      evalQuery.whereIn('e.company_id', await getOwnedCompanyIds(req.user.userId));
    }

    const evaluation = await evalQuery.first();
    if (!evaluation) {
      return res.status(404).json({ error: 'Evaluación no encontrada' });
    }

    const sanitized = reset ? null : templates.sanitizeOrgTexts(texts);
    await db('evaluations')
      .where('id', evaluationId)
      .update({ report_text_overrides: sanitized ? JSON.stringify(sanitized) : null });

    res.json({ success: true, isCustomized: !!sanitized });
  } catch (error) {
    console.error('Error saving organizational report texts:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ============================================================
// PDF GENERATION HELPERS
// ============================================================

function parseJsonMaybe(value) {
  if (value == null) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value;
}

const QUESTIONNAIRE_TITLES = {
  'intralaboral_a': 'Cuestionario Intralaboral - Forma A',
  'intralaboral_b': 'Cuestionario Intralaboral - Forma B',
  'extralaboral': 'Cuestionario de Factores Extralaborales',
  'estres': 'Cuestionario de Síntomas de Estrés',
  'coping': 'Brief COPE - Estrategias de Afrontamiento',
  'sofi': 'Fatiga Laboral (SOFI-SM)'
};

// Coping uses a different classification scale
const COPING_LEVEL_LABELS = {
  muy_bajo: 'Muy Bajo',
  bajo: 'Bajo',
  medio: 'Medio',
  alto: 'Alto',
  muy_alto: 'Muy Alto'
};

function formatDimensionName(dim) {
  return templates.DIMENSION_DISPLAY_NAMES[dim] || dim
    .replace(/^puntaje_total_/, 'Puntaje Total ')
    .replace(/_total$/, ' (Total Dominio)')
    .split('_')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function getRiskLabel(level) {
  return RISK_LABELS[level] || COPING_LEVEL_LABELS[level] || SOFI_LABELS[level] || level;
}

function formatBirthYear(val) {
  if (val == null || val === '') return null;
  const s = String(val);
  const m = s.match(/(19|20)\d{2}/);
  return m ? m[0] : s;
}

// Celda de tabla con el nivel como insignia de color.
const levelCell = (level, text) => ({ text: text || getRiskLabel(level), tone: levelTone(level) });

// ============================================================
// SOFI-SM (fatiga laboral) - piezas compartidas por ambos informes
// ============================================================
function drawSofiLevelTable(doc) {
  drawTable(doc, [
    { label: 'Nivel', width: 0.34 },
    { label: 'Puntaje (0-100)', width: 0.22, align: 'center' },
    { label: 'Acciones', width: 0.44 }
  ], SOFI_ORDER.map(k => {
    const l = templates.SOFI_LEVELS[k];
    return [levelCell(k, l.name), l.range, l.action];
  }), { heading: { text: 'Niveles de fatiga (tabla de los autores)', size: 11 } });
}

// Nota metodológica obligatoria: instrumento complementario, consigna
// adaptada, cortes orientativos y la cita.
function drawSofiMethodNote(doc) {
  ui.subheading(doc, 'Nota metodológica', { size: 10, space: 40 });
  ui.list(doc, templates.SOFI_METHOD_NOTES, { size: 8, gap: 2 });
}

function drawSofiBars(doc, title, entries) {
  drawBarList(doc, entries.filter(e => e.score != null).map(e => ({
    label: e.label,
    value: Math.round(e.score * 10) / 10,
    color: levelColor(e.level)
  })), { title, maxValue: 100, after: 14 });
}

function drawSofiIndividualSection(doc, dimensions) {
  const byKey = {};
  (dimensions || []).forEach(d => { byKey[d.dimension] = d; });
  const index = byKey[templates.SOFI_INDEX_KEY] || {};
  const dims = templates.SOFI_DIMENSIONS.map(k => byKey[k]).filter(Boolean);

  ui.paragraph(doc, templates.SOFI_INTRO, { size: 9 });

  // Índice global destacado: medidor + nivel + acción.
  const hasIndex = index.transformedScore != null;
  const lvl = templates.SOFI_LEVELS[index.riskLevel];
  const x = ui.left(doc);
  const w = ui.contentWidth(doc);
  const boxH = 98;
  ui.ensureSpace(doc, boxH);
  const y = doc.y;
  ui.roundedRect(doc, x, y, w, boxH, 8, ui.COLORS.bg);
  drawGauge(doc, x + 78, y + 72, 56, {
    fraction: hasIndex ? Math.max(0, Math.min(1, index.transformedScore / 100)) : 0,
    color: levelColor(index.riskLevel),
    value: hasIndex ? index.transformedScore.toFixed(1) : 'N/C',
    label: 'SSM-Index (0-100)'
  });
  const tx = x + 160;
  const tw = w - 175;
  ui.write(doc, 'FATIGA GLOBAL (SSM-INDEX)', tx, y + 16, tw, { size: 8, font: ui.FONT.semi, color: ui.COLORS.faint, spacing: 0.6 });
  ui.write(doc, lvl ? lvl.name : 'No calculable', tx, y + 29, tw, { size: 17, font: ui.FONT.bold, color: lvl ? levelTone(index.riskLevel).fg : ui.COLORS.faint });
  if (lvl) {
    ui.write(doc, lvl.action, tx, y + 53, tw, { size: 10.5, font: ui.FONT.semi });
    ui.write(doc, `Rango del nivel: ${lvl.range} puntos`, tx, y + 69, tw, { size: 8.5, color: ui.COLORS.faint });
  }
  doc.x = x;
  doc.y = y + boxH + 12;

  ui.paragraph(doc, templates.generateSofiIndividualText(hasIndex ? index.transformedScore : null, index.riskLevel, dims), { after: 10 });

  // Barras por dimensión, escala fija 0-100 para que se lean contra los cortes.
  drawSofiBars(doc, 'Puntaje por dimensión (0-100)', dims.map(d => ({
    label: templates.DIMENSION_DISPLAY_NAMES[d.dimension] || d.dimension,
    score: d.transformedScore,
    level: d.riskLevel
  })));

  // Detalle por dimensión.
  const rows = dims.map(d => {
    const l = templates.SOFI_LEVELS[d.riskLevel];
    return [
      templates.DIMENSION_DISPLAY_NAMES[d.dimension] || d.dimension,
      d.transformedScore != null ? d.transformedScore.toFixed(1) : 'N/C',
      d.rawScore != null ? String(d.rawScore) : 'N/C',
      levelCell(d.riskLevel, l ? l.name : 'No calculable'),
      l ? l.action : 'Ítems sin responder'
    ];
  });
  rows.push([
    { text: 'Fatiga Global (SSM-Index)', bold: true },
    hasIndex ? index.transformedScore.toFixed(1) : 'N/C',
    '—',
    levelCell(index.riskLevel, lvl ? lvl.name : 'No calculable'),
    lvl ? lvl.action : 'Alguna dimensión incompleta'
  ]);
  drawTable(doc, [
    { label: 'Dimensión', width: 0.28 },
    { label: 'Puntaje (0-100)', width: 0.14, align: 'center' },
    { label: 'Bruto (0-30)', width: 0.12, align: 'center' },
    { label: 'Nivel', width: 0.2, align: 'center' },
    { label: 'Acciones', width: 0.26 }
  ], rows, { heading: { text: 'Detalle por dimensión', size: 11 }, after: 8 });

  // Rangos de la tabla de los autores en una línea: la tabla completa va en el
  // organizacional; aquí la acción de cada fila ya está en el detalle.
  ui.paragraph(doc, 'Niveles (tabla de los autores): ' + SOFI_ORDER.map(k => {
    const l = templates.SOFI_LEVELS[k];
    return `${l.name} ${l.range} (${l.action.toLowerCase()})`;
  }).join('; ') + '.', { size: 8, color: ui.COLORS.faint });

  drawSofiMethodNote(doc);
}

// ============================================================
// INDIVIDUAL PDF
// ============================================================
/**
 * @param {boolean} opts.embedded - va dentro del informe organizacional: abre con
 *   una banda y los datos de la persona, en vez de una portada propia.
 */
function generateIndividualPDF(doc, { participant, demo, resultsByType, ficha, evaluator, skipFooters = false, embedded = false }) {
  const infoLines = [
    ['Nombre', `${demo.firstName || ''} ${demo.lastName || ''}`.trim() || demo.nombre || participant.email],
    ['Empresa', participant.company_name],
    ['Evaluación', participant.evaluation_name],
    ['Fecha', participant.completed_at ? new Date(participant.completed_at).toLocaleDateString('es-CO') : 'N/A'],
  ];
  if (demo.cargo || demo.position) infoLines.push(['Cargo', demo.cargo || demo.position]);
  if (demo.departamento || demo.department) infoLines.push(['Departamento', demo.departamento || demo.department]);
  if (demo.edad || demo.age) infoLines.push(['Edad', `${demo.edad || demo.age} años`]);
  if (demo.sexo || demo.gender) infoLines.push(['Sexo', demo.sexo || demo.gender]);

  const subtitle = 'Batería de Riesgo Psicosocial';
  const ministerio = 'Ministerio de la Protección Social - República de Colombia';
  if (embedded) {
    ui.chapter(doc, 'Reporte individual', `${subtitle}\n${ministerio}`);
  } else {
    doc.reportMeta = { company: participant.company_name, title: `Reporte individual · ${subtitle}` };
    ui.cover(doc, { logo: evaluator?.logoImage, title: 'Reporte individual', subtitle, note: ministerio });
    doc.addPage();
  }
  ui.subheading(doc, 'Datos del participante');
  ui.infoCards(doc, infoLines.map(([l, v]) => [l, v || 'N/A']));

  // ---- FICHA DE DATOS GENERALES ----
  if (ficha && Object.keys(ficha).filter(k => k !== '_scheme').length > 0) {
    ui.sectionTitle(doc, 'Ficha de datos generales');
    ui.paragraph(doc, 'Información general del trabajador y de su ocupación recopilada como parte del instrumento de información sociodemográfica del Ministerio de la Protección Social.');

    const fichaSections = [
      {
        title: 'Información personal',
        rows: [
          ['Nombre completo', ficha.nombre],
          ['Sexo', ficha.sexo],
          ['Año de nacimiento', formatBirthYear(ficha.birthYear)],
          ['Último nivel de estudios', ficha.education],
          ['Estado civil', ficha.maritalStatus],
          ['Ocupación o profesión', ficha.ocupacion],
          ['Lugar de residencia', ficha.ciudadResidencia],
          ['Estrato', ficha.estrato != null ? String(ficha.estrato) : null],
          ['Tipo de vivienda', ficha.tipoVivienda],
          ['Personas que dependen económicamente', ficha.dependientes != null ? String(ficha.dependientes) : null],
        ],
      },
      {
        title: 'Información laboral',
        rows: [
          ['Ciudad / departamento de trabajo', ficha.ciudadTrabajo],
          ['Antigüedad en la empresa', ficha.anosEmpresa],
          ['Cargo', ficha.cargo],
          ['Tipo de cargo', ficha.tipoCargo],
          ['Antigüedad en el cargo', ficha.anosCargo],
          ['Departamento / área / sección', ficha.departamento],
          ['Tipo de contrato', ficha.tipoContrato],
          ['Horas diarias de trabajo', ficha.horasTrabajo != null ? String(ficha.horasTrabajo) : null],
          ['Tipo de salario', ficha.tipoSalario],
        ],
      },
    ];

    fichaSections.forEach(section => {
      const visibleRows = section.rows.filter(([, v]) => v != null && v !== '');
      if (visibleRows.length === 0) return;
      ui.subheading(doc, section.title, { size: 11 });
      ui.infoCards(doc, visibleRows.map(([l, v]) => [l, String(v)]), { columns: 3, gap: 6 });
    });
  }

  // ---- RESULTS PAGES ----
  for (const [qType, dimensions] of Object.entries(resultsByType)) {
    ui.sectionTitle(doc, QUESTIONNAIRE_TITLES[qType] || qType, { space: 190 });

    // El SOFI-SM tiene su propia escala (4 niveles de fatiga) y su propia
    // estructura (6 dimensiones + índice global): no pasa por la tabla genérica.
    if (qType === 'sofi') {
      drawSofiIndividualSection(doc, dimensions);
      continue;
    }

    // Separate dimensions, domain totals, and overall totals
    const overallTotals = dimensions.filter(d => d.dimension.startsWith('puntaje_total'));
    const dimResults = dimensions.filter(d => !d.dimension.endsWith('_total') && !d.dimension.startsWith('puntaje_total'));
    const domainResults = dimensions.filter(d => d.dimension.endsWith('_total'));

    const isCoping = qType === 'coping';
    const scoreText = d => (d.transformedScore != null ? `${d.transformedScore.toFixed(1)}%` : 'N/C');
    const scoreBar = d => ({
      text: scoreText(d), bold: true,
      bar: d.transformedScore != null ? d.transformedScore / 100 : 0, barColor: levelColor(d.riskLevel)
    });

    // Risk summary for this questionnaire
    if (dimResults.length > 0) {
      ui.subheading(doc, isCoping ? 'Resumen de Niveles de Uso:' : 'Resumen de Niveles de Riesgo:', { size: 11 });
      const chips = (isCoping ? COPING_ORDER : RISK_ORDER)
        .map(level => ({ level, count: dimResults.filter(d => d.riskLevel === level).length }))
        .filter(c => c.count > 0)
        .map(({ level, count }) => ({
          tone: levelTone(level),
          text: `${getRiskLabel(level)}: ${count} ${isCoping ? (count === 1 ? 'subescala' : 'subescalas') : (count === 1 ? 'dimensión' : 'dimensiones')}`
        }));
      ui.chips(doc, chips);
    }

    // Domain/category totals (if any)
    if (domainResults.length > 0) {
      drawTable(doc, [
        { label: isCoping ? 'Resultados por Categoría' : 'Resultados por Dominio', width: 0.42 },
        { label: 'Puntaje', width: 0.34 },
        { label: isCoping ? 'Nivel' : 'Nivel de Riesgo', width: 0.24, align: 'center' }
      ], domainResults.map(d => [
        { text: formatDimensionName(d.dimension), bold: true }, scoreBar(d), levelCell(d.riskLevel)
      ]), { light: true, fontSize: 9, rowPadding: 6 });
    }

    // Overall total (puntaje total) if present
    overallTotals.forEach(d => {
      const x = ui.left(doc);
      const w = ui.contentWidth(doc);
      const h = 58;
      ui.ensureSpace(doc, h);
      const y = doc.y;
      // En el COPE los niveles altos tienen fondo oscuro: ahí todo el texto va claro.
      const tone = levelTone(d.riskLevel);
      const dark = tone.fg === '#ffffff';
      doc.rect(x, y, w, h).fill(tone.bg);
      doc.rect(x, y, 4, h).fill(levelColor(d.riskLevel));
      ui.write(doc, formatDimensionName(d.dimension), x + 18, y + 13, w * 0.6, { size: 12, font: ui.FONT.semi, color: dark ? tone.fg : ui.COLORS.text });
      ui.write(doc, `Puntaje transformado: ${scoreText(d)}`, x + 18, y + 32, w * 0.6, { size: 9.5, color: dark ? tone.fg : ui.COLORS.soft });
      ui.write(doc, getRiskLabel(d.riskLevel), x + w * 0.62, y + 20, w * 0.38 - 18, { size: 14, font: ui.FONT.bold, color: tone.fg, align: 'right' });
      doc.x = x;
      doc.y = y + h + 14;
    });

    // Dimension detail table
    if (dimResults.length > 0) {
      drawTable(doc, [
        { label: isCoping ? 'Subescala' : 'Dimensión', width: 0.42 },
        { label: 'Puntaje', width: 0.17, align: 'center' },
        { label: isCoping ? 'Puntaje Bruto' : 'Percentil', width: 0.17, align: 'center' },
        { label: isCoping ? 'Nivel' : 'Nivel de Riesgo', width: 0.24, align: 'center' }
      ], dimResults.map(d => [
        formatDimensionName(d.dimension),
        d.transformedScore != null ? `${d.transformedScore.toFixed(1)}%` : 'N/A',
        isCoping ? (d.rawScore != null ? String(d.rawScore) : 'N/A') : (d.percentile != null ? d.percentile.toFixed(1) : 'N/A'),
        levelCell(d.riskLevel)
      ]), { heading: { text: isCoping ? 'Detalle por Subescala:' : 'Detalle por Dimensión:', size: 11 } });
    }
  }

  // ---- INTERPRETATION ----
  ui.sectionTitle(doc, 'Interpretación y recomendaciones', { space: 200 });
  ui.paragraph(doc,
    'Los resultados de esta evaluación de riesgo psicosocial se basan en la metodología oficial ' +
    'del Ministerio de la Protección Social de Colombia (Resolución 2646 de 2008). Cada cuestionario ' +
    'evalúa diferentes aspectos del ambiente laboral y extralaboral que pueden impactar la salud ' +
    'mental y física del trabajador.');

  drawTable(doc, [{ label: 'Nivel', width: 0.22 }, { label: '', width: 0.78 }], [
    ['sin_riesgo', 'Las condiciones del ambiente de trabajo no representan riesgo para la salud del trabajador.'],
    ['riesgo_bajo', 'Las condiciones de riesgo están presentes de forma leve. Se recomienda mantener sistemas de vigilancia.'],
    ['riesgo_medio', 'Las condiciones de riesgo están presentes de forma moderada. Se requieren acciones de intervención a mediano plazo.'],
    ['riesgo_alto', 'Las condiciones de riesgo están presentes de forma importante. Se requieren acciones de intervención a corto plazo.'],
    ['riesgo_muy_alto', 'Las condiciones de riesgo están presentes de forma crítica. Se requieren acciones de intervención inmediatas.'],
  ].map(([level, desc]) => [levelCell(level), desc]), {
    heading: { text: 'Significado de los Niveles de Riesgo:', size: 11 }, light: true, rowPadding: 6
  });

  ui.subheading(doc, 'Recomendaciones Generales:', { size: 11 });
  ui.paragraph(doc,
    'Es importante implementar programas de vigilancia epidemiológica en salud mental y programas ' +
    'de intervención basados en los factores de riesgo identificados. Se recomienda realizar ' +
    'seguimiento periódico y evaluaciones de efectividad de las medidas implementadas.');

  // Evaluator signature
  if (evaluator) drawEvaluatorSignature(doc, evaluator);

  if (!skipFooters) ui.addHeadersAndFooters(doc);
}

// Resúmenes individuales al final del informe organizacional.
function appendIndividualSummaries(doc, summaries, evaluator) {
  summaries.forEach(({ participant, demo, resultsByType, ficha }, i) => {
    doc.addPage();
    if (i === 0) {
      ui.sectionTitle(doc, 'Resúmenes individuales');
      ui.paragraph(doc, `${summaries.length} participante(s) con resultados calculados`, { after: 14 });
    }
    generateIndividualPDF(doc, { participant, demo, resultsByType, ficha, evaluator, skipFooters: true, embedded: true });
  });
}

// ============================================================
// ORGANIZATIONAL PDF - Full professional report (~35 pages)
// ============================================================
// Firma del evaluador: firma, línea, nombre. Se mide completa para que la línea
// no quede en una página y el nombre en la siguiente (Petroworks, dic-2026).
function drawEvaluatorSignature(doc, evaluator) {
  const SIG_W = 160, SIG_H = 65;
  const x = ui.left(doc);
  const w = ui.contentWidth(doc);
  const img = ui.decodeImage(doc, evaluator.signatureImage);
  const scale = img ? Math.min(SIG_W / img.width, SIG_H / img.height, 1) : 0;
  const imgW = img ? img.width * scale : 0;
  const imgH = img ? img.height * scale : 0;

  ui.ensureSpace(doc, 40 + imgH + 70);
  let y = doc.y + 34;
  if (img) {
    try {
      doc.image(img, x + (w - imgW) / 2, y, { width: imgW, height: imgH });
      y += imgH + 4;
    } catch (e) {
      // imagen que no se puede incrustar: se omite la firma
    }
  }
  doc.moveTo(x + w * 0.27, y).lineTo(x + w * 0.73, y).strokeColor(ui.COLORS.blue).lineWidth(1).stroke();
  ui.write(doc, evaluator.fullName, x, y + 8, w, { size: 12, font: ui.FONT.bold, color: ui.COLORS.blue, align: 'center' });
  const small = { size: 9.5, color: ui.COLORS.soft, align: 'center', lineGap: 1.5 };
  ui.write(doc, evaluator.title, x, doc.y + 2, w, small);
  if (evaluator.license) ui.write(doc, `T.P. No. ${evaluator.license}`, x, doc.y, w, small);
  doc.x = x;
}

// Suma de dos conteos por nivel (Forma A + Forma B).
function addCounts(a, b) {
  const out = {};
  for (const level of RISK_ORDER) out[level] = ((a || {})[level] || 0) + ((b || {})[level] || 0);
  return out;
}

function generateOrganizationalPDF(doc, { evaluation, demographics, aggResults, atRiskDimensions, stressTypology, riskMatrix, areaResults, demandasPorCargo, totalParticipants, completedParticipants, evaluator, texts, itemRisk, declinedParticipants = 0, evaluationGroups = [], evaluacionesOmitidas = [], omitirSedes = false, companyRisk = null }) {
  const t = texts || templates.buildDefaultOrgTexts({ companyName: evaluation.company_name, totalEvaluated: aggResults.population.total });
  doc.reportMeta = { company: evaluation.company_name, title: 'Informe de factores de riesgo psicosocial' };

  const dimName = dimKey => templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey;
  const narrative = text => ui.paragraph(doc, text);
  const conclusion = (text, opts) => ui.callout(doc, { ...opts, text, bg: ui.COLORS.bg, accent: ui.COLORS.teal });
  const note = text => ui.paragraph(doc, text, { size: 8, color: ui.COLORS.faint, lineGap: 1.5 });
  const paragraphsOf = value => (Array.isArray(value) ? value.filter(Boolean) : []);
  // Los textos vienen de la plantilla o del profesional; una entrada vacía no abre sección.
  const textSection = (title, paras) => {
    if (paras.length === 0) return;
    ui.sectionTitle(doc, title);
    paras.forEach(narrative);
  };

  // Renders one intralaboral form (A/B): per-form risk table + qualitative
  // interpretation per dimension, domain conclusions and form general analysis.
  // Returns true if it rendered anything.
  const renderIntralaboralForm = (form) => {
    const formAgg = form === 'A' ? aggResults.intralaboralA : aggResults.intralaboralB;
    const n = formAgg.participantCount || 0;
    if (n === 0) return false;

    ui.subheading(doc, `Cuestionario Intralaboral – Forma ${form} (n = ${n})`, { space: 140, before: 14, after: 3 });
    ui.paragraph(doc,
      form === 'A'
        ? 'Aplicado a trabajadores con cargos de jefatura, profesionales o técnicos.'
        : 'Aplicado a trabajadores con cargos auxiliares u operarios.',
      { size: 8.5, color: ui.COLORS.faint });

    // Per-form color-coded risk table
    const tableData = [];
    templates.DOMAIN_ORDER.forEach(domainKey => {
      tableData.push({ isDomain: true, label: templates.DOMAIN_DISPLAY_NAMES[domainKey] });
      const dims = templates.DOMAIN_DIMENSIONS[domainKey][form] || [];
      dims.forEach(dimKey => {
        const counts = formAgg.dimensions[dimKey];
        if (!counts || sumCounts(counts) === 0) return;
        tableData.push({ label: dimName(dimKey), ...counts });
      });
    });
    drawColorCodedRiskTable(doc, tableData);

    // Qualitative interpretation: por dominio, grafica de distribucion de sus
    // dimensiones + parrafos + conclusion del dominio.
    templates.DOMAIN_ORDER.forEach(domainKey => {
      const dims = (templates.DOMAIN_DIMENSIONS[domainKey][form] || [])
        .filter(dimKey => formAgg.dimensions[dimKey] && sumCounts(formAgg.dimensions[dimKey]) > 0);
      if (dims.length === 0) return;
      const domainName = templates.DOMAIN_DISPLAY_NAMES[domainKey] || domainKey;

      // Encabezado + grafica entran juntos: un titulo de dominio al pie de
      // pagina, con su grafica arriba de la siguiente, se lee como si la
      // grafica perteneciera al dominio anterior.
      drawStackedRiskBars(doc,
        dims.map(dimKey => ({ label: dimName(dimKey), counts: formAgg.dimensions[dimKey] })),
        {
          heading: { text: `Dominio ${domainName} – Forma ${form}`, size: 11.5, color: ui.COLORS.teal, before: 12 },
          title: `Distribución del riesgo por dimensión – ${domainName}`
        });

      dims.forEach(dimKey => narrative(templates.generateDimensionNarrative(dimKey, formAgg.dimensions[dimKey])));
      const dCounts = formAgg.domains[domainKey];
      if (dCounts && sumCounts(dCounts) > 0) {
        conclusion(templates.generateDomainConclusion(domainKey, dCounts));
      }
    });

    // Cierre visual de la forma: como se reparte el grupo en los 4 dominios.
    const domainRows = templates.DOMAIN_ORDER
      .map(domainKey => ({ label: templates.DOMAIN_DISPLAY_NAMES[domainKey] || domainKey, counts: formAgg.domains[domainKey] }))
      .filter(r => r.counts && sumCounts(r.counts) > 0);
    if (domainRows.length > 0) {
      drawStackedRiskBars(doc, domainRows, { title: `Distribución del riesgo por dominio – Forma ${form}` });
    }

    // Form-level general analysis
    if (formAgg.overall && sumCounts(formAgg.overall) > 0) {
      // keepWith: la nota de los baremos cierra la sección.
      conclusion(templates.generateFormGeneralAnalysis('intralaboral', formAgg.overall, `Forma ${form}`), { keepWith: 32 });
    }
    return true;
  };

  // Renders one extralaboral form (A/B): per-form table + dimension narrative + general analysis.
  const renderExtralaboralForm = (form) => {
    const formAgg = form === 'A' ? aggResults.extralaboral.formaA : aggResults.extralaboral.formaB;
    const dimKeys = templates.EXTRALABORAL_DIMENSIONS.filter(dk => formAgg.dimensions[dk] && sumCounts(formAgg.dimensions[dk]) > 0);
    if (dimKeys.length === 0) return false;

    drawExtralaboralResults(formAgg.dimensions, dimKeys, `Distribución del riesgo por dimensión extralaboral – Forma ${form}`,
      { text: `Cuestionario Extralaboral – Forma ${form}`, before: 14 });

    if (formAgg.overall && sumCounts(formAgg.overall) > 0) {
      conclusion(templates.generateFormGeneralAnalysis('extralaboral', formAgg.overall, `Forma ${form}`));
    }
    return true;
  };

  // Tabla + gráfica + párrafos por dimensión extralaboral.
  const drawExtralaboralResults = (dimensions, dimKeys, title, heading) => {
    drawColorCodedRiskTable(doc, dimKeys.map(dimKey => ({ label: dimName(dimKey), ...dimensions[dimKey] })), { heading });
    drawStackedRiskBars(doc, dimKeys.map(dimKey => ({ label: dimName(dimKey), counts: dimensions[dimKey] })), { title });
    dimKeys.forEach(dimKey => narrative(templates.generateDimensionNarrative(dimKey, dimensions[dimKey])));
  };

  // Renders one stress form (A/B): per-form risk bars + narrative (result + general analysis).
  const renderStressForm = (form) => {
    const counts = form === 'A' ? aggResults.estres.formaA : aggResults.estres.formaB;
    const total = sumCounts(counts);
    if (total === 0) return false;

    ui.subheading(doc, `Cuestionario de Estrés – Forma ${form} (n = ${total})`, { space: 150, before: 14 });
    drawLevelCards(doc, [{ title: `Sintomatología de Estrés – Forma ${form}`, counts }], { columns: 1 });
    templates.generateStressAnalysis(counts, `Forma ${form}`).forEach(narrative);
    return true;
  };

  // Filas de la tabla intralaboral de un grupo (Forma A + Forma B).
  const combinedIntraRows = (agg) => {
    const rows = [];
    templates.DOMAIN_ORDER.forEach(domainKey => {
      rows.push({ isDomain: true, label: templates.DOMAIN_DISPLAY_NAMES[domainKey] });
      const dims = new Set([
        ...(templates.DOMAIN_DIMENSIONS[domainKey].A || []),
        ...(templates.DOMAIN_DIMENSIONS[domainKey].B || [])
      ]);
      dims.forEach(dimKey => {
        const counts = addCounts(agg.intralaboralA.dimensions[dimKey], agg.intralaboralB.dimensions[dimKey]);
        if (sumCounts(counts) > 0) rows.push({ label: dimName(dimKey), ...counts });
      });
    });
    return rows;
  };

  // ==========================================================
  // PORTADA
  // ==========================================================
  const now = new Date();
  const months = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  // La ciudad es editable (campo 'ciudad'); su default sale de las fichas de
  // datos, no de Bogotá fijo. Se imprime en mayúsculas como el resto de la portada.
  const reportCity = (t.ciudad || templates.DEFAULT_REPORT_CITY).trim().toUpperCase();
  ui.cover(doc, {
    logo: evaluator.logoImage,
    eyebrow: 'Informe de medición, evaluación y diagnóstico de',
    title: 'Factores de riesgo psicosocial',
    subtitle: evaluation.company_name.toUpperCase(),
    footer: [
      { strong: evaluator.fullName, lines: [evaluator.title, evaluator.license ? `T.P. No. ${evaluator.license}` : null].filter(Boolean) },
      { strong: `${reportCity}, ${months[now.getMonth()]} ${now.getFullYear()}`, lines: [] }
    ]
  });

  drawExecutiveSummary(doc, { evaluation, aggResults, atRiskDimensions, companyRisk });

  // ==========================================================
  // DESCRIPCIÓN DE LA EMPRESA
  // ==========================================================
  // Si el resumen llenó su página, la descripción abre la siguiente; si se pasó
  // unas líneas, continúa debajo.
  ui.sectionTitle(doc, 'Descripción de la empresa', { space: 400 });
  ui.infoCards(doc, [
    ['Razón social', evaluation.company_name],
    ['NIT', evaluation.company_nit],
    ['Dirección', t.direccion],
  ].filter(([, v]) => v).map(([l, v]) => [l, String(v)]));

  [['Actividad económica', t.actividadEconomica], ['Misión', t.mision], ['Visión', t.vision]].forEach(([label, value]) => {
    if (!value) return;
    ui.subheading(doc, label, { size: 11 });
    narrative(String(value));
  });

  textSection('Introducción', paragraphsOf(t.introduccion));
  textSection('Justificación', paragraphsOf(t.justificacion));

  templates.writeObjetivosMetodologia(doc, t);
  templates.writeProcedimientos(doc, t);

  ui.sectionTitle(doc, 'Marco legal');
  templates.writeMarcoLegal(doc);

  ui.sectionTitle(doc, 'Marco teórico y conceptual');
  templates.writeMarcoTeorico(doc);

  doc.y += 8;
  templates.writeDefinicionesIntralaborales(doc);
  templates.writeDefinicionesExtralaborales(doc);

  // ==========================================================
  // DATOS SOCIODEMOGRÁFICOS
  // ==========================================================
  ui.chapter(doc, 'Datos sociodemográficos',
    `La caracterización sociodemográfica describe las condiciones individuales de la población evaluada. Si bien estas variables no constituyen por sí mismas factores de riesgo, permiten contextualizar e interpretar adecuadamente los resultados de los factores intralaborales, extralaborales y de estrés, y focalizar las acciones de intervención en los grupos que así lo requieran. A continuación se presenta el perfil sociodemográfico de los ${aggResults.population.total} participantes evaluados, acompañado del análisis de cada variable:`);

  // Quien no contestó una pregunta de la ficha va en una barra "Sin respuesta"
  // en vez de desaparecer: sin ella cada gráfica sumaba distinto (VATCO,
  // nov-2026: 437 evaluados, estado civil sumaba 422) y se leía como error.
  // Solo se agrega al DIBUJAR; el análisis de texto ya dice "reportado por X
  // de N" y calcula sus porcentajes sobre quienes sí respondieron.
  // `dist` es la distribución completa aunque se dibuje solo una parte.
  const conSinRespuesta = (data, dist) => {
    const respondieron = Object.values(dist || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
    const faltan = (demographics.total || 0) - respondieron;
    return faltan > 0 ? [...data, { label: 'Sin respuesta', value: faltan, color: ui.COLORS.noData }] : data;
  };
  const toBars = entries => entries.map(([label, value]) => ({ label, value }));

  // Gráfica de una variable + su párrafo de análisis, siempre juntos.
  const demographicBlock = (kind, title, bars) => {
    const analysis = templates.generateDemographicAnalysis(kind, demographics[kind], demographics.total);
    drawBarList(doc, conSinRespuesta(bars, demographics[kind]), { title, maxValue: demographics.total, keepWith: 50 });
    if (analysis) ui.paragraph(doc, analysis, { size: 9, after: 20 });
    else doc.y += 12;
  };
  const hasKeys = dist => dist && Object.keys(dist).length > 0;
  const hasValues = dist => dist && Object.values(dist).some(v => v > 0);

  if (hasKeys(demographics.gender)) {
    const genderColors = [ui.COLORS.blue, '#2fb3a8', '#8cc9d9', '#5b7f95'];
    const slices = Object.entries(demographics.gender).map(([label, value], i) => ({
      label, value, color: genderColors[i % genderColors.length]
    }));
    // El conteo va en la leyenda: una porción menor a ~7% no lleva rótulo
    // dentro del arco y el grupo parecía no existir (Alliance, 2026-12-18).
    // El % exacto lo da el análisis, que divide por quienes respondieron.
    drawDonutChart(doc, conSinRespuesta(slices, demographics.gender), {
      title: 'Participación por Género',
      note: templates.generateDemographicAnalysis('gender', demographics.gender, demographics.total)
    });
    doc.y += 8;
  }

  if (hasKeys(demographics.estadoCivil)) {
    demographicBlock('estadoCivil', 'Participación por Estado Civil', toBars(Object.entries(demographics.estadoCivil)));
  }
  if (hasKeys(demographics.education)) {
    demographicBlock('education', 'Distribución por Nivel de Estudio', toBars(Object.entries(demographics.education)));
  }
  if (hasKeys(demographics.estrato)) {
    demographicBlock('estrato', 'Participación por Estrato Socioeconómico',
      toBars(Object.entries(demographics.estrato).sort((a, b) => a[0].localeCompare(b[0]))));
  }
  if (hasValues(demographics.ageRanges)) {
    demographicBlock('ageRanges', 'Distribución por Rangos de Edad', toBars(Object.entries(demographics.ageRanges)));
  }
  if (hasKeys(demographics.dependents)) {
    demographicBlock('dependents', 'Personas que dependen económicamente',
      toBars(['Ninguna', 'Uno', 'Dos', 'Tres', 'Cuatro o más']
        .filter(k => demographics.dependents[k] != null)
        .map(k => [k, demographics.dependents[k] || 0])));
  }
  if (hasKeys(demographics.tipoCargo)) {
    demographicBlock('tipoCargo', 'Distribución por Tipo de Cargo', toBars(Object.entries(demographics.tipoCargo)));
  }
  if (hasKeys(demographics.tipoContrato)) {
    demographicBlock('tipoContrato', 'Distribución por Tipo de Contrato',
      toBars(Object.entries(demographics.tipoContrato).sort((a, b) => b[1] - a[1]).slice(0, 10)));
  }
  if (hasValues(demographics.antiguedadEmpresa)) {
    demographicBlock('antiguedadEmpresa', 'Antigüedad en la empresa', toBars(Object.entries(demographics.antiguedadEmpresa)));
  }
  if (hasValues(demographics.horasTrabajo)) {
    demographicBlock('horasTrabajo', 'Horas diarias de trabajo', toBars(Object.entries(demographics.horasTrabajo)));
  }

  // Departamentos / áreas: texto libre, así que puede haber muchas. Van las 7
  // más grandes y un bucket "Otros" para que la suma de las barras SIEMPRE sea
  // el total real; el párrafo sí lista todas con su conteo.
  if (hasKeys(demographics.departamento)) {
    const depEntries = Object.entries(demographics.departamento).sort((a, b) => b[1] - a[1]);
    const DEP_TOP = 7;
    const bars = toBars(depEntries.slice(0, DEP_TOP));
    const otrosCount = depEntries.slice(DEP_TOP).reduce((acc, [, v]) => acc + v, 0);
    if (otrosCount > 0) {
      bars.push({ label: `Otros (${depEntries.length - DEP_TOP} áreas)`, value: otrosCount, color: ui.COLORS.noData });
    }
    demographicBlock('departamento', 'Distribución por Departamento / Área', bars);
  }

  // ==========================================================
  // FACTORES DE RIESGO PSICOSOCIAL - Overview
  // ==========================================================
  const generalIntra = addCounts(aggResults.intralaboralA.overall, aggResults.intralaboralB.overall);
  const generalExtra = aggResults.extralaboral.general.overall || {};
  const stressGeneral = aggResults.estres.general;
  const stressTotal = sumCounts(stressGeneral);
  const highPct = (counts) => {
    const total = sumCounts(counts);
    return total > 0 ? (((counts.riesgo_alto || 0) + (counts.riesgo_muy_alto || 0)) / total * 100).toFixed(1) : 0;
  };

  ui.sectionTitle(doc, 'Factores de riesgo psicosocial', { space: 260 });
  // Un solo número de "evaluados" en toda la página: el de la población con
  // resultados, que es con la que se arman las gráficas. status='completed'
  // difiere cuando hay baterías parciales importadas y se veían dos cifras.
  const evaluadosInforme = aggResults.population.total;
  ui.statCards(doc, [{ value: evaluadosInforme, label: 'Participantes Evaluados' }]);
  drawLevelCards(doc, [
    { title: 'Condiciones Intralaborales', counts: generalIntra },
    { title: 'Condiciones Extralaborales', counts: generalExtra },
    { title: 'Estrés', counts: stressGeneral }
  ]);
  narrative(`De los ${evaluadosInforme} participantes evaluados: el ${highPct(generalIntra)}% presenta riesgo alto o muy alto en condiciones intralaborales, el ${highPct(generalExtra)}% en condiciones extralaborales, y el ${highPct(stressGeneral)}% en sintomatología asociada al estrés.`);
  narrative(templates.buildCoverageText({
    convocados: totalParticipants,
    evaluados: evaluadosInforme,
    noAutorizaron: declinedParticipants,
  }));

  // ==========================================================
  // CONDICIONES INTRALABORALES - Per-form tables + narrative
  // ==========================================================
  ui.chapter(doc, 'Condiciones intralaborales', 'Los factores intralaborales son entendidos como aquellas características del trabajo y de su organización que influyen en la salud y bienestar del individuo. Los resultados se presentan de forma separada para la Forma A (jefaturas, profesionales y técnicos) y la Forma B (auxiliares y operarios), con su interpretación por dominio y dimensión.');

  const renderedIntraA = renderIntralaboralForm('A');
  const renderedIntraB = renderIntralaboralForm('B');

  // Fallback: if per-form detection produced nothing, show the combined table.
  if (!renderedIntraA && !renderedIntraB) {
    const rows = combinedIntraRows(aggResults);
    if (rows.length > templates.DOMAIN_ORDER.length) drawColorCodedRiskTable(doc, rows);
  }
  note('Nota: Los resultados se interpretan de acuerdo con los baremos oficiales de la Resolución 2764 de 2022.');

  // ==========================================================
  // CONDICIONES EXTRALABORALES - Per-form tables + narrative
  // ==========================================================
  ui.chapter(doc, 'Condiciones extralaborales', 'Comprenden los aspectos del entorno familiar, social y económico del trabajador, así como las condiciones del lugar de vivienda, que pueden influir en su salud y bienestar. Los resultados se presentan separados por forma.');

  const renderedExtraA = renderExtralaboralForm('A');
  const renderedExtraB = renderExtralaboralForm('B');

  // Fallback: combined extralaboral table + narrative if no per-form data
  if (!renderedExtraA && !renderedExtraB) {
    const { dimensions } = aggResults.extralaboral.general;
    const extraDimKeys = templates.EXTRALABORAL_DIMENSIONS.filter(dk => dimensions[dk] && sumCounts(dimensions[dk]) > 0);
    if (extraDimKeys.length > 0) {
      drawExtralaboralResults(dimensions, extraDimKeys, 'Distribución del riesgo por dimensión extralaboral');
    }
  }

  // ==========================================================
  // ESTRÉS
  // ==========================================================
  ui.chapter(doc, 'Percepción de sintomatología asociada al estrés', 'El estrés es una respuesta del organismo ante situaciones que generan tensión. Puede producir enfermedad a través de respuestas fisiológicas prolongadas y conductas de riesgo. Los resultados se presentan separados por forma.');

  const renderedStressA = renderStressForm('A');
  const renderedStressB = renderStressForm('B');

  // Fallback: combined stress bars + narrative if no per-form data
  if (!renderedStressA && !renderedStressB && stressTotal > 0) {
    drawLevelCards(doc, [{ title: 'Sintomatología Asociada al Estrés', counts: stressGeneral }], { columns: 1 });
    templates.generateStressAnalysis(stressGeneral, null).forEach(narrative);
  }

  // Stress typology chart (combined across both forms)
  if (stressTypology && Object.keys(stressTypology).length > 0 && stressTotal > 0) {
    ui.subheading(doc, 'Tipología de Síntomas de Estrés (general)', { space: 190, before: 14 });
    drawBarList(doc, toBars(Object.entries(stressTypology)), {
      title: 'Contribución por Tipo de Síntoma (%)', maxValue: 100, after: 12
    });
    narrative('Los principales tipos de sintomatología reportados son:');
    ui.list(doc, Object.entries(stressTypology).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([name, pct]) => `${name}: ${pct}%`), { numbered: true });
  }

  // ==========================================================
  // MATRIZ DE RIESGO PARA PRIORIZACIÓN
  // ==========================================================
  ui.sectionTitle(doc, 'Matriz de riesgo para priorización', { space: 200 });
  narrative('La siguiente matriz permite priorizar las intervenciones considerando la magnitud del riesgo (proporción de trabajadores en riesgo medio, alto y muy alto) por cada dimensión evaluada.');
  if (riskMatrix && riskMatrix.length > 0) {
    drawRiskPrioritizationMatrix(doc, [...riskMatrix]
      .sort((a, b) => b.magnitud - a.magnitud)
      .map(item => ({ ...item, label: dimName(item.dimension) })));
  }
  note('Magnitud: % de trabajadores en riesgo medio + alto + muy alto. Verde: <40%, Amarillo: 40-60%, Naranja: 60-80%, Rojo: >80%.');

  // ==========================================================
  // DEMANDAS DEL TRABAJO POR TIPO DE CARGO
  // ==========================================================
  if (demandasPorCargo && demandasPorCargo.length > 0) {
    ui.sectionTitle(doc, 'Demandas del trabajo por tipo de cargo', { space: 240 });
    narrative('Esta sección desglosa los resultados del dominio Demandas del Trabajo por tipo de cargo (Jefatura, Profesional / Técnico, Auxiliar / Asistente, Operario / Servicios generales). Es información de referencia para los Programas de Vigilancia Epidemiológica (PVE) y para sustentar solicitudes ante el Ministerio del Trabajo, ya que permite identificar grupos ocupacionales con mayor exposición a las exigencias del puesto.');

    // Resumen por cargo: número de personas en cada nivel.
    ui.subheading(doc, 'Distribución de riesgo en Demandas del Trabajo (Total dominio)', { size: 11, space: 130 });
    drawLevelCards(doc, demandasPorCargo.map(c => ({ title: `${c.cargo} (n=${c.participantCount})`, counts: c.domainCounts })),
      { columns: 2, show: 'count', keepEmpty: true });

    ui.list(doc, demandasPorCargo.filter(c => sumCounts(c.domainCounts) > 0).map(c => {
      const total = sumCounts(c.domainCounts);
      const low = (c.domainCounts.sin_riesgo || 0) + (c.domainCounts.riesgo_bajo || 0);
      return {
        label: `${c.cargo} (n=${c.participantCount}): `,
        text: `${highPct(c.domainCounts)}% en riesgo alto/muy alto, ${(low / total * 100).toFixed(1)}% sin riesgo o riesgo bajo en Demandas del Trabajo.`
      };
    }), { after: 10 });

    // Tabla detallada por dimensión × cargo
    demandasPorCargo.forEach(c => {
      const dimensionEntries = Object.entries(c.dimensions);
      if (dimensionEntries.length === 0) return;
      drawColorCodedRiskTable(doc, dimensionEntries.map(([dimKey, counts]) => ({ label: dimName(dimKey), ...counts })),
        { heading: { text: `${c.cargo} — Detalle por dimensión (n=${c.participantCount})`, size: 11 } });
    });

    note('Nota: La clasificación por tipo de cargo proviene del campo "Tipo de cargo" diligenciado en la Ficha de Datos Generales (Resolución 2646/2008). Los participantes sin tipo de cargo registrado no se incluyen en esta tabla.');
  }

  // ==========================================================
  // RESULTADOS POR ÁREA (if applicable)
  // ==========================================================
  // Primero las evaluaciones del consolidado (centros de costo); las sedes solo
  // en el informe de una evaluación (en el consolidado van omitidas).
  const gruposResultados = [
    ...evaluationGroups.map(g => ({ prefijo: 'Evaluación', nombre: g.name, agg: g.agg })),
    ...(omitirSedes ? [] : Object.entries(areaResults || {}).map(([nombre, agg]) => ({ prefijo: 'Resultados', nombre, agg }))),
  ];
  if (evaluacionesOmitidas.length > 0) {
    ui.sectionTitle(doc, 'Resultados por evaluación');
    narrative(`Para proteger la confidencialidad de los resultados individuales, no se presentan por separado las evaluaciones con menos de 5 personas evaluadas: ${evaluacionesOmitidas.join('; ')}. Sus resultados sí están incluidos en los totales de este informe.`);
  }
  for (const { prefijo, nombre: areaName, agg: areaAgg } of gruposResultados) {
    ui.chapter(doc, `${prefijo}: ${areaName}`);
    const areaIntra = addCounts(areaAgg.intralaboralA.overall, areaAgg.intralaboralB.overall);
    const areaExtraDimensions = areaAgg.extralaboral.general.dimensions;
    const areaExtra = areaAgg.extralaboral.general.overall || {};
    const areaStress = areaAgg.estres.general;

    ui.statCards(doc, [{ value: areaAgg.population.total, label: 'Participantes' }]);
    drawLevelCards(doc, [
      { title: 'Intralaboral', counts: areaIntra },
      { title: 'Extralaboral', counts: areaExtra },
      { title: 'Estrés', counts: areaStress }
    ]);

    // Lectura del grupo: sin ella la sección era solo gráficas y tablas, y el
    // evaluador tenía que redactar a mano la interpretación de cada centro.
    const lecturaGlobal = [
      templates.generateFormGeneralAnalysis('intralaboral', areaIntra),
      templates.generateFormGeneralAnalysis('extralaboral', areaExtra),
      (templates.generateStressAnalysis(areaStress) || [])[0],
    ].filter(Boolean);
    const grupoDims = [];
    templates.DOMAIN_ORDER.forEach(domainKey => {
      const dimsDominio = new Set([
        ...(templates.DOMAIN_DIMENSIONS[domainKey].A || []),
        ...(templates.DOMAIN_DIMENSIONS[domainKey].B || [])
      ]);
      dimsDominio.forEach(key => grupoDims.push({
        key, counts: addCounts(areaAgg.intralaboralA.dimensions[key], areaAgg.intralaboralB.dimensions[key])
      }));
    });
    templates.EXTRALABORAL_DIMENSIONS.forEach(key => {
      if (areaExtraDimensions[key]) grupoDims.push({ key, counts: areaExtraDimensions[key] });
    });
    const resumenDims = templates.generateGroupDimensionsSummary(areaName, grupoDims);
    if (lecturaGlobal.length > 0 || resumenDims) {
      ui.subheading(doc, `Análisis de resultados - ${areaName}`);
    }
    lecturaGlobal.forEach(narrative);
    narrative(resumenDims);
    // Ampliación de cada dimensión en riesgo: es lo que el plan de
    // intervención del centro necesita, y las demás ya quedan nombradas arriba.
    // Tope de 5 (las de mayor % en riesgo) para que un centro muy afectado no
    // se convierta en 20 párrafos; el resumen de arriba ya las nombra todas.
    grupoDims
      .map(d => ({ ...d, r: templates.classifyGroupRisk(d.counts) }))
      .filter(d => d.r.tier === 'riesgo')
      .sort((x, y) => parseFloat(y.r.highPct) - parseFloat(x.r.highPct))
      .slice(0, 5)
      .forEach(d => narrative(templates.generateDimensionNarrative(d.key, d.counts)));

    drawColorCodedRiskTable(doc, combinedIntraRows(areaAgg),
      { heading: { text: `Condiciones Intralaborales - ${areaName}`, size: 11.5, before: 12 } });
    const areaExtraRows = templates.EXTRALABORAL_DIMENSIONS
      .filter(key => areaExtraDimensions[key] && sumCounts(areaExtraDimensions[key]) > 0)
      .map(key => ({ label: dimName(key), ...areaExtraDimensions[key] }));
    if (areaExtraRows.length > 0) {
      drawColorCodedRiskTable(doc, areaExtraRows,
        { heading: { text: `Condiciones Extralaborales - ${areaName}`, size: 11.5, before: 12 } });
    }
  }

  // ==========================================================
  // ESTRATEGIAS DE AFRONTAMIENTO (COPING)
  // ==========================================================
  if (sumCounts(aggResults.coping.overall) > 0) {
    ui.chapter(doc, 'Estrategias de afrontamiento (Brief COPE)', 'El Brief COPE (COPE-28) evalúa las estrategias de afrontamiento ante situaciones de estrés. Se compone de 14 subescalas agrupadas en: afrontamiento centrado en el problema, centrado en la emoción, y evitativo.');

    drawDonutChart(doc, COPING_ORDER.map(key => ({
      label: COPING_LEVEL_LABELS[key],
      value: aggResults.coping.overall[key] || 0,
      color: COPING_COLORS[key]
    })), {
      title: 'Nivel General de Estrategias de Afrontamiento',
      legendLabel: (d, pct) => `${d.label} (${pct.toFixed(1)}%)`
    });

    // Category summary
    const categoryEntries = Object.entries(aggResults.coping.categories);
    if (categoryEntries.length > 0) {
      ui.subheading(doc, 'Resultados por Categoría:', { size: 11 });
      const catNames = {
        problem_focused_total: 'Centrado en el problema',
        emotion_focused_total: 'Centrado en la emoción',
        avoidant_total: 'Evitativo'
      };
      ui.list(doc, categoryEntries.map(([catKey, counts]) => {
        const catTotal = sumCounts(counts);
        const highUse = (counts.alto || 0) + (counts.muy_alto || 0);
        const pct = catTotal > 0 ? ((highUse / catTotal) * 100).toFixed(0) : 0;
        return { label: `${catNames[catKey] || catKey}: `, text: `${pct}% uso alto o muy alto.` };
      }), { after: 10 });
    }

    // Personas por nivel en cada subescala
    const subscaleEntries = Object.entries(aggResults.coping.subscales);
    if (subscaleEntries.length > 0) {
      drawHeatTable(doc, 'Subescala', subscaleEntries.map(([key, counts]) => ({ label: dimName(key), counts })), COPING_ORDER, COPING_LEVEL_LABELS,
        { heading: { text: 'Subescalas de Afrontamiento (Brief COPE)', size: 11 } });
    }
  }

  // ==========================================================
  // FATIGA LABORAL (SOFI-SM) - instrumento complementario
  // ==========================================================
  // Condicional como el COPE: sin filas 'sofi' (evaluación sin include_sofi
  // o nadie lo respondió) la sección no existe y el informe queda igual.
  const sofi = summarizeSofi(aggResults.sofi);
  if (sofi.n > 0) {
    ui.chapter(doc, 'Fatiga laboral (SOFI-SM)', templates.SOFI_INTRO);
    narrative(`Respondieron el cuestionario ${sofi.n} ${sofi.n === 1 ? 'persona' : 'personas'}. Las seis dimensiones evaluadas son:`);
    ui.list(doc, templates.SOFI_DIMENSIONS.map(k => ({
      label: `${dimName(k)}: `, text: templates.SOFI_DIMENSION_DESCRIPTIONS[k]
    })), { size: 9, gap: 3, after: 10 });

    // Distribución de la población por nivel del índice global.
    const sofiIndexTotal = sumCounts(sofi.indexCounts);
    if (sofiIndexTotal > 0) {
      drawDonutChart(doc, SOFI_ORDER.map(k => ({
        label: `${templates.SOFI_LEVELS[k].name} (${templates.SOFI_LEVELS[k].range})`,
        value: sofi.indexCounts[k] || 0,
        color: SOFI_COLORS[k]
      })), {
        title: 'Nivel de Fatiga Global (SSM-Index)',
        legendLabel: (d, pct) => `${d.label} (${pct.toFixed(1)}%)`
      });
    }

    // Promedio por dimensión (escala fija 0-100, color = nivel del promedio).
    const avgEntries = templates.SOFI_DIMENSIONS
      .filter(k => sofi.dimAverages[k] != null)
      .map(k => ({ label: dimName(k), score: sofi.dimAverages[k], level: templates.classifySofiScore(sofi.dimAverages[k]) }));
    if (sofi.indexMean != null) {
      avgEntries.push({ label: 'SSM-Index (global)', score: sofi.indexMean, level: templates.classifySofiScore(sofi.indexMean) });
    }
    drawSofiBars(doc, 'Promedio por dimensión (0-100)', avgEntries);

    // Distribución por nivel en cada dimensión.
    const stackRows = templates.SOFI_DIMENSIONS
      .filter(k => sofi.dimCounts[k] && sumCounts(sofi.dimCounts[k]) > 0)
      .map(k => ({ label: dimName(k), counts: sofi.dimCounts[k] }));
    if (sofiIndexTotal > 0) stackRows.push({ label: 'Fatiga Global (SSM-Index)', counts: sofi.indexCounts });
    if (stackRows.length > 0) {
      drawStackedRiskBars(doc, stackRows, {
        title: 'Distribución por nivel de fatiga (% de personas)',
        keepWith: 30,
        scale: {
          order: SOFI_ORDER, colors: SOFI_COLORS, labels: SOFI_LABELS,
          highKeys: ['inadecuado_ii', 'inaceptable'], highLabel: '% prior.'
        }
      });
      note('"% prior." = porcentaje de personas en nivel inadecuado II o inaceptable (acciones prioritarias o inmediatas).');
    }

    // Análisis dinámico.
    const sofiParagraphs = templates.generateSofiAnalysis(sofi);
    if (sofiParagraphs.length > 0) {
      ui.subheading(doc, 'Análisis');
      sofiParagraphs.forEach(narrative);
    }

    drawSofiLevelTable(doc);
    drawSofiMethodNote(doc);
  }

  // ==========================================================
  // PREGUNTAS CON MAYOR PROPORCIÓN DE RESPUESTAS DE RIESGO
  // Descriptivo por ítem (no es un nivel de riesgo: la Batería califica por
  // dimensión). Ver utils/item-risk-analysis.js.
  // ==========================================================
  const itemRiskSections = [
    ['intralaboral_a', 'Intralaboral – Forma A (jefes, profesionales y técnicos)'],
    ['intralaboral_b', 'Intralaboral – Forma B (auxiliares y operarios)'],
    ['extralaboral', 'Extralaboral'],
    ['estres', 'Síntomas de estrés'],
  ].filter(([k]) => itemRisk && itemRisk[k] && itemRisk[k].items.length > 0);

  if (itemRiskSections.length > 0) {
    ui.chapter(doc, 'Preguntas con mayor proporción de respuestas de riesgo', 'Como complemento a los resultados por dimensión, se presentan las preguntas en las que una mayor proporción de trabajadores respondió en la dirección de riesgo. Permiten identificar situaciones concretas sobre las cuales enfocar la intervención dentro de cada dimensión.');
    narrative('Se considera respuesta de riesgo "Siempre" o "Casi siempre" en las preguntas que describen una condición desfavorable, y "Nunca" o "Casi nunca" en las que describen una condición favorable (por ejemplo, "Mi jefe me trata con respeto"). En el cuestionario de estrés, haber presentado el síntoma "Siempre" o "Casi siempre". El porcentaje se calcula sobre quienes respondieron cada pregunta.');
    note('Nota: la Batería oficial clasifica el nivel de riesgo por dimensión y dominio, no por pregunta. Esta tabla es un insumo descriptivo para orientar las acciones y no constituye un nivel de riesgo. Se omiten las preguntas respondidas por menos de 5 personas.');

    itemRiskSections.forEach(([key, title]) => {
      const data = itemRisk[key];
      drawTable(doc, [
        { label: 'N.º', width: 0.07, align: 'center' },
        { label: 'Pregunta', width: 0.37 },
        { label: key === 'estres' ? 'Grupo de síntomas' : 'Dimensión', width: 0.22 },
        { label: 'Resp. riesgo', width: 0.13, align: 'center' },
        { label: 'Personas', width: 0.11, align: 'center' },
        { label: '%', width: 0.1, align: 'center' },
      ], data.items.map(it => [
        String(it.numero),
        it.texto,
        key === 'estres' ? (it.dimension || '') : formatDimensionName(it.dimension || ''),
        it.respuestaRiesgo,
        `${it.enRiesgo} de ${it.respondieron}`,
        { text: `${String(it.pct).replace('.', ',')}%`, bold: true, color: ui.COLORS.blue },
      ]), { heading: { text: `${title}  (${data.respondents} personas)`, size: 11.5, before: 12 }, fontSize: 8, cellPadding: 5 });
    });
  }

  // Orden final (Petroworks, dic-2026): conclusiones (con el nivel de riesgo
  // de la empresa), recomendaciones y plan de intervención; la firma cierra.
  const topRisk = atRiskDimensions.filter(d => d.highRiskPct > 20).slice(0, 10);
  const topRiskItems = dims => dims.map(d => `${dimName(d.dimension)} (${d.highRiskPct.toFixed(0)}% en riesgo alto/muy alto)`);

  // ==========================================================
  // CONCLUSIONES
  // ==========================================================
  ui.chapter(doc, 'Conclusiones');

  const renderTopRiskList = () => {
    if (topRisk.length === 0) return;
    ui.subheading(doc, 'Las dimensiones que requieren mayor atención son:', { size: 10, color: ui.COLORS.text, before: 2 });
    ui.list(doc, topRiskItems(topRisk.slice(0, 5)));
  };

  const conclParas = paragraphsOf(t.conclusiones);
  if (conclParas.length === 0) {
    renderTopRiskList();
  } else {
    // Weave the auto-generated at-risk-dimension list in just before the
    // closing (last) paragraph, matching the reference report layout.
    const lastIdx = conclParas.length - 1;
    conclParas.forEach((p, i) => {
      if (i === lastIdx) renderTopRiskList();
      narrative(p);
    });
  }

  // Nivel de riesgo de la empresa (Res. 2764/2022, art. 3), dentro de las
  // conclusiones: pedido de Petroworks (dic-2026), un solo título que reúna
  // la conclusión y el nivel de la empresa.
  drawCompanyRiskLevel(doc, companyRisk);

  // ==========================================================
  // RECOMENDACIONES
  // ==========================================================
  ui.sectionTitle(doc, 'Recomendaciones');
  narrative('Con base en los resultados obtenidos se recomienda:');

  // El "cada 12 meses" de la plantilla contradecía la periodicidad legal de la
  // sección de nivel de riesgo (cada dos años con riesgo medio/bajo).
  const seguimiento = companyRisk && companyRisk.periodicity === 'anual'
    ? 'Realizar la evaluación de factores de riesgo psicosocial de forma anual, conforme al artículo 3 de la Resolución 2764 de 2022, por el nivel de riesgo intralaboral identificado (ver "Nivel de riesgo psicosocial de la empresa" en las conclusiones).'
    : companyRisk && companyRisk.periodicity === 'bienal'
      ? 'Realizar la evaluación de factores de riesgo psicosocial cada dos años, conforme al artículo 3 de la Resolución 2764 de 2022, por el nivel de riesgo intralaboral identificado (ver "Nivel de riesgo psicosocial de la empresa" en las conclusiones), o de forma anual si se identifican efectos negativos en la salud, el bienestar o el trabajo.'
      : null;
  ui.list(doc, paragraphsOf(t.recomendaciones)
    .map(p => (seguimiento && p.trim() === templates.SEGUIMIENTO_12_MESES ? seguimiento : p)), { numbered: true, gap: 6 });

  ui.subheading(doc, 'Intervención prioritaria:', { size: 11 });
  narrative(t.intervencionPrioritaria);
  if (topRisk.length > 0) ui.list(doc, topRiskItems(topRisk));

  // ==========================================================
  // PLAN DE ACCIÓN DE INTERVENCIÓN PSICOSOCIAL
  // ==========================================================
  ui.chapter(doc, 'Plan de acción de intervención psicosocial', 'A partir de los resultados obtenidos se propone el siguiente plan de acción, organizado por dominio y por factor, con el objetivo y las acciones sugeridas para la intervención y el monitoreo del riesgo psicosocial. El nivel de riesgo indicado corresponde al resultado medido en la población evaluada.');

  const planLevelFor = (key) => {
    let counts;
    if (key === 'extralaboral') counts = aggResults.extralaboral.general.overall || {};
    else if (key === 'estres') counts = aggResults.estres.general || {};
    else counts = addCounts(aggResults.intralaboralA.domains[key], aggResults.intralaboralB.domains[key]);
    const r = templates.classifyGroupRisk(counts);
    return r.total > 0 ? r.label : null;
  };

  templates.INTERVENTION_PLAN_ORDER.forEach(key => {
    const plan = templates.INTERVENTION_PLAN[key];
    if (!plan) return;
    const title = templates.INTERVENTION_PLAN_TITLES[key] || key;
    const level = planLevelFor(key);
    ui.subheading(doc, level ? `${title}  (nivel de riesgo ${level})` : title, { space: 120, before: 14 });
    ui.callout(doc, { title: 'Objetivo:', text: plan.objetivo });
    ui.subheading(doc, 'Acciones:', { size: 10, color: ui.COLORS.text, space: 30, before: 0 });
    ui.list(doc, plan.acciones, { numbered: true, size: 9 });
  });

  drawPlanComplement(doc, t.planIntervencionComplemento);

  // La firma cierra el informe después del plan.
  drawEvaluatorSignature(doc, evaluator);
}

const COMPANY_FACTOR_LABELS = {
  intra: 'Intralaboral',
  extra: 'Extralaboral',
  estres: 'Estrés',
  general: 'General (intralaboral + extralaboral)',
};

/**
 * Subsección de CONCLUSIONES "Nivel de riesgo psicosocial de la empresa": el nivel de cada factor
 * por forma (promedio del puntaje bruto → transformado → baremo) y la
 * periodicidad de la próxima evaluación que de ahí se deriva (art. 3 de la
 * Res. 2764/2022). Ver utils/company-risk-level.js.
 */
function drawCompanyRiskLevel(doc, companyRisk) {
  if (!companyRisk || companyRisk.rows.length === 0) return;
  const p = text => ui.paragraph(doc, text);
  // Subtítulo dentro de CONCLUSIONES (no sección propia).
  ui.subheading(doc, 'Nivel de riesgo psicosocial de la empresa', { space: 390, before: 14 });
  p('De acuerdo con el parágrafo del artículo 3 de la Resolución 2764 de 2022, el nivel de riesgo psicosocial de la empresa se establece con el promedio del puntaje bruto total de los trabajadores, transformado con la fórmula del Manual del Usuario de la Batería y comparado con los baremos; el nivel intralaboral se calcula por separado para la Forma A (cargos de nivel técnico, profesional y directivo) y la Forma B (cargos de nivel auxiliar y operativo). Para el extralaboral, el estrés y el puntaje general, este informe aplica el mismo procedimiento con el baremo del grupo ocupacional que corresponde a cada forma.');
  p('Este es el nivel de riesgo de la empresa. Los párrafos de las secciones por factor describen otra cosa: cómo se distribuyen los trabajadores entre los niveles de riesgo.');

  const fmt = n => String(n.toFixed(1)).replace('.', ',');
  drawTable(doc, [
    { label: 'Factor', width: 0.36 },
    { label: 'Forma', width: 0.12, align: 'center' },
    { label: 'Personas', width: 0.12, align: 'center' },
    { label: 'Puntaje transformado', width: 0.16, align: 'center' },
    { label: 'Nivel de riesgo', width: 0.24, align: 'center' },
  ], companyRisk.rows.map(r => [
    COMPANY_FACTOR_LABELS[r.factor],
    `Forma ${r.form}`,
    String(r.n),
    fmt(r.score),
    levelCell(r.level, (RISK_LABELS[r.level] || r.level).toUpperCase()),
  ]), { fontSize: 9, boldFirst: true });

  const intra = companyRisk.rows.filter(r => r.factor === 'intra');
  if (companyRisk.periodicity) {
    const describe = r => `Forma ${r.form}: ${(RISK_LABELS[r.level] || r.level).toLowerCase()}`;
    const niveles = intra.map(describe).join('; ');
    const title = 'Periodicidad de la próxima evaluación';
    if (companyRisk.periodicity === 'anual') {
      const altasList = intra.filter(r => r.level === 'riesgo_alto' || r.level === 'riesgo_muy_alto').map(r => `la Forma ${r.form}`);
      const altas = altasList.join(' y ');
      ui.callout(doc, { title, text: `El nivel de riesgo psicosocial intralaboral de la empresa es: ${niveles}. Como ${altas} ${altasList.length > 1 ? 'se ubican' : 'se ubica'} en riesgo alto o muy alto, conforme al artículo 3 de la Resolución 2764 de 2022 la evaluación de factores de riesgo psicosocial debe realizarse de forma ANUAL, enmarcada en el sistema de vigilancia epidemiológica de factores de riesgo psicosocial, y se requiere intervención en la fuente de forma inmediata.` });
    } else {
      ui.callout(doc, { title, text: `El nivel de riesgo psicosocial intralaboral de la empresa es: ${niveles}. Al no ubicarse ninguna forma en riesgo alto o muy alto, conforme al artículo 3 de la Resolución 2764 de 2022 la evaluación de factores de riesgo psicosocial debe realizarse CADA DOS AÑOS, con intervención tanto en la fuente como en el trabajador. Si se identifican factores de riesgo que estén causando efectos negativos en la salud, el bienestar o el trabajo, la evaluación debe realizarse de forma anual.` });
    }
    p('La periodicidad se cuenta a partir del inicio de la ejecución de las acciones de intervención y control.');
  }

  const notas = ['Nota: cada factor incluye a las personas con el puntaje total de ese cuestionario calculable; el general solo a quienes tienen calculables tanto el intralaboral como el extralaboral. La periodicidad la determina únicamente el factor intralaboral.'];
  if (companyRisk.sinForma > 0) {
    notas.push(`${companyRisk.sinForma} ${companyRisk.sinForma === 1 ? 'persona respondió' : 'personas respondieron'} extralaboral o estrés sin cuestionario intralaboral; sin la forma no se puede asignar su baremo, por lo que no entra en esta tabla.`);
  }
  // Por qué un total no es calculable, según el Manual: en intra y extra basta
  // una dimensión incompleta; en estrés se exigen las 31 preguntas.
  const motivo = {
    intra: 'intralaboral (preguntas sin responder en alguna dimensión; el Manual exige todas las respuestas de cada dimensión, salvo una omisión en las que la admiten)',
    extra: 'extralaboral (preguntas sin responder en alguna dimensión; el Manual exige todas las respuestas de cada dimensión, salvo una omisión en características de la vivienda)',
    estres: 'estrés (alguna de las 31 preguntas sin responder; el Manual exige todas)',
  };
  for (const form of ['A', 'B']) {
    const nc = (companyRisk.noCalculables || {})[form] || {};
    const partes = ['intra', 'extra', 'estres'].filter(k => nc[k] > 0)
      .map(k => `${nc[k]} ${nc[k] === 1 ? 'persona' : 'personas'} en ${motivo[k]}`);
    if (partes.length === 0) continue;
    const total = ['intra', 'extra', 'estres'].reduce((s, k) => s + (nc[k] || 0), 0);
    const quien = total === 1
      ? 'Esa persona respondió el cuestionario y entra en los demás factores, salvo el general'
      : 'Esas personas respondieron el cuestionario y entran en los demás factores, salvo el general';
    notas.push(`Forma ${form}: puntaje total no calculable para ${partes.join('; ')}. ${quien}; por eso el número de personas puede variar entre factores de una misma forma.`);
  }
  if (companyRisk.excluidos > 0) {
    notas.push(`${companyRisk.excluidos} ${companyRisk.excluidos === 1 ? 'persona tiene' : 'personas tienen'} resultados calculados con una versión anterior de la plataforma que no permite establecer el puntaje bruto total con el factor oficial; no ${companyRisk.excluidos === 1 ? 'entra' : 'entran'} en los factores afectados. Recalcular sus resultados las incluye.`);
  }
  ui.paragraph(doc, notas.join(' '), { size: 8, color: ui.COLORS.faint, lineGap: 1.5 });
}

/**
 * Resumen ejecutivo (una página, después de la portada). Pedido de Petroworks
 * (dic-2026): quien recibe el informe en la empresa no lee 70 páginas. Solo
 * reúne cifras que el informe ya calcula más adelante; no introduce ninguna.
 */
function drawExecutiveSummary(doc, { evaluation, aggResults, atRiskDimensions, companyRisk }) {
  const pop = aggResults.population || {};
  if (!pop.total) return;
  doc.addPage();
  const subStyle = { size: 11.5, before: 6 };
  const pctAlto = (counts) => {
    const total = sumCounts(counts || {});
    if (!total) return null;
    return (((counts.riesgo_alto || 0) + (counts.riesgo_muy_alto || 0)) / total * 100).toFixed(1);
  };

  const formas = [pop.formaA ? `Forma A: ${pop.formaA}` : null, pop.formaB ? `Forma B: ${pop.formaB}` : null].filter(Boolean).join('; ');
  ui.chapter(doc, 'Resumen ejecutivo', `Se evaluaron ${pop.total} trabajadores de ${evaluation.company_name}${formas ? ` (${formas})` : ''} con la Batería de Instrumentos para la Evaluación de Factores de Riesgo Psicosocial del Ministerio de la Protección Social. Este resumen reúne los resultados principales; el detalle, la metodología y el plan de intervención están en las secciones siguientes.`);

  // Distribución por factor (A + B)
  const factores = [
    ['Condiciones intralaborales', pctAlto(addCounts(aggResults.intralaboralA.overall, aggResults.intralaboralB.overall))],
    ['Condiciones extralaborales', pctAlto(aggResults.extralaboral.general.overall)],
    ['Síntomas de estrés', pctAlto(aggResults.estres.general)],
  ].filter(([, v]) => v != null);
  if (factores.length > 0) {
    ui.subheading(doc, 'Trabajadores en riesgo alto o muy alto, por factor', subStyle);
    ui.statCards(doc, factores.map(([label, v]) => ({ value: `${v.replace('.', ',')}%`, label })));
  }

  // Nivel de riesgo de la empresa (Res. 2764/2022, art. 3)
  if (companyRisk && companyRisk.rows.length > 0) {
    const fmt = n => String(n.toFixed(1)).replace('.', ',');
    drawTable(doc, [
      { label: 'Factor', width: 0.40 },
      { label: 'Forma', width: 0.14, align: 'center' },
      { label: 'Puntaje transformado', width: 0.22, align: 'center' },
      { label: 'Nivel de riesgo', width: 0.24, align: 'center' },
    ], companyRisk.rows.map(r => [
      COMPANY_FACTOR_LABELS[r.factor], `Forma ${r.form}`, fmt(r.score), levelCell(r.level, (RISK_LABELS[r.level] || r.level).toUpperCase()),
    ]), {
      heading: { text: 'Nivel de riesgo psicosocial de la empresa (Resolución 2764 de 2022, art. 3)', ...subStyle },
      after: 8, rowPadding: 2.8
    });
    if (companyRisk.periodicity === 'anual') {
      ui.callout(doc, { text: 'Periodicidad de la próxima evaluación: ANUAL (el nivel intralaboral de al menos una forma es alto o muy alto).' });
    } else if (companyRisk.periodicity === 'bienal') {
      ui.callout(doc, { text: 'Periodicidad de la próxima evaluación: CADA DOS AÑOS (el nivel intralaboral de ninguna forma es alto o muy alto).' });
    }
  }

  // Dimensiones priorizadas
  const prioritarias = (atRiskDimensions || []).filter(d => d.highRiskPct >= 20).slice(0, 8);
  const priorHeading = 'Dimensiones priorizadas para intervención';
  if (prioritarias.length === 0) {
    ui.subheading(doc, priorHeading, subStyle);
    ui.paragraph(doc, 'Ninguna dimensión intralaboral o extralaboral tiene un 20% o más de trabajadores en riesgo alto o muy alto.');
  } else {
    const formaTxt = f => f === 'TODOS' ? 'Extralaboral' : `Intralaboral ${f === 'A y B' ? 'A y B' : f}`;
    drawTable(doc, [
      { label: 'Dimensión', width: 0.5 },
      { label: 'Cuestionario', width: 0.19 },
      { label: '% riesgo alto o muy alto', width: 0.31 },
    ], prioritarias.map(d => [
      templates.DIMENSION_DISPLAY_NAMES[d.dimension] || d.dimension,
      formaTxt(d.form),
      { text: `${String(d.highRiskPct.toFixed(1)).replace('.', ',')}%`, bar: d.highRiskPct / 100, bold: true, color: ui.COLORS.blue },
    ]), { heading: { text: priorHeading, ...subStyle }, light: true, after: 5, rowPadding: 2.4, keepWith: 18 });
    ui.paragraph(doc, 'Se listan hasta 8 dimensiones con 20% o más de trabajadores en riesgo alto o muy alto, de mayor a menor.', { size: 8, color: ui.COLORS.faint });
  }
}

/**
 * Propuesta complementaria de intervención (campo editable
 * 'planIntervencionComplemento'). La escribe el profesional; se imprime tal
 * cual, con un formato mínimo deducido de cada línea:
 *  - "1. TÍTULO" / "2.1. Subtítulo" -> títulos;
 *  - línea que termina en ":" -> etiqueta en negrita, y las líneas siguientes
 *    (hasta el próximo título o etiqueta) van como viñetas;
 *  - "Etiqueta corta: texto" -> etiqueta en negrita + texto;
 *  - "- texto" -> viñeta; lo demás, párrafo.
 */
function drawPlanComplement(doc, lineas) {
  const items = Array.isArray(lineas) ? lineas.map(l => String(l).trim()).filter(Boolean) : [];
  if (items.length === 0) return;
  ui.sectionTitle(doc, 'Propuesta complementaria de intervención');
  let enLista = false;
  items.forEach(linea => {
    // Título: "1.", "2.1.", "2.1" con segmentos de 1-2 dígitos y texto que
    // empieza en mayúscula. Así "1.200 trabajadores…" o "3.5 horas…" siguen
    // siendo párrafos.
    const titulo = linea.length <= 140 && linea.match(/^(\d{1,2}(?:\.\d{1,2})+\.?|\d{1,2}\.)\s+([¿¡"“(]?\p{Lu}.*)$/u);
    if (titulo) {
      enLista = false;
      const nivel = titulo[1].replace(/\.$/, '').split('.').length;
      ui.subheading(doc, linea, nivel === 1 ? { size: 12, space: 40 } : { size: 10.5, color: ui.COLORS.teal, space: 30 });
      return;
    }
    const viñetaExplicita = linea.startsWith('- ') || linea.startsWith('• ');
    if (!viñetaExplicita && linea.endsWith(':') && linea.length <= 80) {
      enLista = true;
      ui.subheading(doc, linea, { size: 9.5, color: ui.COLORS.text, space: 28, before: 4, after: 4 });
      return;
    }
    // "Etiqueta: texto" solo fuera de una lista: dentro de "Acciones
    // propuestas:" una acción con dos puntos sigue siendo viñeta.
    const etiqueta = !viñetaExplicita && !enLista && linea.match(/^([^:]{3,40}):\s+(\S.*)$/);
    if (etiqueta) {
      ui.list(doc, [{ label: `${etiqueta[1]}: `, text: etiqueta[2] }], { marker: false, after: 2 });
      return;
    }
    if (viñetaExplicita || enLista) {
      ui.list(doc, [viñetaExplicita ? linea.slice(2).trim() : linea], { indent: 8, gap: 3, after: 0 });
    } else {
      ui.paragraph(doc, linea);
    }
  });
}

function fmtDate(d) {
  if (!d) return 'N/A';
  try { return new Date(d).toLocaleDateString('es-CO'); } catch { return 'N/A'; }
}

/**
 * Anexo del informe individual: preguntas y respuestas de la persona
 * (utils/answers-annex.js). Va al final, en páginas propias, con el aviso de
 * confidencialidad arriba.
 */
function drawAnswersAnnex(doc, secciones) {
  doc.addPage();
  ui.sectionTitle(doc, 'Anexo: preguntas y respuestas');
  ui.callout(doc, {
    title: 'Documento confidencial de uso exclusivo del profesional responsable de la evaluación.',
    text: 'Contiene las respuestas individuales del trabajador, que son datos sensibles (Ley 1581 de 2012) y reservados (Resolución 2646 de 2008). No debe entregarse a la empresa ni a terceros. Las preguntas condicionales que no aplicaron a la persona (atención a clientes, jefatura) no se listan; cualquier otra pregunta sin respuesta aparece como "Sin respuesta", y una pregunta con dos respuestas distintas, como "Doble marcación (anulada)", igual que en la calificación oficial.',
    bg: '#fff8e6', accent: '#b45309', size: 8.5
  });
  if (secciones.length === 0) {
    ui.paragraph(doc, 'No hay respuestas guardadas para esta persona.');
    return;
  }
  secciones.forEach(sec => {
    const headers = sec.columnas.length === 2
      ? [{ label: sec.columnas[0], width: 0.45 }, { label: sec.columnas[1], width: 0.55 }]
      : [{ label: sec.columnas[0], width: 0.07, align: 'center' }, { label: sec.columnas[1], width: 0.71 }, { label: sec.columnas[2], width: 0.22, align: 'center' }];
    drawTable(doc, headers, sec.filas, { heading: { text: sec.titulo, size: 12 }, fontSize: 8, rowPadding: 3.5 });
  });
}

module.exports = router;
