const express = require('express');
const router = express.Router();
const PDFDocument = require('pdfkit');
const db = require('../config/database');
const { auth, getOwnedCompanyIds, isSuperAdmin } = require('../middleware/auth');
const { REQUIRE_PAID_EVALUATION } = require('../config/brand');
const { analyzeItemRisk } = require('../utils/item-risk-analysis');
const { buildAnswersAnnex } = require('../utils/answers-annex');
const { computeCompanyRiskLevel } = require('../utils/company-risk-level');
const { drawPieChart, drawBarChart, drawHorizontalBarChart, drawGroupedBarChart, drawTable, createRiskSeries, drawDonutChart, drawSemicircleGauge, drawSimpleRiskBars, drawStackedRiskBars, measureStackedRiskBars, drawColorCodedRiskTable, drawRiskPrioritizationMatrix, drawSectionBanner, RISK_COLORS, RISK_ORDER, RISK_LABELS, SOFI_ORDER, SOFI_COLORS, SOFI_LABELS } = require('../utils/pdf-charts');
const { aggregateDemographics, aggregateExtendedDemographics, aggregateResultsByForm, summarizeSofi, getAtRiskDimensions, aggregateStressTypology, buildRiskPrioritizationMatrix, aggregateResultsByArea, aggregateResultsByCargo, buildDemandasPorCargo, resolveFicha, sumCounts } = require('../utils/report-data-aggregator');
const templates = require('../utils/report-templates');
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
    const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true });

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
      addFooters(doc);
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
router.post('/organizational', auth, async (req, res) => {
  try {
    const { evaluationId, includeIndividualSummaries, texts: inlineTexts } = req.body;

    if (!evaluationId) {
      return res.status(400).json({ error: 'evaluationId es requerido' });
    }

    // Informe global de varias evaluaciones de la MISMA empresa (Petroworks,
    // dic-2026: una evaluación por centro de costo). `evaluationId` sigue
    // siendo la principal (portada, textos editados); `evaluationIds` suma
    // las demás. Cada una sale además en su propia sección.
    const extraIds = Array.isArray(req.body.evaluationIds) ? req.body.evaluationIds : [];
    // Tope antes de recorrer la lista; solo ids escalares (no arreglos anidados).
    if (extraIds.length > 60 || [evaluationId, ...extraIds].some(v => typeof v !== 'string' && typeof v !== 'number')) {
      return res.status(400).json({ error: 'evaluationIds inválido' });
    }
    const evalIds = [...new Set([evaluationId, ...extraIds].map(v => String(v)))];
    if (evalIds.some(v => !/^\d{1,9}$/.test(v)) || evalIds.length > 60) {
      return res.status(400).json({ error: 'evaluationIds inválido' });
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
      return res.status(404).json({ error: 'Evaluación no encontrada' });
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
        return res.status(403).json({
          error: 'payment_required',
          unpaidCount: unpaid,
          message: `Esta evaluación tiene ${unpaid} prueba(s) con resultados pendientes de pago. Págalas en el menú "Pagos" para descargar el informe.`
        });
      }
    }

    if (!evaluation) {
      return res.status(404).json({ error: 'Evaluación no encontrada' });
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

    // Generate PDF
    const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true });

    doc.on('error', (err) => console.error('PDFKit error:', err));
    res.on('error', (err) => console.error('Response stream error:', err));

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=Informe_BRS_${evaluation.company_name.replace(/\s+/g, '_')}_${Date.now()}.pdf`);
    doc.pipe(res);

    const evaluatorObj = {
      email: evaluator?.email || '',
      fullName: evaluator?.full_name || evaluator?.email || `Evaluador ${BRAND_NAME}`,
      title: evaluator?.professional_title || 'Especialista en Psicología Ocupacional y Organizacional',
      license: evaluator?.license_number || null,
      signatureImage: evaluator?.signature_image || null,
      logoImage: evaluator?.logo_image || null,
    };

    generateOrganizationalPDF(doc, {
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
    });

    // Append individual summaries if requested
    if (includeIndividualSummaries && participantSummaries.length > 0) {
      doc.addPage();
      const m2 = doc.page.margins.left;
      const pageW2 = doc.page.width - m2 * 2;
      doc.fontSize(18).fillColor('#1E40AF').font('Helvetica-Bold')
        .text('RESÚMENES INDIVIDUALES', m2, doc.y, { width: pageW2, align: 'center' });
      doc.moveDown(0.5);
      doc.fontSize(10).fillColor('#6B7280').font('Helvetica')
        .text(`${participantSummaries.length} participante(s) con resultados calculados`, m2, doc.y, { width: pageW2, align: 'center' });

      for (const { participant, demo, resultsByType, ficha } of participantSummaries) {
        doc.addPage();
        generateIndividualPDF(doc, { participant, demo, resultsByType, ficha, evaluator: evaluatorObj, skipFooters: true });
      }
    }

    // Single footer pass covering all pages (org + individual summaries if any)
    addFooters(doc);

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

const COPING_LEVEL_COLORS = {
  muy_bajo: '#22C55E',
  bajo: '#84CC16',
  medio: '#EAB308',
  alto: '#F97316',
  muy_alto: '#EF4444'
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

function getRiskColor(level) {
  return RISK_COLORS[level] || COPING_LEVEL_COLORS[level] || SOFI_COLORS[level] || '#6B7280';
}

function ensureSpace(doc, needed) {
  if (doc.y > doc.page.height - doc.page.margins.bottom - needed) {
    doc.addPage();
  }
}

function drawHorizontalLine(doc) {
  const x = doc.page.margins.left;
  const w = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.moveTo(x, doc.y).lineTo(x + w, doc.y).strokeColor('#E5E7EB').stroke();
  doc.moveDown(0.5);
}

function formatBirthYear(val) {
  if (val == null || val === '') return null;
  const s = String(val);
  const m = s.match(/(19|20)\d{2}/);
  return m ? m[0] : s;
}

function drawRiskBar(doc, x, y, width, score, riskLevel) {
  const barHeight = 10;
  // Background
  doc.rect(x, y, width, barHeight).fillColor('#E5E7EB').fill();
  // Filled portion (score puede ser null en dimensiones no_calculable → barra vacia)
  const safeScore = Number.isFinite(score) ? score : 0;
  const fillWidth = (safeScore / 100) * width;
  doc.rect(x, y, fillWidth, barHeight).fillColor(RISK_COLORS[riskLevel] || COPING_LEVEL_COLORS[riskLevel] || '#6B7280').fill();
}

// ============================================================
// SOFI-SM (fatiga laboral) - piezas compartidas por ambos informes
// ============================================================
const SOFI_LEVEL_LEGEND_ROWS = () => SOFI_ORDER.map(k => [
  templates.SOFI_LEVELS[k].name,
  templates.SOFI_LEVELS[k].range,
  templates.SOFI_LEVELS[k].action
]);

function drawSofiLevelTable(doc, m, pageW) {
  ensureSpace(doc, 110);
  doc.x = m;
  doc.fontSize(10).fillColor('#1F2937').font('Helvetica-Bold')
    .text('Niveles de fatiga (tabla de los autores)', m, doc.y, { width: pageW });
  doc.moveDown(0.3);
  const endY = drawTable(doc, m, doc.y, pageW, [
    { label: 'Nivel', width: 0.34 },
    { label: 'Puntaje (0-100)', width: 0.22, align: 'center' },
    { label: 'Acciones', width: 0.44 }
  ], SOFI_LEVEL_LEGEND_ROWS(), { fontSize: 8, rowHeight: 16 });
  doc.x = m;
  doc.y = endY + 10;
}

// Nota metodológica obligatoria: instrumento complementario, consigna
// adaptada, cortes orientativos y la cita.
function drawSofiMethodNote(doc, m, pageW) {
  ensureSpace(doc, 120);
  doc.x = m;
  doc.fontSize(9).fillColor('#1F2937').font('Helvetica-Bold')
    .text('Nota metodológica', m, doc.y, { width: pageW });
  doc.moveDown(0.2);
  doc.fontSize(7.5).fillColor('#4B5563').font('Helvetica');
  templates.SOFI_METHOD_NOTES.forEach(note => {
    ensureSpace(doc, 24);
    doc.text(`•  ${note}`, m, doc.y, { width: pageW, align: 'justify' });
    doc.moveDown(0.25);
  });
  doc.x = m;
}

function sofiBarData(entries) {
  return entries
    .filter(e => e.score != null)
    .map(e => ({
      label: e.label,
      value: Math.round(e.score * 10) / 10,
      color: SOFI_COLORS[e.level] || '#9CA3AF'
    }));
}

function drawSofiIndividualSection(doc, dimensions, m, pageW) {
  const byKey = {};
  (dimensions || []).forEach(d => { byKey[d.dimension] = d; });
  const index = byKey[templates.SOFI_INDEX_KEY] || {};
  const dims = templates.SOFI_DIMENSIONS.map(k => byKey[k]).filter(Boolean);

  doc.fontSize(9).fillColor('#374151').font('Helvetica')
    .text(templates.SOFI_INTRO, m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(0.8);

  // Índice global destacado: medidor + nivel + acción.
  const radius = 58;
  const top = doc.y;
  const cx = m + radius + 10;
  const cy = top + radius + 4;
  const hasIndex = index.transformedScore != null;
  const lvl = templates.SOFI_LEVELS[index.riskLevel];
  drawSemicircleGauge(doc, cx, cy, radius, hasIndex ? index.transformedScore.toFixed(1) : 'N/C', {
    fillPercent: hasIndex ? Math.max(0, Math.min(1, index.transformedScore / 100)) : 0,
    fillColor: SOFI_COLORS[index.riskLevel] || '#9CA3AF',
    label: 'SSM-Index (0-100)'
  });
  const tx = cx + radius + 30;
  const tw = m + pageW - tx;
  doc.fontSize(10).fillColor('#6B7280').font('Helvetica-Bold')
    .text('FATIGA GLOBAL (SSM-INDEX)', tx, top + 6, { width: tw });
  doc.moveDown(0.2);
  doc.fontSize(16).fillColor(lvl ? SOFI_COLORS[index.riskLevel] : '#6B7280').font('Helvetica-Bold')
    .text(lvl ? lvl.name : 'No calculable', tx, doc.y, { width: tw });
  if (lvl) {
    doc.fontSize(11).fillColor('#1F2937').font('Helvetica-Bold')
      .text(lvl.action, tx, doc.y, { width: tw });
    doc.fontSize(8.5).fillColor('#6B7280').font('Helvetica')
      .text(`Rango del nivel: ${lvl.range} puntos`, tx, doc.y, { width: tw });
  }
  doc.x = m;
  doc.y = Math.max(doc.y, cy + 18) + 10;

  doc.fontSize(9.5).fillColor('#374151').font('Helvetica')
    .text(templates.generateSofiIndividualText(hasIndex ? index.transformedScore : null, index.riskLevel, dims), m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(1);

  // Barras por dimensión, escala fija 0-100 para que se lean contra los cortes.
  const bars = sofiBarData(dims.map(d => ({
    label: templates.DIMENSION_DISPLAY_NAMES[d.dimension] || d.dimension,
    score: d.transformedScore,
    level: d.riskLevel
  })));
  if (bars.length > 0) {
    ensureSpace(doc, 160);
    drawHorizontalBarChart(doc, m, doc.y, pageW, bars, {
      title: 'Puntaje por dimensión (0-100)', maxValue: 100, labelWidth: 120, barHeight: 12
    });
    doc.x = m;
    doc.moveDown(1.2);
  }

  // Detalle por dimensión.
  ensureSpace(doc, 60);
  doc.fontSize(10).fillColor('#1F2937').font('Helvetica-Bold').text('Detalle por dimensión', m, doc.y, { width: pageW });
  doc.moveDown(0.3);
  const rows = dims.map(d => {
    const l = templates.SOFI_LEVELS[d.riskLevel];
    return [
      templates.DIMENSION_DISPLAY_NAMES[d.dimension] || d.dimension,
      d.transformedScore != null ? d.transformedScore.toFixed(1) : 'N/C',
      d.rawScore != null ? String(d.rawScore) : 'N/C',
      l ? l.name : 'No calculable',
      l ? l.action : 'Ítems sin responder'
    ];
  });
  rows.push([
    'Fatiga Global (SSM-Index)',
    hasIndex ? index.transformedScore.toFixed(1) : 'N/C',
    '—',
    lvl ? lvl.name : 'No calculable',
    lvl ? lvl.action : 'Alguna dimensión incompleta'
  ]);
  const endY = drawTable(doc, m, doc.y, pageW, [
    { label: 'Dimensión', width: 0.28 },
    { label: 'Puntaje (0-100)', width: 0.15, align: 'center' },
    { label: 'Bruto (0-30)', width: 0.13, align: 'center' },
    { label: 'Nivel', width: 0.2 },
    { label: 'Acciones', width: 0.24 }
  ], rows, { fontSize: 8, rowHeight: 15 });
  doc.x = m;
  doc.y = endY + 8;

  // Rangos de la tabla de los autores en una línea: la tabla completa va en el
  // organizacional; aquí la acción de cada fila ya está en el detalle y así la
  // sección cabe en una página junto con la nota metodológica.
  doc.fontSize(7.5).fillColor('#4B5563').font('Helvetica')
    .text('Niveles (tabla de los autores): ' + SOFI_ORDER.map(k => {
      const l = templates.SOFI_LEVELS[k];
      return `${l.name} ${l.range} (${l.action.toLowerCase()})`;
    }).join('; ') + '.', m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(0.8);

  drawSofiMethodNote(doc, m, pageW);
}

// ============================================================
// INDIVIDUAL PDF
// ============================================================
function generateIndividualPDF(doc, { participant, demo, resultsByType, ficha, evaluator, skipFooters = false }) {
  const m = doc.page.margins.left;
  const pageW = doc.page.width - m * 2;

  // ---- COVER PAGE ----
  doc.moveDown(evaluator?.logoImage ? 2 : 4);
  drawEvaluatorLogo(doc, evaluator, pageW, m);
  doc.fontSize(28).fillColor('#1E40AF').text('REPORTE INDIVIDUAL', { align: 'center' });
  doc.moveDown(0.5);
  doc.fontSize(18).fillColor('#4B5563').text('Batería de Riesgo Psicosocial', { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(11).fillColor('#6B7280').text('Ministerio de la Protección Social - República de Colombia', { align: 'center' });

  doc.moveDown(3);
  drawHorizontalLine(doc);
  doc.moveDown(1);

  // Participant info box
  doc.fontSize(14).fillColor('#1F2937').text('DATOS DEL PARTICIPANTE');
  doc.moveDown(0.5);
  doc.fontSize(11).fillColor('#374151');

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

  infoLines.forEach(([label, value]) => {
    doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
    doc.font('Helvetica').text(value || 'N/A');
  });

  // ---- SOCIODEMOGRAPHIC PAGE (Ficha de Datos Generales) ----
  if (ficha && Object.keys(ficha).filter(k => k !== '_scheme').length > 0) {
    doc.addPage();
    doc.fontSize(16).fillColor('#1E40AF').text('FICHA DE DATOS GENERALES');
    doc.moveDown(0.3);
    drawHorizontalLine(doc);
    doc.moveDown(0.5);

    doc.fontSize(9).fillColor('#6B7280').font('Helvetica');
    doc.text(
      'Información general del trabajador y de su ocupación recopilada como parte del instrumento de información sociodemográfica del Ministerio de la Protección Social.',
      { width: pageW, align: 'justify' }
    );
    doc.moveDown(1);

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
      ensureSpace(doc, 30 + visibleRows.length * 16);
      doc.fontSize(11).fillColor('#1F2937').font('Helvetica-Bold').text(section.title);
      doc.moveDown(0.3);
      doc.fontSize(10).font('Helvetica').fillColor('#374151');
      visibleRows.forEach(([label, value]) => {
        ensureSpace(doc, 18);
        doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
        doc.font('Helvetica').text(String(value));
      });
      doc.moveDown(0.7);
    });
  }

  // ---- RESULTS PAGES ----
  for (const [qType, dimensions] of Object.entries(resultsByType)) {
    doc.addPage();
    const title = QUESTIONNAIRE_TITLES[qType] || qType;
    doc.fontSize(16).fillColor('#1E40AF').text(title.toUpperCase());
    doc.moveDown(0.3);
    drawHorizontalLine(doc);
    doc.moveDown(0.5);

    // El SOFI-SM tiene su propia escala (4 niveles de fatiga) y su propia
    // estructura (6 dimensiones + índice global): no pasa por la tabla genérica.
    if (qType === 'sofi') {
      drawSofiIndividualSection(doc, dimensions, m, pageW);
      continue;
    }

    // Separate dimensions, domain totals, and overall totals
    const overallTotals = dimensions.filter(d => d.dimension.startsWith('puntaje_total'));
    const dimResults = dimensions.filter(d => !d.dimension.endsWith('_total') && !d.dimension.startsWith('puntaje_total'));
    const domainResults = dimensions.filter(d => d.dimension.endsWith('_total'));

    // Risk summary for this questionnaire
    const isCoping = qType === 'coping';
    const riskCounts = isCoping
      ? { muy_bajo: 0, bajo: 0, medio: 0, alto: 0, muy_alto: 0 }
      : { sin_riesgo: 0, riesgo_bajo: 0, riesgo_medio: 0, riesgo_alto: 0, riesgo_muy_alto: 0 };
    dimResults.forEach(d => { if (riskCounts[d.riskLevel] !== undefined) riskCounts[d.riskLevel]++; });

    doc.fontSize(12).fillColor('#1F2937').text(isCoping ? 'Resumen de Niveles de Uso:' : 'Resumen de Niveles de Riesgo:');
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor('#374151');
    Object.entries(riskCounts).forEach(([level, count]) => {
      if (count > 0) {
        // Punto dibujado: el "●" no existe en la Helvetica de PDFKit (salía "%Ï").
        ensureSpace(doc, 16);
        const xL = doc.page.margins.left;
        const yL = doc.y;
        doc.circle(xL + 9, yL + 5, 3.2).fill(getRiskColor(level));
        doc.fillColor(getRiskColor(level)).text(`${getRiskLabel(level)}: ${count} ${isCoping ? (count === 1 ? 'subescala' : 'subescalas') : (count === 1 ? 'dimensión' : 'dimensiones')}`, xL + 17, yL, { continued: false });
        doc.x = xL;
      }
    });
    doc.fillColor('#374151');
    doc.moveDown(1);

    // Domain/category totals (if any)
    if (domainResults.length > 0) {
      doc.fontSize(12).fillColor('#1F2937').text(isCoping ? 'Resultados por Categoría:' : 'Resultados por Dominio:');
      doc.moveDown(0.5);

      domainResults.forEach(d => {
        ensureSpace(doc, 40);
        const name = formatDimensionName(d.dimension);
        const hasScore = d.transformedScore != null;
        const scoreText = hasScore ? `${d.transformedScore.toFixed(1)}%` : 'N/C';
        const risk = getRiskLabel(d.riskLevel);

        doc.fontSize(10).fillColor('#1F2937').font('Helvetica-Bold').text(name);
        doc.font('Helvetica').fillColor(getRiskColor(d.riskLevel))
          .text(`  Puntaje: ${scoreText}  |  ${risk}`);

        drawRiskBar(doc, m, doc.y + 2, pageW * 0.6, hasScore ? d.transformedScore : 0, d.riskLevel);
        doc.moveDown(1.5);
      });

      doc.moveDown(0.5);
    }

    // Overall total (puntaje total) if present
    if (overallTotals.length > 0) {
      overallTotals.forEach(d => {
        ensureSpace(doc, 50);
        const name = formatDimensionName(d.dimension);
        const hasScore = d.transformedScore != null;
        const scoreText = hasScore ? `${d.transformedScore.toFixed(1)}%` : 'N/C';
        const risk = getRiskLabel(d.riskLevel);

        doc.fontSize(13).fillColor('#1E40AF').font('Helvetica-Bold').text(name.toUpperCase());
        doc.font('Helvetica').fontSize(11).fillColor(getRiskColor(d.riskLevel))
          .text(`  Puntaje transformado: ${scoreText}  |  ${risk}`);

        drawRiskBar(doc, m, doc.y + 2, pageW * 0.7, hasScore ? d.transformedScore : 0, d.riskLevel);
        doc.moveDown(2);
      });
    }

    // Dimension detail table
    doc.fontSize(12).fillColor('#1F2937').text(isCoping ? 'Detalle por Subescala:' : 'Detalle por Dimensión:');
    doc.moveDown(0.5);

    // Table header
    const colX = [m, m + 200, m + 290, m + 370];
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#6B7280');
    doc.text(isCoping ? 'Subescala' : 'Dimensión', colX[0], doc.y);
    doc.text('Puntaje', colX[1], doc.y - doc.currentLineHeight());
    doc.text(isCoping ? 'Puntaje Bruto' : 'Percentil', colX[2], doc.y - doc.currentLineHeight());
    doc.text(isCoping ? 'Nivel' : 'Nivel de Riesgo', colX[3], doc.y - doc.currentLineHeight());
    doc.moveDown(0.5);
    drawHorizontalLine(doc);

    dimResults.forEach(d => {
      ensureSpace(doc, 20);
      const y = doc.y;
      const score = d.transformedScore != null ? d.transformedScore.toFixed(1) + '%' : 'N/A';
      const col3Value = isCoping ? (d.rawScore != null ? String(d.rawScore) : 'N/A') : (d.percentile != null ? d.percentile.toFixed(1) : 'N/A');
      const risk = getRiskLabel(d.riskLevel);

      doc.fontSize(8).font('Helvetica').fillColor('#374151');
      doc.text(formatDimensionName(d.dimension), colX[0], y, { width: 190 });
      doc.text(score, colX[1], y);
      doc.text(col3Value, colX[2], y);
      doc.fillColor(getRiskColor(d.riskLevel)).font('Helvetica-Bold');
      doc.text(risk, colX[3], y);
      doc.font('Helvetica').fillColor('#374151');
      doc.moveDown(0.3);
    });
  }

  // ---- INTERPRETATION PAGE ----
  doc.addPage();
  doc.fontSize(16).fillColor('#1E40AF').text('INTERPRETACIÓN Y RECOMENDACIONES');
  doc.moveDown(0.3);
  drawHorizontalLine(doc);
  doc.moveDown(1);

  doc.fontSize(10).fillColor('#374151').font('Helvetica');
  doc.text(
    'Los resultados de esta evaluación de riesgo psicosocial se basan en la metodología oficial ' +
    'del Ministerio de la Protección Social de Colombia (Resolución 2646 de 2008). Cada cuestionario ' +
    'evalúa diferentes aspectos del ambiente laboral y extralaboral que pueden impactar la salud ' +
    'mental y física del trabajador.',
    { width: pageW, align: 'justify' }
  );
  doc.moveDown(1);

  doc.fontSize(12).fillColor('#1F2937').font('Helvetica-Bold').text('Significado de los Niveles de Riesgo:');
  doc.moveDown(0.5);
  doc.font('Helvetica').fontSize(9);

  const riskDescriptions = [
    ['Sin Riesgo', '#10B981', 'Las condiciones del ambiente de trabajo no representan riesgo para la salud del trabajador.'],
    ['Riesgo Bajo', '#3B82F6', 'Las condiciones de riesgo están presentes de forma leve. Se recomienda mantener sistemas de vigilancia.'],
    ['Riesgo Medio', '#EAB308', 'Las condiciones de riesgo están presentes de forma moderada. Se requieren acciones de intervención a mediano plazo.'],
    ['Riesgo Alto', '#F97316', 'Las condiciones de riesgo están presentes de forma importante. Se requieren acciones de intervención a corto plazo.'],
    ['Riesgo Muy Alto', '#EF4444', 'Las condiciones de riesgo están presentes de forma crítica. Se requieren acciones de intervención inmediatas.'],
  ];

  riskDescriptions.forEach(([label, color, desc]) => {
    ensureSpace(doc, 30);
    // El "●" no existe en la Helvetica estándar de PDFKit: salía como "%Ï" y
    // descuadraba la medida del texto, que quedaba montado sobre la etiqueta.
    // El punto de color se dibuja como círculo.
    const xL = doc.page.margins.left;
    const wL = doc.page.width - xL - doc.page.margins.right;
    const yL = doc.y;
    doc.circle(xL + 3.5, yL + 4.5, 3.2).fill(color);
    doc.fillColor(color).font('Helvetica-Bold').text(`${label}: `, xL + 11, yL, { width: wL - 11, continued: true });
    doc.fillColor('#374151').font('Helvetica').text(desc);
    doc.x = xL;
    doc.moveDown(0.3);
  });

  doc.moveDown(1);
  doc.fontSize(12).fillColor('#1F2937').font('Helvetica-Bold').text('Recomendaciones Generales:');
  doc.moveDown(0.5);
  doc.font('Helvetica').fontSize(9).fillColor('#374151');
  doc.text(
    'Es importante implementar programas de vigilancia epidemiológica en salud mental y programas ' +
    'de intervención basados en los factores de riesgo identificados. Se recomienda realizar ' +
    'seguimiento periódico y evaluaciones de efectividad de las medidas implementadas.',
    { width: pageW, align: 'justify' }
  );

  // Evaluator signature
  if (evaluator) {
    ensureSpace(doc, 120);
    drawEvaluatorSignature(doc, evaluator, pageW, m);
  }

  if (!skipFooters) addFooters(doc);
}

// ============================================================
// ORGANIZATIONAL PDF - Full professional report (~35 pages)
// ============================================================
/**
 * Logo de la empresa evaluadora en la portada. Opcional: sin logo cargado la
 * portada queda exactamente como estaba.
 *
 * Se centra por cuenta propia (`doc.image` no entiende `align: 'center'`) y se
 * encaja en una caja fija, así que un logo apaisado y uno cuadrado ocupan un
 * alto parecido y la portada no se descuadra según lo que suba cada consultora.
 */
function drawEvaluatorLogo(doc, evaluator, pageW, m) {
  if (!evaluator?.logoImage) return;
  const boxW = 170;
  const boxH = 70;
  try {
    const base64Data = evaluator.logoImage.replace(/^data:image\/\w+;base64,/, '');
    const imgBuffer = Buffer.from(base64Data, 'base64');
    const top = doc.y;
    doc.image(imgBuffer, m + (pageW - boxW) / 2, top, { fit: [boxW, boxH], align: 'center' });
    // `doc.image` no mueve el cursor: sin esto el título se imprimiría encima.
    doc.y = top + boxH;
    doc.moveDown(1.5);
  } catch (e) {
    // Imagen corrupta: la portada sigue sin logo, no se cae el informe.
  }
}

function drawEvaluatorSignature(doc, evaluator, pageW, m) {
  // La firma se ubica con su alto REAL, no con moveDown: moveDown depende del
  // tamaño de letra vigente, y tras un texto de 9-10 pt bajaba ~38 pt para una
  // imagen de hasta 65 pt, así que la firma quedaba encima del nombre
  // (Petroworks, dic-2026). Orden de un documento firmado: firma, línea, nombre.
  const SIG_W = 160, SIG_H = 65;
  let img = null;
  if (evaluator.signatureImage) {
    try {
      const base64Data = evaluator.signatureImage.replace(/^data:image\/\w+;base64,/, '');
      img = doc.openImage(Buffer.from(base64Data, 'base64'));
    } catch (e) {
      img = null; // imagen corrupta: el informe sale sin firma en vez de fallar
    }
  }
  const scale = img ? Math.min(SIG_W / img.width, SIG_H / img.height, 1) : 0;
  const imgW = img ? img.width * scale : 0;
  const imgH = img ? img.height * scale : 0;

  ensureSpace(doc, 40 + imgH + 70);
  doc.x = m;
  doc.y += 30;
  if (img) {
    try {
      doc.image(img, m + (pageW - imgW) / 2, doc.y, { width: imgW, height: imgH });
      doc.y += imgH + 4;
    } catch (e) {
      // imagen que no se puede incrustar: se omite la firma
    }
  }
  const lineY = doc.y;
  doc.moveTo(m + pageW * 0.25, lineY).lineTo(m + pageW * 0.75, lineY)
    .strokeColor('#9CA3AF').lineWidth(0.5).stroke();
  doc.y = lineY + 6;

  doc.fontSize(12).fillColor('#1F2937').font('Helvetica-Bold');
  doc.text(evaluator.fullName, m, doc.y, { width: pageW, align: 'center' });
  doc.fontSize(10).fillColor('#6B7280').font('Helvetica');
  doc.text(evaluator.title, m, doc.y, { width: pageW, align: 'center' });
  if (evaluator.license) {
    doc.text(`T.P. No. ${evaluator.license}`, m, doc.y, { width: pageW, align: 'center' });
  }
}

function generateOrganizationalPDF(doc, { evaluation, demographics, aggResults, atRiskDimensions, stressTypology, riskMatrix, areaResults, demandasPorCargo, totalParticipants, completedParticipants, evaluator, texts, itemRisk, declinedParticipants = 0, evaluationGroups = [], evaluacionesOmitidas = [], omitirSedes = false, companyRisk = null }) {
  const m = doc.page.margins.left;
  const pageW = doc.page.width - m * 2;
  const t = texts || templates.buildDefaultOrgTexts({ companyName: evaluation.company_name, totalEvaluated: aggResults.population.total });

  // Renders a justified analysis paragraph under a chart, with a page-break guard.
  const writeChartAnalysis = (text) => {
    if (!text) return;
    ensureSpace(doc, 90);
    doc.x = m;
    doc.fontSize(9).fillColor('#374151').font('Helvetica');
    doc.text(text, m, doc.y, { width: pageW, align: 'justify' });
    doc.moveDown(1);
  };

  // Justified narrative paragraph (for the qualitative interpretation prose).
  const writeNarrative = (text, opts = {}) => {
    if (!text) return;
    ensureSpace(doc, opts.space || 70);
    doc.x = m;
    doc.fontSize(opts.size || 9.5).fillColor(opts.color || '#374151').font(opts.font || 'Helvetica');
    doc.text(text, m, doc.y, { width: pageW, align: 'justify' });
    doc.moveDown(opts.gap != null ? opts.gap : 0.55);
  };
  const writeSubheading = (text) => {
    ensureSpace(doc, 46);
    doc.x = m;
    doc.fontSize(11).fillColor('#1E40AF').font('Helvetica-Bold');
    doc.text(text, m, doc.y, { width: pageW });
    doc.moveDown(0.4);
  };

  // Encabezado de dominio dentro de la interpretacion cualitativa.
  const writeDomainHeading = (text) => {
    ensureSpace(doc, 40);
    doc.x = m;
    doc.fontSize(10).fillColor('#0F766E').font('Helvetica-Bold');
    doc.text(text, m, doc.y, { width: pageW });
    doc.moveDown(0.35);
  };

  // Barra 100% apilada por dimension. Acompana a los parrafos de interpretacion:
  // el texto dice el nivel, la grafica muestra como se reparte el grupo.
  const drawDimensionDistribution = (rows, title) => {
    const data = rows.filter(r => r && sumCounts(r.counts) > 0);
    if (data.length === 0) return;
    const h = measureStackedRiskBars(data.length, { title });
    ensureSpace(doc, h + 16);
    drawStackedRiskBars(doc, m, doc.y, pageW, data, { title });
    doc.x = m;
    doc.moveDown(0.9);
  };

  // Renders one intralaboral form (A/B): per-form risk table + qualitative
  // interpretation per dimension, domain conclusions and form general analysis.
  // Returns true if it rendered anything.
  const renderIntralaboralForm = (form) => {
    const formAgg = form === 'A' ? aggResults.intralaboralA : aggResults.intralaboralB;
    const n = formAgg.participantCount || 0;
    if (n === 0) return false;

    ensureSpace(doc, 120);
    if (doc.y > 620) doc.addPage();
    writeSubheading(`Cuestionario Intralaboral – Forma ${form} (n = ${n})`);
    writeNarrative(
      form === 'A'
        ? 'Aplicado a trabajadores con cargos de jefatura, profesionales o técnicos.'
        : 'Aplicado a trabajadores con cargos auxiliares u operarios.',
      { size: 8.5, color: '#6B7280', gap: 0.5 }
    );

    // Per-form color-coded risk table
    const tableData = [];
    templates.DOMAIN_ORDER.forEach(domainKey => {
      tableData.push({ isDomain: true, label: templates.DOMAIN_DISPLAY_NAMES[domainKey] });
      const dims = templates.DOMAIN_DIMENSIONS[domainKey][form] || [];
      dims.forEach(dimKey => {
        const counts = formAgg.dimensions[dimKey];
        if (!counts || sumCounts(counts) === 0) return;
        tableData.push({
          label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
          sin_riesgo: counts.sin_riesgo || 0, riesgo_bajo: counts.riesgo_bajo || 0,
          riesgo_medio: counts.riesgo_medio || 0, riesgo_alto: counts.riesgo_alto || 0,
          riesgo_muy_alto: counts.riesgo_muy_alto || 0
        });
      });
    });
    ensureSpace(doc, 140);
    drawColorCodedRiskTable(doc, m, doc.y, pageW, tableData);
    doc.moveDown(1);

    // Qualitative interpretation: por dominio, grafica de distribucion de sus
    // dimensiones + parrafos + conclusion del dominio.
    templates.DOMAIN_ORDER.forEach(domainKey => {
      const dims = (templates.DOMAIN_DIMENSIONS[domainKey][form] || [])
        .filter(dimKey => formAgg.dimensions[dimKey] && sumCounts(formAgg.dimensions[dimKey]) > 0);
      if (dims.length === 0) return;
      const domainName = templates.DOMAIN_DISPLAY_NAMES[domainKey] || domainKey;

      // Encabezado + grafica + un parrafo entran juntos: un titulo de dominio
      // al pie de pagina, con su grafica arriba de la siguiente, se lee como
      // si la grafica perteneciera al dominio anterior.
      ensureSpace(doc, measureStackedRiskBars(dims.length, { title: 'x' }) + 100);
      writeDomainHeading(`Dominio ${domainName} – Forma ${form}`);
      drawDimensionDistribution(
        dims.map(dimKey => ({
          label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
          counts: formAgg.dimensions[dimKey]
        })),
        `Distribución del riesgo por dimensión – ${domainName}`
      );

      dims.forEach(dimKey => writeNarrative(templates.generateDimensionNarrative(dimKey, formAgg.dimensions[dimKey])));
      const dCounts = formAgg.domains[domainKey];
      if (dCounts && sumCounts(dCounts) > 0) {
        writeNarrative(templates.generateDomainConclusion(domainKey, dCounts), { color: '#1F2937' });
      }
      doc.moveDown(0.4);
    });

    // Cierre visual de la forma: como se reparte el grupo en los 4 dominios.
    const domainRows = templates.DOMAIN_ORDER
      .map(domainKey => ({ label: templates.DOMAIN_DISPLAY_NAMES[domainKey] || domainKey, counts: formAgg.domains[domainKey] }))
      .filter(r => r.counts && sumCounts(r.counts) > 0);
    if (domainRows.length > 0) {
      drawDimensionDistribution(domainRows, `Distribución del riesgo por dominio – Forma ${form}`);
    }

    // Form-level general analysis
    if (formAgg.overall && sumCounts(formAgg.overall) > 0) {
      writeNarrative(templates.generateFormGeneralAnalysis('intralaboral', formAgg.overall, `Forma ${form}`), { color: '#1F2937' });
    }
    doc.moveDown(0.5);
    return true;
  };

  // Renders one extralaboral form (A/B): per-form table + dimension narrative + general analysis.
  const renderExtralaboralForm = (form) => {
    const formAgg = form === 'A' ? aggResults.extralaboral.formaA : aggResults.extralaboral.formaB;
    const dimKeys = templates.EXTRALABORAL_DIMENSIONS.filter(dk => formAgg.dimensions[dk] && sumCounts(formAgg.dimensions[dk]) > 0);
    if (dimKeys.length === 0) return false;

    ensureSpace(doc, 120);
    if (doc.y > 620) doc.addPage();
    writeSubheading(`Cuestionario Extralaboral – Forma ${form}`);

    const tableData = dimKeys.map(dimKey => {
      const counts = formAgg.dimensions[dimKey];
      return {
        label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
        sin_riesgo: counts.sin_riesgo || 0, riesgo_bajo: counts.riesgo_bajo || 0,
        riesgo_medio: counts.riesgo_medio || 0, riesgo_alto: counts.riesgo_alto || 0,
        riesgo_muy_alto: counts.riesgo_muy_alto || 0
      };
    });
    ensureSpace(doc, 100);
    drawColorCodedRiskTable(doc, m, doc.y, pageW, tableData);
    doc.moveDown(1);

    drawDimensionDistribution(
      dimKeys.map(dimKey => ({
        label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
        counts: formAgg.dimensions[dimKey]
      })),
      `Distribución del riesgo por dimensión extralaboral – Forma ${form}`
    );

    dimKeys.forEach(dimKey => writeNarrative(templates.generateDimensionNarrative(dimKey, formAgg.dimensions[dimKey])));

    if (formAgg.overall && sumCounts(formAgg.overall) > 0) {
      writeNarrative(templates.generateFormGeneralAnalysis('extralaboral', formAgg.overall, `Forma ${form}`), { color: '#1F2937' });
    }
    doc.moveDown(0.5);
    return true;
  };

  // Renders one stress form (A/B): per-form risk bars + narrative (result + general analysis).
  const renderStressForm = (form) => {
    const counts = form === 'A' ? aggResults.estres.formaA : aggResults.estres.formaB;
    const total = sumCounts(counts);
    if (total === 0) return false;

    ensureSpace(doc, 230);
    if (doc.y > 540) doc.addPage();
    writeSubheading(`Cuestionario de Estrés – Forma ${form} (n = ${total})`);
    doc.y += 12;
    drawSimpleRiskBars(doc, m + 50, doc.y, pageW - 100, 150, counts, total, {
      title: `Sintomatología de Estrés – Forma ${form}`
    });
    doc.x = m;
    doc.y += 165;
    doc.moveDown(0.3);
    templates.generateStressAnalysis(counts, `Forma ${form}`).forEach(p => writeNarrative(p, { color: '#1F2937' }));
    doc.moveDown(0.5);
    return true;
  };

  // Helper to combine A+B risk counts for a dimension
  function getCombinedDimCounts(dimKey) {
    const a = aggResults.intralaboralA.dimensions[dimKey] || { sin_riesgo: 0, riesgo_bajo: 0, riesgo_medio: 0, riesgo_alto: 0, riesgo_muy_alto: 0 };
    const b = aggResults.intralaboralB.dimensions[dimKey] || { sin_riesgo: 0, riesgo_bajo: 0, riesgo_medio: 0, riesgo_alto: 0, riesgo_muy_alto: 0 };
    const combined = {};
    for (const level of RISK_ORDER) {
      combined[level] = (a[level] || 0) + (b[level] || 0);
    }
    return combined;
  }

  // ==========================================================
  // PAGE 1: PORTADA
  // ==========================================================
  doc.moveDown(evaluator?.logoImage ? 3 : 6);
  drawEvaluatorLogo(doc, evaluator, pageW, m);
  doc.fontSize(14).fillColor('#1E293B').font('Helvetica-Bold');
  doc.text('INFORME DE MEDICIÓN, EVALUACIÓN Y DIAGNÓSTICO', { align: 'center' });
  doc.text('DE FACTORES DE RIESGO PSICOSOCIAL', { align: 'center' });
  doc.moveDown(4);
  doc.fontSize(22).fillColor('#1F2937');
  doc.text(evaluation.company_name.toUpperCase(), { align: 'center' });
  doc.moveDown(4);
  doc.fontSize(12).fillColor('#4B5563').font('Helvetica');
  doc.text(evaluator.fullName, { align: 'center' });
  doc.text(evaluator.title, { align: 'center' });
  if (evaluator.license) {
    doc.text(`T.P. No. ${evaluator.license}`, { align: 'center' });
  }
  doc.moveDown(6);
  const now = new Date();
  const months = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  doc.fontSize(12).fillColor('#4B5563');
  // La ciudad es editable (campo 'ciudad'); su default sale de las fichas de
  // datos, no de Bogotá fijo. Se imprime en mayúsculas como el resto de la portada.
  const reportCity = (t.ciudad || templates.DEFAULT_REPORT_CITY).trim().toUpperCase();
  doc.text(`${reportCity}, ${months[now.getMonth()]} ${now.getFullYear()}`, { align: 'center' });

  drawExecutiveSummary(doc, { evaluation, aggResults, atRiskDimensions, companyRisk, m, pageW });

  // ==========================================================
  // DESCRIPCIÓN DE LA EMPRESA
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'DESCRIPCIÓN DE LA EMPRESA');
  doc.y += 40;
  doc.x = m;
  doc.moveDown(0.5);

  doc.fontSize(10);
  const descLines = [
    ['Razón social', evaluation.company_name],
    ['NIT', evaluation.company_nit],
    ['Dirección', t.direccion],
  ];
  descLines.forEach(([label, value]) => {
    if (!value) return;
    doc.font('Helvetica-Bold').fillColor('#1F2937').text(`${label}: `, m, doc.y, { continued: true });
    doc.font('Helvetica').fillColor('#374151').text(String(value));
  });
  doc.moveDown(0.6);

  [['Actividad económica', t.actividadEconomica], ['Misión', t.mision], ['Visión', t.vision]].forEach(([label, value]) => {
    if (!value) return;
    ensureSpace(doc, 50);
    doc.x = m;
    doc.fontSize(11).fillColor('#1E40AF').font('Helvetica-Bold').text(label, m, doc.y, { width: pageW });
    doc.moveDown(0.2);
    doc.fontSize(10).fillColor('#374151').font('Helvetica').text(String(value), m, doc.y, { width: pageW, align: 'justify' });
    doc.moveDown(0.6);
  });

  // ==========================================================
  // INTRODUCCIÓN (editable)
  // ==========================================================
  const introParas = Array.isArray(t.introduccion) ? t.introduccion.filter(Boolean) : [];
  if (introParas.length > 0) {
    doc.addPage();
    drawSectionBanner(doc, m, doc.y, pageW, 'INTRODUCCIÓN');
    doc.y += 40;
    doc.x = m;
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor('#374151').font('Helvetica');
    introParas.forEach(p => {
      doc.text(p, m, doc.y, { width: pageW, align: 'justify' });
      doc.moveDown(0.5);
    });
  }

  // ==========================================================
  // JUSTIFICACIÓN (editable)
  // ==========================================================
  const justParas = Array.isArray(t.justificacion) ? t.justificacion.filter(Boolean) : [];
  if (justParas.length > 0) {
    doc.addPage();
    drawSectionBanner(doc, m, doc.y, pageW, 'JUSTIFICACIÓN');
    doc.y += 40;
    doc.x = m;
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor('#374151').font('Helvetica');
    justParas.forEach(p => {
      doc.text(p, m, doc.y, { width: pageW, align: 'justify' });
      doc.moveDown(0.5);
    });
  }

  // ==========================================================
  // PAGE 2: OBJETIVOS + METODOLOGÍA (two columns)
  // ==========================================================
  doc.addPage();
  templates.writeObjetivosMetodologia(doc, pageW, t);

  // ==========================================================
  // PAGE 3: PROCEDIMIENTOS
  // ==========================================================
  doc.addPage();
  templates.writeProcedimientos(doc, pageW, t);

  // ==========================================================
  // MARCO LEGAL
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'MARCO LEGAL');
  doc.y += 40;
  doc.x = m;
  doc.moveDown(0.5);
  templates.writeMarcoLegal(doc, pageW, drawTable);

  // ==========================================================
  // MARCO TEÓRICO Y CONCEPTUAL
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'MARCO TEÓRICO Y CONCEPTUAL');
  doc.y += 40;
  doc.x = m;
  doc.moveDown(0.5);
  templates.writeMarcoTeorico(doc, pageW);

  // ==========================================================
  // PAGES 4-5: DEFINICIONES
  // ==========================================================
  doc.addPage();
  templates.writeDefinicionesIntralaborales(doc, pageW, drawTable);

  doc.addPage();
  templates.writeDefinicionesExtralaborales(doc, pageW, drawTable);

  // ==========================================================
  // DATOS SOCIODEMOGRÁFICOS
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'DATOS SOCIODEMOGRÁFICOS');
  doc.y += 40;
  doc.moveDown(0.5);

  doc.fontSize(10).fillColor('#374151').font('Helvetica');
  doc.text(
    `La caracterización sociodemográfica describe las condiciones individuales de la población evaluada. Si bien estas variables no constituyen por sí mismas factores de riesgo, permiten contextualizar e interpretar adecuadamente los resultados de los factores intralaborales, extralaborales y de estrés, y focalizar las acciones de intervención en los grupos que así lo requieran. A continuación se presenta el perfil sociodemográfico de los ${aggResults.population.total} participantes evaluados, acompañado del análisis de cada variable:`,
    { width: pageW, align: 'justify' }
  );
  doc.moveDown(1);

  // Quien no contestó una pregunta de la ficha va en una barra "Sin respuesta"
  // en vez de desaparecer: sin ella cada gráfica sumaba distinto (VATCO,
  // nov-2026: 437 evaluados, estado civil sumaba 422) y se leía como error.
  // Solo se agrega al DIBUJAR; el análisis de texto ya dice "reportado por X
  // de N" y calcula sus porcentajes sobre quienes sí respondieron.
  const conSinRespuesta = (data, dist) => {
    const respondieron = Object.values(dist || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
    const faltan = (demographics.total || 0) - respondieron;
    return faltan > 0 ? [...data, { label: 'Sin respuesta', value: faltan, color: '#9CA3AF' }] : data;
  };

  // Donut chart: Género
  if (Object.keys(demographics.gender).length > 0) {
    const genderData = Object.entries(demographics.gender).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i]
    }));
    const genderCX = m + 100;
    const genderCY = doc.y + 80;
    drawDonutChart(doc, genderCX, genderCY, 70, 35, conSinRespuesta(genderData, demographics.gender), {
      title: 'Participación por Género'
    });
    doc.y = genderCY + 90;
    doc.moveDown(0.5);

    writeChartAnalysis(templates.generateDemographicAnalysis('gender', demographics.gender, demographics.total));
  }

  // Bar chart: Estado Civil
  if (demographics.estadoCivil && Object.keys(demographics.estadoCivil).length > 0) {
    ensureSpace(doc, 200);
    const civilData = Object.entries(demographics.estadoCivil).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
    }));
    drawBarChart(doc, m, doc.y + 10, pageW, 160, conSinRespuesta(civilData, demographics.estadoCivil), {
      title: 'Participación por Estado Civil', showValues: true
    });
    doc.y += 180;
    doc.moveDown(0.5);
    writeChartAnalysis(templates.generateDemographicAnalysis('estadoCivil', demographics.estadoCivil, demographics.total));
  }

  // Bar chart: Nivel de Estudio (education)
  if (Object.keys(demographics.education).length > 0) {
    ensureSpace(doc, 210);
    if (doc.y > 550) doc.addPage();
    const eduData = Object.entries(demographics.education).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
    }));
    drawBarChart(doc, m, doc.y + 10, pageW, 160, conSinRespuesta(eduData, demographics.education), {
      title: 'Distribución por Nivel de Estudio', showValues: true
    });
    doc.y += 180;
    doc.moveDown(0.5);
    writeChartAnalysis(templates.generateDemographicAnalysis('education', demographics.education, demographics.total));
  }

  // Bar chart: Estrato
  if (demographics.estrato && Object.keys(demographics.estrato).length > 0) {
    ensureSpace(doc, 210);
    if (doc.y > 550) doc.addPage();
    const estratoData = Object.entries(demographics.estrato).sort((a, b) => a[0].localeCompare(b[0])).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
    }));
    drawBarChart(doc, m, doc.y + 10, pageW, 160, conSinRespuesta(estratoData, demographics.estrato), {
      title: 'Participación por Estrato Socioeconómico', showValues: true
    });
    doc.y += 180;
    doc.moveDown(0.5);
    writeChartAnalysis(templates.generateDemographicAnalysis('estrato', demographics.estrato, demographics.total));
  }

  // Bar chart: Rangos de edad
  if (demographics.ageRanges && Object.values(demographics.ageRanges).some(v => v > 0)) {
    ensureSpace(doc, 210);
    if (doc.y > 550) doc.addPage();
    const ageData = Object.entries(demographics.ageRanges).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
    }));
    drawBarChart(doc, m, doc.y + 10, pageW, 160, conSinRespuesta(ageData, demographics.ageRanges), {
      title: 'Distribución por Rangos de Edad', showValues: true
    });
    doc.y += 180;
    doc.moveDown(0.5);
    writeChartAnalysis(templates.generateDemographicAnalysis('ageRanges', demographics.ageRanges, demographics.total));
  }

  // Bar chart: Personas que dependen económicamente
  if (demographics.dependents && Object.keys(demographics.dependents).length > 0) {
    ensureSpace(doc, 210);
    if (doc.y > 550) doc.addPage();
    const depOrder = ['Ninguna', 'Uno', 'Dos', 'Tres', 'Cuatro o más'];
    const depData = depOrder
      .filter(k => demographics.dependents[k] != null)
      .map((label, i) => ({
        label, value: demographics.dependents[label] || 0,
        color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
      }));
    drawBarChart(doc, m, doc.y + 10, pageW, 160, conSinRespuesta(depData, demographics.dependents), {
      title: 'Personas que dependen económicamente', showValues: true
    });
    doc.y += 180;
    doc.moveDown(0.5);
    writeChartAnalysis(templates.generateDemographicAnalysis('dependents', demographics.dependents, demographics.total));
  }

  // Bar chart: Tipo de cargo
  if (demographics.tipoCargo && Object.keys(demographics.tipoCargo).length > 0) {
    ensureSpace(doc, 210);
    if (doc.y > 550) doc.addPage();
    const cargoData = Object.entries(demographics.tipoCargo).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
    }));
    drawBarChart(doc, m, doc.y + 10, pageW, 160, conSinRespuesta(cargoData, demographics.tipoCargo), {
      title: 'Distribución por Tipo de Cargo', showValues: true
    });
    doc.y += 180;
    doc.moveDown(0.5);
    writeChartAnalysis(templates.generateDemographicAnalysis('tipoCargo', demographics.tipoCargo, demographics.total));
  }

  // Horizontal bar chart: Tipo de contrato (many categories with long names)
  if (demographics.tipoContrato && Object.keys(demographics.tipoContrato).length > 0) {
    const contratoData = Object.entries(demographics.tipoContrato)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([label, value], i) => ({
        label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
      }));
    // .slice(0, 10) de arriba puede dejar categorías por fuera: "Sin respuesta"
    // se calcula contra la distribución completa, no contra lo dibujado.
    contratoData.splice(contratoData.length, 0,
      ...conSinRespuesta([], demographics.tipoContrato));
    const contratoH = contratoData.length * 19 + 30;
    if (doc.y + contratoH + 40 > 750) doc.addPage();
    drawHorizontalBarChart(doc, m, doc.y + 18, pageW, contratoData, {
      title: 'Distribución por Tipo de Contrato', showValues: true, labelWidth: 130
    });
    doc.moveDown(1);
    writeChartAnalysis(templates.generateDemographicAnalysis('tipoContrato', demographics.tipoContrato, demographics.total));
  }

  // Bar chart: Antigüedad en la empresa
  if (demographics.antiguedadEmpresa && Object.values(demographics.antiguedadEmpresa).some(v => v > 0)) {
    ensureSpace(doc, 210);
    if (doc.y > 550) doc.addPage();
    const antData = Object.entries(demographics.antiguedadEmpresa).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
    }));
    drawBarChart(doc, m, doc.y + 10, pageW, 160, conSinRespuesta(antData, demographics.antiguedadEmpresa), {
      title: 'Antigüedad en la empresa', showValues: true
    });
    doc.y += 180;
    doc.moveDown(0.5);
    writeChartAnalysis(templates.generateDemographicAnalysis('antiguedadEmpresa', demographics.antiguedadEmpresa, demographics.total));
  }

  // Bar chart: Horas diarias de trabajo
  if (demographics.horasTrabajo && Object.values(demographics.horasTrabajo).some(v => v > 0)) {
    ensureSpace(doc, 210);
    if (doc.y > 550) doc.addPage();
    const hData = Object.entries(demographics.horasTrabajo).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
    }));
    drawBarChart(doc, m, doc.y + 10, pageW, 160, conSinRespuesta(hData, demographics.horasTrabajo), {
      title: 'Horas diarias de trabajo', showValues: true
    });
    doc.y += 180;
    doc.moveDown(0.5);
    writeChartAnalysis(templates.generateDemographicAnalysis('horasTrabajo', demographics.horasTrabajo, demographics.total));
  }

  // Departamentos / áreas — horizontal (texto libre, nombres largos) con un
  // bucket "Otros" para que la suma de las barras SIEMPRE sea el total real:
  // antes se cortaba a las 8 más grandes y el resto desaparecía sin dejar
  // rastro (una evaluación con 15+ áreas distintas mostraba "15 personas"
  // en el gráfico cuando en realidad habían respondido 30).
  if (demographics.departamento && Object.keys(demographics.departamento).length > 0) {
    const depEntries = Object.entries(demographics.departamento).sort((a, b) => b[1] - a[1]);
    const DEP_TOP = 7;
    const topDeps = depEntries.slice(0, DEP_TOP).map(([label, value], i) => ({
      label, value, color: templates.DEMOGRAPHIC_COLORS[i % templates.DEMOGRAPHIC_COLORS.length]
    }));
    const otrosCount = depEntries.slice(DEP_TOP).reduce((sum, [, v]) => sum + v, 0);
    if (otrosCount > 0) {
      topDeps.push({
        label: `Otros (${depEntries.length - DEP_TOP} áreas)`,
        value: otrosCount,
        color: '#9CA3AF'
      });
    }
    topDeps.push(...conSinRespuesta([], demographics.departamento));
    const depChartH = topDeps.length * 19 + 30;
    if (doc.y + depChartH + 40 > 750) doc.addPage();
    drawHorizontalBarChart(doc, m, doc.y + 18, pageW, topDeps, {
      title: 'Distribución por Departamento / Área',
      showValues: true,
      labelWidth: 210,
      maxLabelChars: 45
    });
    doc.moveDown(1);
    // El párrafo de abajo sí lista TODAS las áreas con su nombre completo y
    // conteo (generateDemographicAnalysis('departamento', ...) ya no tiene
    // topN) — es la respuesta a "¿puedo ver los nombres completos?".
    writeChartAnalysis(templates.generateDemographicAnalysis('departamento', demographics.departamento, demographics.total));
  }

  // ==========================================================
  // FACTORES DE RIESGO PSICOSOCIAL - Overview
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'FACTORES DE RIESGO PSICOSOCIAL');
  doc.y += 40;
  doc.moveDown(0.5);

  // Semicircle gauge with total participants
  const gaugeX = m + pageW / 2;
  const gaugeY = doc.y + 55;
  // Un solo número de "evaluados" en toda la página: el de la población con
  // resultados, que es con la que se arman las gráficas. status='completed'
  // difiere cuando hay baterías parciales importadas y se veían dos cifras.
  const evaluadosInforme = aggResults.population.total;
  drawSemicircleGauge(doc, gaugeX, gaugeY, 50, evaluadosInforme, {
    label: 'Participantes Evaluados'
  });
  doc.y = gaugeY + 45;
  doc.moveDown(1);

  // 3 simple risk bar charts side by side
  const chartW = (pageW - 20) / 3;
  const chartH = 160;
  const chartsY = doc.y;

  // Combine A+B intralaboral
  const generalIntra = {};
  for (const level of RISK_ORDER) {
    generalIntra[level] = (aggResults.intralaboralA.overall[level] || 0) + (aggResults.intralaboralB.overall[level] || 0);
  }
  const intraTotal = sumCounts(generalIntra);

  // Combine A+B extralaboral
  const generalExtra = {};
  for (const level of RISK_ORDER) {
    generalExtra[level] = (aggResults.extralaboral.general.overall[level] || 0);
  }
  const extraTotal = sumCounts(generalExtra);

  // Stress
  const stressGeneral = aggResults.estres.general;
  const stressTotal = sumCounts(stressGeneral);

  // Draw 3 charts
  drawSimpleRiskBars(doc, m, chartsY, chartW, chartH, generalIntra, intraTotal, {
    title: 'Condiciones Intralaborales'
  });
  drawSimpleRiskBars(doc, m + chartW + 10, chartsY, chartW, chartH, generalExtra, extraTotal, {
    title: 'Condiciones Extralaborales'
  });
  drawSimpleRiskBars(doc, m + (chartW + 10) * 2, chartsY, chartW, chartH, stressGeneral, stressTotal, {
    title: 'Estrés'
  });

  doc.y = chartsY + chartH + 15;
  doc.x = m;
  doc.moveDown(0.5);

  // Interpretive text
  doc.fontSize(9).fillColor('#374151').font('Helvetica');
  const intraHighPct = intraTotal > 0 ? (((generalIntra.riesgo_alto || 0) + (generalIntra.riesgo_muy_alto || 0)) / intraTotal * 100).toFixed(1) : 0;
  const extraHighPct = extraTotal > 0 ? (((generalExtra.riesgo_alto || 0) + (generalExtra.riesgo_muy_alto || 0)) / extraTotal * 100).toFixed(1) : 0;
  const stressHighPct = stressTotal > 0 ? (((stressGeneral.riesgo_alto || 0) + (stressGeneral.riesgo_muy_alto || 0)) / stressTotal * 100).toFixed(1) : 0;
  doc.text(`De los ${evaluadosInforme} participantes evaluados: el ${intraHighPct}% presenta riesgo alto o muy alto en condiciones intralaborales, el ${extraHighPct}% en condiciones extralaborales, y el ${stressHighPct}% en sintomatología asociada al estrés.`, m, doc.y, { width: pageW, align: 'justify' });

  const coverageText = templates.buildCoverageText({
    convocados: totalParticipants,
    evaluados: evaluadosInforme,
    noAutorizaron: declinedParticipants,
  });
  if (coverageText) {
    doc.moveDown(0.6);
    doc.fontSize(9).fillColor('#374151').font('Helvetica');
    doc.text(coverageText, m, doc.y, { width: pageW, align: 'justify' });
  }

  // ==========================================================
  // CONDICIONES INTRALABORALES - Per-form tables + narrative
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'CONDICIONES INTRALABORALES');
  doc.y += 40;
  doc.x = m;
  doc.moveDown(0.5);

  doc.fontSize(10).fillColor('#374151').font('Helvetica');
  doc.text('Los factores intralaborales son entendidos como aquellas características del trabajo y de su organización que influyen en la salud y bienestar del individuo. Los resultados se presentan de forma separada para la Forma A (jefaturas, profesionales y técnicos) y la Forma B (auxiliares y operarios), con su interpretación por dominio y dimensión.', m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(0.8);

  const renderedIntraA = renderIntralaboralForm('A');
  const renderedIntraB = renderIntralaboralForm('B');

  // Fallback: if per-form detection produced nothing, show the combined table.
  if (!renderedIntraA && !renderedIntraB) {
    const intraTableData = [];
    templates.DOMAIN_ORDER.forEach(domainKey => {
      intraTableData.push({ isDomain: true, label: templates.DOMAIN_DISPLAY_NAMES[domainKey] });
      const allDims = [...new Set([
        ...(templates.DOMAIN_DIMENSIONS[domainKey].A || []),
        ...(templates.DOMAIN_DIMENSIONS[domainKey].B || [])
      ])];
      allDims.forEach(dimKey => {
        const counts = getCombinedDimCounts(dimKey);
        if (sumCounts(counts) === 0) return;
        intraTableData.push({
          label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
          sin_riesgo: counts.sin_riesgo || 0, riesgo_bajo: counts.riesgo_bajo || 0,
          riesgo_medio: counts.riesgo_medio || 0, riesgo_alto: counts.riesgo_alto || 0,
          riesgo_muy_alto: counts.riesgo_muy_alto || 0
        });
      });
    });
    if (intraTableData.length > templates.DOMAIN_ORDER.length) {
      drawColorCodedRiskTable(doc, m, doc.y, pageW, intraTableData);
    }
  }

  doc.moveDown(0.5);
  ensureSpace(doc, 30);
  doc.x = m;
  doc.fontSize(8).fillColor('#6B7280').font('Helvetica');
  doc.text('Nota: Los resultados se interpretan de acuerdo con los baremos oficiales de la Resolución 2764 de 2022.', m, doc.y, { width: pageW, align: 'justify' });

  // ==========================================================
  // CONDICIONES EXTRALABORALES - Per-form tables + narrative
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'CONDICIONES EXTRALABORALES');
  doc.y += 40;
  doc.x = m;
  doc.moveDown(0.5);

  doc.fontSize(10).fillColor('#374151').font('Helvetica');
  doc.text('Comprenden los aspectos del entorno familiar, social y económico del trabajador, así como las condiciones del lugar de vivienda, que pueden influir en su salud y bienestar. Los resultados se presentan separados por forma.', m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(0.8);

  const renderedExtraA = renderExtralaboralForm('A');
  const renderedExtraB = renderExtralaboralForm('B');

  // Fallback: combined extralaboral table + narrative if no per-form data
  if (!renderedExtraA && !renderedExtraB) {
    const extraDimKeys = templates.EXTRALABORAL_DIMENSIONS.filter(dk =>
      aggResults.extralaboral.general.dimensions[dk] && sumCounts(aggResults.extralaboral.general.dimensions[dk]) > 0);
    const extraTableData = extraDimKeys.map(dimKey => {
      const counts = aggResults.extralaboral.general.dimensions[dimKey];
      return {
        label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
        sin_riesgo: counts.sin_riesgo || 0, riesgo_bajo: counts.riesgo_bajo || 0,
        riesgo_medio: counts.riesgo_medio || 0, riesgo_alto: counts.riesgo_alto || 0,
        riesgo_muy_alto: counts.riesgo_muy_alto || 0
      };
    });
    if (extraTableData.length > 0) {
      drawColorCodedRiskTable(doc, m, doc.y, pageW, extraTableData);
      doc.moveDown(1);
      drawDimensionDistribution(
        extraDimKeys.map(dimKey => ({
          label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
          counts: aggResults.extralaboral.general.dimensions[dimKey]
        })),
        'Distribución del riesgo por dimensión extralaboral'
      );
      extraDimKeys.forEach(dimKey => writeNarrative(templates.generateDimensionNarrative(dimKey, aggResults.extralaboral.general.dimensions[dimKey])));
    }
  }

  // ==========================================================
  // ESTRÉS
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'PERCEPCIÓN DE SINTOMATOLOGÍA ASOCIADA AL ESTRÉS');
  doc.y += 40;
  doc.moveDown(0.5);

  doc.fontSize(10).fillColor('#374151').font('Helvetica');
  doc.text('El estrés es una respuesta del organismo ante situaciones que generan tensión. Puede producir enfermedad a través de respuestas fisiológicas prolongadas y conductas de riesgo. Los resultados se presentan separados por forma.', m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(0.8);

  const renderedStressA = renderStressForm('A');
  const renderedStressB = renderStressForm('B');

  // Fallback: combined stress bars + narrative if no per-form data
  if (!renderedStressA && !renderedStressB && stressTotal > 0) {
    doc.y += 20;
    drawSimpleRiskBars(doc, m + 50, doc.y, pageW - 100, 170, stressGeneral, stressTotal, {
      title: 'Sintomatología Asociada al Estrés'
    });
    doc.x = m;
    doc.y += 185;
    doc.moveDown(0.5);
    templates.generateStressAnalysis(stressGeneral, null).forEach(p => writeNarrative(p, { color: '#1F2937' }));
  }

  // Stress typology chart (combined across both forms)
  if (stressTypology && Object.keys(stressTypology).length > 0 && stressTotal > 0) {
    ensureSpace(doc, 200);
    if (doc.y > 500) doc.addPage();

    doc.x = m;
    doc.fontSize(10).fillColor('#1F2937').font('Helvetica-Bold');
    doc.text('Tipología de Síntomas de Estrés (general)', m, doc.y, { width: pageW });
    doc.moveDown(0.5);

    const typologyColors = ['#EF4444', '#F97316', '#3B82F6', '#8B5CF6'];
    const typologyData = Object.entries(stressTypology).map(([label, value], i) => ({
      label, value, color: typologyColors[i % typologyColors.length]
    }));

    drawBarChart(doc, m, doc.y + 10, pageW, 160, typologyData, {
      title: 'Contribución por Tipo de Síntoma (%)', showValues: true
    });
    doc.x = m;
    doc.y += 180;
    doc.moveDown(0.5);

    const sortedTypes = Object.entries(stressTypology).sort((a, b) => b[1] - a[1]);
    doc.fontSize(9).fillColor('#374151').font('Helvetica');
    doc.text('Los principales tipos de sintomatología reportados son:', m, doc.y, { width: pageW });
    doc.moveDown(0.2);
    sortedTypes.slice(0, 3).forEach(([name, pct], i) => {
      doc.text(`  ${i + 1}. ${name}: ${pct}%`, m, doc.y, { width: pageW });
    });
  }

  // ==========================================================
  // MATRIZ DE RIESGO PARA PRIORIZACIÓN
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'MATRIZ DE RIESGO PARA PRIORIZACIÓN');
  doc.y += 40;
  doc.moveDown(0.5);

  doc.fontSize(10).fillColor('#374151').font('Helvetica');
  doc.text('La siguiente matriz permite priorizar las intervenciones considerando la magnitud del riesgo (proporción de trabajadores en riesgo medio, alto y muy alto) por cada dimensión evaluada.', { width: pageW, align: 'justify' });
  doc.moveDown(0.5);

  if (riskMatrix && riskMatrix.length > 0) {
    // Sort by magnitud descending
    const sortedMatrix = [...riskMatrix].sort((a, b) => b.magnitud - a.magnitud);
    // Map dimension keys to display names
    const matrixDisplayData = sortedMatrix.map(item => ({
      ...item,
      label: templates.DIMENSION_DISPLAY_NAMES[item.dimension] || item.dimension
    }));
    drawRiskPrioritizationMatrix(doc, m, doc.y, pageW, matrixDisplayData);
  }

  doc.moveDown(1);
  ensureSpace(doc, 60);
  doc.fontSize(8).fillColor('#6B7280').font('Helvetica');
  doc.text('Magnitud: % de trabajadores en riesgo medio + alto + muy alto. Verde: <40%, Amarillo: 40-60%, Naranja: 60-80%, Rojo: >80%.', { width: pageW, align: 'justify' });

  // ==========================================================
  // DEMANDAS DEL TRABAJO POR TIPO DE CARGO
  // ==========================================================
  if (demandasPorCargo && demandasPorCargo.length > 0) {
    doc.addPage();
    drawSectionBanner(doc, m, doc.y, pageW, 'DEMANDAS DEL TRABAJO POR TIPO DE CARGO');
    doc.y += 40;
    doc.moveDown(0.5);

    doc.fontSize(10).fillColor('#374151').font('Helvetica');
    doc.text(
      'Esta sección desglosa los resultados del dominio Demandas del Trabajo por tipo de cargo (Jefatura, Profesional / Técnico, Auxiliar / Asistente, Operario / Servicios generales). Es información de referencia para los Programas de Vigilancia Epidemiológica (PVE) y para sustentar solicitudes ante el Ministerio del Trabajo, ya que permite identificar grupos ocupacionales con mayor exposición a las exigencias del puesto.',
      { width: pageW, align: 'justify' }
    );
    doc.moveDown(1);

    // Resumen consolidado por cargo (gráfica de barras agrupadas: cargos × niveles de riesgo)
    const cargoLabels = demandasPorCargo.map(c => `${c.cargo} (n=${c.participantCount})`);
    const cargoSeries = RISK_ORDER.map(level => ({
      label: RISK_LABELS[level],
      color: RISK_COLORS[level],
      values: demandasPorCargo.map(c => c.domainCounts[level] || 0)
    }));

    ensureSpace(doc, 260);
    drawGroupedBarChart(doc, m, doc.y + 10, pageW, 220, cargoLabels, cargoSeries, {
      title: 'Distribución de riesgo en Demandas del Trabajo (Total dominio)',
      showLegend: true, showValues: true
    });
    doc.y += 245;
    doc.x = m;
    doc.moveDown(0.5);

    // Texto interpretativo
    ensureSpace(doc, 80);
    doc.fontSize(9).fillColor('#374151').font('Helvetica');
    demandasPorCargo.forEach(c => {
      const total = sumCounts(c.domainCounts);
      if (total === 0) return;
      const high = (c.domainCounts.riesgo_alto || 0) + (c.domainCounts.riesgo_muy_alto || 0);
      const highPct = (high / total * 100).toFixed(1);
      const low = (c.domainCounts.sin_riesgo || 0) + (c.domainCounts.riesgo_bajo || 0);
      const lowPct = (low / total * 100).toFixed(1);
      ensureSpace(doc, 22);
      doc.font('Helvetica-Bold').text(`• ${c.cargo} (n=${c.participantCount}): `, { continued: true, width: pageW });
      doc.font('Helvetica').text(`${highPct}% en riesgo alto/muy alto, ${lowPct}% sin riesgo o riesgo bajo en Demandas del Trabajo.`, { width: pageW });
      doc.moveDown(0.2);
    });
    doc.moveDown(1);

    // Tabla detallada por dimensión × cargo
    demandasPorCargo.forEach(c => {
      const dimensionEntries = Object.entries(c.dimensions);
      if (dimensionEntries.length === 0) return;

      ensureSpace(doc, 100);
      if (doc.y > 600) doc.addPage();

      doc.fontSize(11).fillColor('#1F2937').font('Helvetica-Bold');
      doc.text(`${c.cargo} — Detalle por dimensión (n=${c.participantCount})`, m, doc.y, { width: pageW });
      doc.moveDown(0.5);

      const tableData = dimensionEntries.map(([dimKey, counts]) => ({
        label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
        sin_riesgo: counts.sin_riesgo || 0,
        riesgo_bajo: counts.riesgo_bajo || 0,
        riesgo_medio: counts.riesgo_medio || 0,
        riesgo_alto: counts.riesgo_alto || 0,
        riesgo_muy_alto: counts.riesgo_muy_alto || 0
      }));

      drawColorCodedRiskTable(doc, m, doc.y, pageW, tableData);
      doc.moveDown(1);
    });

    doc.moveDown(0.5);
    ensureSpace(doc, 60);
    doc.fontSize(8).fillColor('#6B7280').font('Helvetica');
    doc.text('Nota: La clasificación por tipo de cargo proviene del campo "Tipo de cargo" diligenciado en la Ficha de Datos Generales (Resolución 2646/2008). Los participantes sin tipo de cargo registrado no se incluyen en esta tabla.', { width: pageW, align: 'justify' });
  }

  // ==========================================================
  // RESULTADOS POR ÁREA (if applicable)
  // ==========================================================
  // Primero las evaluaciones del consolidado (centros de costo); las sedes solo
  // en el informe de una evaluación (en el consolidado van omitidas).
  const gruposResultados = [
    ...evaluationGroups.map(g => ({ prefijo: 'EVALUACIÓN', nombre: g.name, agg: g.agg })),
    ...(omitirSedes ? [] : Object.entries(areaResults || {}).map(([nombre, agg]) => ({ prefijo: 'RESULTADOS', nombre, agg }))),
  ];
  if (evaluacionesOmitidas.length > 0) {
    doc.addPage();
    drawSectionBanner(doc, m, doc.y, pageW, 'RESULTADOS POR EVALUACIÓN');
    doc.y += 40;
    doc.x = m;
    doc.fontSize(9.5).fillColor('#374151').font('Helvetica').text(
      `Para proteger la confidencialidad de los resultados individuales, no se presentan por separado las evaluaciones con menos de 5 personas evaluadas: ${evaluacionesOmitidas.join('; ')}. Sus resultados sí están incluidos en los totales de este informe.`,
      m, doc.y, { width: pageW, align: 'justify' });
  }
  if (gruposResultados.length > 0) {
    for (const { prefijo, nombre: areaName, agg: areaAgg } of gruposResultados) {
      doc.addPage();
      drawSectionBanner(doc, m, doc.y, pageW, `${prefijo}: ${areaName.toUpperCase()}`);
      doc.y += 40;
      doc.moveDown(0.5);

      // Semicircle gauge for area
      const areaPop = areaAgg.population.total;
      const areaGaugeX = m + pageW / 2;
      const areaGaugeY = doc.y + 50;
      drawSemicircleGauge(doc, areaGaugeX, areaGaugeY, 40, areaPop, {
        label: 'Participantes'
      });
      doc.y = areaGaugeY + 40;
      doc.moveDown(0.5);

      // 3 bar charts for area
      const aChartW = (pageW - 20) / 3;
      const aChartH = 140;
      const aChartsY = doc.y;

      const areaIntra = {};
      for (const level of RISK_ORDER) {
        areaIntra[level] = (areaAgg.intralaboralA.overall[level] || 0) + (areaAgg.intralaboralB.overall[level] || 0);
      }
      const areaIntraTotal = sumCounts(areaIntra);

      const areaExtra = areaAgg.extralaboral.general.overall || {};
      const areaExtraTotal = sumCounts(areaExtra);

      const areaStress = areaAgg.estres.general;
      const areaStressTotal = sumCounts(areaStress);

      drawSimpleRiskBars(doc, m, aChartsY, aChartW, aChartH, areaIntra, areaIntraTotal, {
        title: 'Intralaboral'
      });
      drawSimpleRiskBars(doc, m + aChartW + 10, aChartsY, aChartW, aChartH, areaExtra, areaExtraTotal, {
        title: 'Extralaboral'
      });
      drawSimpleRiskBars(doc, m + (aChartW + 10) * 2, aChartsY, aChartW, aChartH, areaStress, areaStressTotal, {
        title: 'Estrés'
      });
      doc.y = aChartsY + aChartH + 15;
      doc.x = m;

      // Lectura del grupo: sin ella la sección era solo gráficas y tablas, y el
      // evaluador tenía que redactar a mano la interpretación de cada centro.
      const lecturaGlobal = [
        templates.generateFormGeneralAnalysis('intralaboral', areaIntra),
        templates.generateFormGeneralAnalysis('extralaboral', areaExtra),
        (templates.generateStressAnalysis(areaStress) || [])[0],
      ].filter(Boolean);
      const grupoDims = [];
      templates.DOMAIN_ORDER.forEach(domainKey => {
        const dimsDominio = [...new Set([
          ...(templates.DOMAIN_DIMENSIONS[domainKey].A || []),
          ...(templates.DOMAIN_DIMENSIONS[domainKey].B || [])
        ])];
        dimsDominio.forEach(dimKey => {
          const a = areaAgg.intralaboralA.dimensions[dimKey] || {};
          const b = areaAgg.intralaboralB.dimensions[dimKey] || {};
          const counts = {};
          for (const level of RISK_ORDER) counts[level] = (a[level] || 0) + (b[level] || 0);
          grupoDims.push({ key: dimKey, counts });
        });
      });
      templates.EXTRALABORAL_DIMENSIONS.forEach(dimKey => {
        const counts = areaAgg.extralaboral.general.dimensions[dimKey];
        if (counts) grupoDims.push({ key: dimKey, counts });
      });
      const resumenDims = templates.generateGroupDimensionsSummary(areaName, grupoDims);
      if (lecturaGlobal.length > 0 || resumenDims) {
        writeSubheading(`Análisis de resultados - ${areaName}`);
      }
      lecturaGlobal.forEach(parrafo => writeNarrative(parrafo));
      writeNarrative(resumenDims);
      // Ampliación de cada dimensión en riesgo: es lo que el plan de
      // intervención del centro necesita, y las demás ya quedan nombradas arriba.
      // Tope de 5 (las de mayor % en riesgo) para que un centro muy afectado no
      // se convierta en 20 párrafos; el resumen de arriba ya las nombra todas.
      grupoDims
        .map(d => ({ ...d, r: templates.classifyGroupRisk(d.counts) }))
        .filter(d => d.r.tier === 'riesgo')
        .sort((x, y) => parseFloat(y.r.highPct) - parseFloat(x.r.highPct))
        .slice(0, 5)
        .forEach(d => writeNarrative(templates.generateDimensionNarrative(d.key, d.counts)));

      // Intralaboral color-coded table for area
      doc.addPage();
      doc.fontSize(10).fillColor('#1F2937').font('Helvetica-Bold');
      doc.text(`Condiciones Intralaborales - ${areaName}`, m, doc.y, { width: pageW });
      doc.moveDown(0.5);

      const areaIntraTable = [];
      templates.DOMAIN_ORDER.forEach(domainKey => {
        const domainName = templates.DOMAIN_DISPLAY_NAMES[domainKey];
        areaIntraTable.push({ isDomain: true, label: domainName });

        const allDims = [...new Set([
          ...(templates.DOMAIN_DIMENSIONS[domainKey].A || []),
          ...(templates.DOMAIN_DIMENSIONS[domainKey].B || [])
        ])];

        allDims.forEach(dimKey => {
          const a = areaAgg.intralaboralA.dimensions[dimKey] || { sin_riesgo: 0, riesgo_bajo: 0, riesgo_medio: 0, riesgo_alto: 0, riesgo_muy_alto: 0 };
          const b = areaAgg.intralaboralB.dimensions[dimKey] || { sin_riesgo: 0, riesgo_bajo: 0, riesgo_medio: 0, riesgo_alto: 0, riesgo_muy_alto: 0 };
          const counts = {};
          for (const level of RISK_ORDER) counts[level] = (a[level] || 0) + (b[level] || 0);
          const total = sumCounts(counts);
          if (total === 0) return;
          areaIntraTable.push({
            label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
            sin_riesgo: counts.sin_riesgo || 0,
            riesgo_bajo: counts.riesgo_bajo || 0,
            riesgo_medio: counts.riesgo_medio || 0,
            riesgo_alto: counts.riesgo_alto || 0,
            riesgo_muy_alto: counts.riesgo_muy_alto || 0
          });
        });
      });

      if (areaIntraTable.length > 1) {
        drawColorCodedRiskTable(doc, m, doc.y, pageW, areaIntraTable);
      }

      // Extralaboral color-coded table for area
      doc.moveDown(1);
      ensureSpace(doc, 100);
      if (doc.y > 500) doc.addPage();

      doc.fontSize(10).fillColor('#1F2937').font('Helvetica-Bold');
      doc.text(`Condiciones Extralaborales - ${areaName}`, m, doc.y, { width: pageW });
      doc.moveDown(0.5);

      const areaExtraTable = [];
      const areaExtraDims = templates.EXTRALABORAL_DIMENSIONS.filter(dk => areaAgg.extralaboral.general.dimensions[dk]);
      areaExtraDims.forEach(dimKey => {
        const counts = areaAgg.extralaboral.general.dimensions[dimKey];
        const total = sumCounts(counts);
        if (total === 0) return;
        areaExtraTable.push({
          label: templates.DIMENSION_DISPLAY_NAMES[dimKey] || dimKey,
          sin_riesgo: counts.sin_riesgo || 0,
          riesgo_bajo: counts.riesgo_bajo || 0,
          riesgo_medio: counts.riesgo_medio || 0,
          riesgo_alto: counts.riesgo_alto || 0,
          riesgo_muy_alto: counts.riesgo_muy_alto || 0
        });
      });

      if (areaExtraTable.length > 0) {
        drawColorCodedRiskTable(doc, m, doc.y, pageW, areaExtraTable);
      }
    }
  }

  // ==========================================================
  // ESTRATEGIAS DE AFRONTAMIENTO (COPING)
  // ==========================================================
  const copingTotal = sumCounts(aggResults.coping.overall);
  if (copingTotal > 0) {
    doc.addPage();
    drawSectionBanner(doc, m, doc.y, pageW, 'ESTRATEGIAS DE AFRONTAMIENTO (BRIEF COPE)');
    doc.y += 40;
    doc.moveDown(0.5);

    doc.fontSize(10).fillColor('#374151').font('Helvetica');
    doc.text('El Brief COPE (COPE-28) evalúa las estrategias de afrontamiento ante situaciones de estrés. Se compone de 14 subescalas agrupadas en: afrontamiento centrado en el problema, centrado en la emoción, y evitativo.', { width: pageW, align: 'justify' });
    doc.moveDown(1);

    // Coping overall pie chart
    const chartRadius = 70;
    const chartCenterX = m + chartRadius + 10;
    const COPING_ORDER = ['muy_bajo', 'bajo', 'medio', 'alto', 'muy_alto'];
    const copingPieData = COPING_ORDER.map(key => ({
      label: COPING_LEVEL_LABELS[key],
      value: aggResults.coping.overall[key],
      color: COPING_LEVEL_COLORS[key]
    }));

    const copingY = doc.y + chartRadius + 5;
    drawPieChart(doc, chartCenterX, copingY, chartRadius, copingPieData, {
      showPercentages: true,
      showLegend: true,
      legendX: chartCenterX + chartRadius + 30,
      legendY: copingY - 40,
      title: 'Nivel General de Estrategias de Afrontamiento'
    });
    doc.y = copingY + chartRadius + 30;
    doc.moveDown(0.5);

    // Category summary
    const categoryEntries = Object.entries(aggResults.coping.categories);
    if (categoryEntries.length > 0) {
      doc.fontSize(10).font('Helvetica-Bold').fillColor('#1F2937').text('Resultados por Categoría:');
      doc.moveDown(0.3);
      doc.fontSize(9).font('Helvetica').fillColor('#374151');

      const catNames = {
        problem_focused_total: 'Centrado en el problema',
        emotion_focused_total: 'Centrado en la emoción',
        avoidant_total: 'Evitativo'
      };

      categoryEntries.forEach(([catKey, counts]) => {
        const catTotal = sumCounts(counts);
        const highUse = (counts.alto || 0) + (counts.muy_alto || 0);
        const highPct = catTotal > 0 ? ((highUse / catTotal) * 100).toFixed(0) : 0;
        const catName = catNames[catKey] || catKey;
        doc.text(`  • ${catName}: ${highPct}% uso alto o muy alto.`, { width: pageW });
        doc.moveDown(0.2);
      });
      doc.moveDown(0.5);
    }

    // Subscale grouped bar chart
    const subscaleEntries = Object.entries(aggResults.coping.subscales);
    if (subscaleEntries.length > 0) {
      ensureSpace(doc, 250);
      if (doc.y > 480) doc.addPage();

      const copingSubLabels = subscaleEntries.map(([key]) => {
        const name = templates.DIMENSION_DISPLAY_NAMES[key] || key;
        return name.length > 18 ? name.substring(0, 16) + '...' : name;
      });

      const copingSubKeys = subscaleEntries.map(([key]) => key);
      const copingSubRiskCounts = {};
      subscaleEntries.forEach(([key, counts]) => { copingSubRiskCounts[key] = counts; });

      const copingSeries = COPING_ORDER.map(riskKey => ({
        label: COPING_LEVEL_LABELS[riskKey],
        color: COPING_LEVEL_COLORS[riskKey],
        values: copingSubKeys.map(dk => (copingSubRiskCounts[dk] || {})[riskKey] || 0)
      }));

      drawGroupedBarChart(doc, m, doc.y + 15, pageW, 220, copingSubLabels, copingSeries, {
        title: 'Subescalas de Afrontamiento (Brief COPE)', showLegend: true, showValues: true
      });
      doc.y += 245;
    }
  }

  // ==========================================================
  // FATIGA LABORAL (SOFI-SM) - instrumento complementario
  // ==========================================================
  // Condicional como el COPE: sin filas 'sofi' (evaluación sin include_sofi
  // o nadie lo respondió) la sección no existe y el informe queda igual.
  const sofi = summarizeSofi(aggResults.sofi);
  if (sofi.n > 0) {
    doc.addPage();
    drawSectionBanner(doc, m, doc.y, pageW, 'FATIGA LABORAL (SOFI-SM)');
    doc.y += 40;
    doc.x = m;
    doc.moveDown(0.5);

    writeNarrative(templates.SOFI_INTRO);
    writeNarrative(`Respondieron el cuestionario ${sofi.n} ${sofi.n === 1 ? 'persona' : 'personas'}. Las seis dimensiones evaluadas son:`);
    doc.fontSize(8.5).fillColor('#374151').font('Helvetica');
    templates.SOFI_DIMENSIONS.forEach(k => {
      ensureSpace(doc, 14);
      doc.font('Helvetica-Bold').text(`•  ${templates.DIMENSION_DISPLAY_NAMES[k]}: `, m + 8, doc.y, { width: pageW - 8, continued: true });
      doc.font('Helvetica').text(templates.SOFI_DIMENSION_DESCRIPTIONS[k]);
    });
    doc.x = m;
    doc.moveDown(0.8);

    // Distribución de la población por nivel del índice global.
    const sofiIndexTotal = sumCounts(sofi.indexCounts);
    if (sofiIndexTotal > 0) {
      ensureSpace(doc, 190);
      const sofiR = 70;
      const sofiCx = m + sofiR + 10;
      const sofiCy = doc.y + sofiR + 5;
      drawPieChart(doc, sofiCx, sofiCy, sofiR, SOFI_ORDER.map(k => ({
        label: `${templates.SOFI_LEVELS[k].name} (${templates.SOFI_LEVELS[k].range})`,
        value: sofi.indexCounts[k] || 0,
        color: SOFI_COLORS[k]
      })), {
        showPercentages: true,
        showLegend: true,
        legendX: sofiCx + sofiR + 30,
        legendY: sofiCy - 30,
        title: 'Nivel de Fatiga Global (SSM-Index)'
      });
      doc.y = sofiCy + sofiR + 30;
      doc.x = m;
      doc.moveDown(0.5);
    }

    // Promedio por dimensión (escala fija 0-100, color = nivel del promedio).
    const avgEntries = templates.SOFI_DIMENSIONS
      .filter(k => sofi.dimAverages[k] != null)
      .map(k => ({ label: templates.DIMENSION_DISPLAY_NAMES[k], score: sofi.dimAverages[k], level: templates.classifySofiScore(sofi.dimAverages[k]) }));
    if (sofi.indexMean != null) {
      avgEntries.push({ label: 'SSM-Index (global)', score: sofi.indexMean, level: templates.classifySofiScore(sofi.indexMean) });
    }
    const avgBars = sofiBarData(avgEntries);
    if (avgBars.length > 0) {
      ensureSpace(doc, 175);
      drawHorizontalBarChart(doc, m, doc.y, pageW, avgBars, {
        title: 'Promedio por dimensión (0-100)', maxValue: 100, labelWidth: 120, barHeight: 14
      });
      doc.x = m;
      doc.moveDown(1.2);
    }

    // Distribución por nivel en cada dimensión.
    const sofiScale = {
      order: SOFI_ORDER, colors: SOFI_COLORS, labels: SOFI_LABELS,
      highKeys: ['inadecuado_ii', 'inaceptable'], highLabel: '% prior.',
      darkTextLevels: ['inadecuado']
    };
    const stackRows = templates.SOFI_DIMENSIONS
      .filter(k => sofi.dimCounts[k] && sumCounts(sofi.dimCounts[k]) > 0)
      .map(k => ({ label: templates.DIMENSION_DISPLAY_NAMES[k], counts: sofi.dimCounts[k] }));
    if (sofiIndexTotal > 0) stackRows.push({ label: 'Fatiga Global (SSM-Index)', counts: sofi.indexCounts });
    if (stackRows.length > 0) {
      const stackOpts = { title: 'Distribución por nivel de fatiga (% de personas)', labelWidth: 120, scale: sofiScale };
      ensureSpace(doc, measureStackedRiskBars(stackRows.length, stackOpts) + 10);
      drawStackedRiskBars(doc, m, doc.y, pageW, stackRows, stackOpts);
      doc.x = m;
      doc.moveDown(0.6);
      doc.fontSize(7).fillColor('#6B7280').font('Helvetica')
        .text('"% prior." = porcentaje de personas en nivel inadecuado II o inaceptable (acciones prioritarias o inmediatas).', m, doc.y, { width: pageW });
      doc.moveDown(1);
    }

    // Análisis dinámico.
    const sofiParagraphs = templates.generateSofiAnalysis(sofi);
    if (sofiParagraphs.length > 0) {
      writeSubheading('Análisis');
      sofiParagraphs.forEach(p => writeNarrative(p));
      doc.moveDown(0.4);
    }

    drawSofiLevelTable(doc, m, pageW);
    drawSofiMethodNote(doc, m, pageW);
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
    doc.addPage();
    drawSectionBanner(doc, m, doc.y, pageW, 'PREGUNTAS CON MAYOR PROPORCIÓN DE RESPUESTAS DE RIESGO');
    doc.y += 40;
    doc.x = m;
    doc.moveDown(0.5);
    writeNarrative('Como complemento a los resultados por dimensión, se presentan las preguntas en las que una mayor proporción de trabajadores respondió en la dirección de riesgo. Permiten identificar situaciones concretas sobre las cuales enfocar la intervención dentro de cada dimensión.');
    writeNarrative('Se considera respuesta de riesgo "Siempre" o "Casi siempre" en las preguntas que describen una condición desfavorable, y "Nunca" o "Casi nunca" en las que describen una condición favorable (por ejemplo, "Mi jefe me trata con respeto"). En el cuestionario de estrés, haber presentado el síntoma "Siempre" o "Casi siempre". El porcentaje se calcula sobre quienes respondieron cada pregunta.', { size: 9 });
    writeNarrative('Nota: la Batería oficial clasifica el nivel de riesgo por dimensión y dominio, no por pregunta. Esta tabla es un insumo descriptivo para orientar las acciones y no constituye un nivel de riesgo. Se omiten las preguntas respondidas por menos de 5 personas.', { size: 8.5, color: '#6B7280' });

    itemRiskSections.forEach(([key, title]) => {
      const data = itemRisk[key];
      ensureSpace(doc, 140);
      writeSubheading(`${title}  (${data.respondents} personas)`);
      const rows = data.items.map(it => [
        String(it.numero),
        it.texto,
        key === 'estres' ? (it.dimension || '') : formatDimensionName(it.dimension || ''),
        it.respuestaRiesgo,
        `${it.enRiesgo} de ${it.respondieron}`,
        `${String(it.pct).replace('.', ',')}%`,
      ]);
      const endY = drawTable(doc, m, doc.y, pageW, [
        { label: 'N.º', width: 0.06, align: 'center' },
        { label: 'Pregunta', width: 0.38 },
        { label: key === 'estres' ? 'Grupo de síntomas' : 'Dimensión', width: 0.2 },
        { label: 'Resp. riesgo', width: 0.14, align: 'center' },
        { label: 'Personas', width: 0.11, align: 'center' },
        { label: '%', width: 0.11, align: 'center' },
      ], rows, { fontSize: 8 });
      doc.y = endY + 14;
      doc.x = m;
    });
  }

  // Orden final (Petroworks, dic-2026): conclusiones (con el nivel de riesgo
  // de la empresa), recomendaciones y plan de intervención; la firma cierra.
  const topRisk = atRiskDimensions.filter(d => d.highRiskPct > 20).slice(0, 10);

  // ==========================================================
  // CONCLUSIONES
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'CONCLUSIONES');
  doc.y += 40;
  doc.moveDown(0.5);

  doc.fontSize(10).fillColor('#374151').font('Helvetica');

  const renderTopRiskList = () => {
    if (topRisk.length === 0) return;
    doc.text('Las dimensiones que requieren mayor atención son:', { width: pageW });
    doc.moveDown(0.2);
    topRisk.slice(0, 5).forEach(d => {
      const name = templates.DIMENSION_DISPLAY_NAMES[d.dimension] || d.dimension;
      doc.text(`  • ${name} (${d.highRiskPct.toFixed(0)}% en riesgo alto/muy alto)`, { width: pageW });
    });
    doc.moveDown(0.5);
  };

  const conclParas = Array.isArray(t.conclusiones) ? t.conclusiones.filter(Boolean) : [];
  if (conclParas.length === 0) {
    renderTopRiskList();
  } else {
    // Weave the auto-generated at-risk-dimension list in just before the
    // closing (last) paragraph, matching the reference report layout.
    const lastIdx = conclParas.length - 1;
    conclParas.forEach((p, i) => {
      if (i === lastIdx) renderTopRiskList();
      doc.text(p, { width: pageW, align: 'justify' });
      doc.moveDown(0.5);
    });
  }

  // Nivel de riesgo de la empresa (Res. 2764/2022, art. 3), dentro de las
  // conclusiones: pedido de Petroworks (dic-2026), un solo título que reúna
  // la conclusión y el nivel de la empresa.
  drawCompanyRiskLevel(doc, companyRisk, { m, pageW });

  // ==========================================================
  // RECOMENDACIONES
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'RECOMENDACIONES');
  doc.y += 40;
  doc.moveDown(0.5);

  doc.fontSize(10).fillColor('#374151').font('Helvetica');
  doc.text('Con base en los resultados obtenidos se recomienda:', { width: pageW, align: 'justify' });
  doc.moveDown(0.5);

  // El "cada 12 meses" de la plantilla contradecía la periodicidad legal de la
  // sección de nivel de riesgo (cada dos años con riesgo medio/bajo).
  const seguimiento = companyRisk && companyRisk.periodicity === 'anual'
    ? 'Realizar la evaluación de factores de riesgo psicosocial de forma anual, conforme al artículo 3 de la Resolución 2764 de 2022, por el nivel de riesgo intralaboral identificado (ver "Nivel de riesgo psicosocial de la empresa" en las conclusiones).'
    : companyRisk && companyRisk.periodicity === 'bienal'
      ? 'Realizar la evaluación de factores de riesgo psicosocial cada dos años, conforme al artículo 3 de la Resolución 2764 de 2022, por el nivel de riesgo intralaboral identificado (ver "Nivel de riesgo psicosocial de la empresa" en las conclusiones), o de forma anual si se identifican efectos negativos en la salud, el bienestar o el trabajo.'
      : null;
  const priorities = (Array.isArray(t.recomendaciones) ? t.recomendaciones.filter(Boolean) : [])
    .map(p => (seguimiento && p.trim() === templates.SEGUIMIENTO_12_MESES ? seguimiento : p));
  priorities.forEach((p, i) => {
    ensureSpace(doc, 30);
    doc.fontSize(10).fillColor('#374151').font('Helvetica');
    doc.text(`${i + 1}. ${p}`, { width: pageW, align: 'justify' });
    doc.moveDown(0.3);
  });

  doc.moveDown(0.5);
  doc.fontSize(10).fillColor('#1F2937').font('Helvetica-Bold');
  doc.text('Intervención prioritaria:', { width: pageW });
  doc.moveDown(0.3);
  doc.fontSize(9).fillColor('#374151').font('Helvetica');
  doc.text(t.intervencionPrioritaria || '', { width: pageW, align: 'justify' });

  // List priority dimensions
  if (topRisk.length > 0) {
    doc.moveDown(0.5);
    topRisk.forEach(d => {
      ensureSpace(doc, 15);
      const name = templates.DIMENSION_DISPLAY_NAMES[d.dimension] || d.dimension;
      doc.text(`  • ${name} (${d.highRiskPct.toFixed(0)}% en riesgo alto/muy alto)`, { width: pageW });
    });
  }

  // ==========================================================
  // PLAN DE ACCIÓN DE INTERVENCIÓN PSICOSOCIAL
  // ==========================================================
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'PLAN DE ACCIÓN DE INTERVENCIÓN PSICOSOCIAL');
  doc.y += 40;
  doc.x = m;
  doc.moveDown(0.5);
  writeNarrative('A partir de los resultados obtenidos se propone el siguiente plan de acción, organizado por dominio y por factor, con el objetivo y las acciones sugeridas para la intervención y el monitoreo del riesgo psicosocial. El nivel de riesgo indicado corresponde al resultado medido en la población evaluada.');

  const planLevelFor = (key) => {
    let counts;
    if (key === 'extralaboral') counts = aggResults.extralaboral.general.overall || {};
    else if (key === 'estres') counts = aggResults.estres.general || {};
    else {
      counts = {};
      for (const level of RISK_ORDER) {
        counts[level] = ((aggResults.intralaboralA.domains[key] || {})[level] || 0) + ((aggResults.intralaboralB.domains[key] || {})[level] || 0);
      }
    }
    const r = templates.classifyGroupRisk(counts);
    return r.total > 0 ? r.label : null;
  };

  templates.INTERVENTION_PLAN_ORDER.forEach(key => {
    const plan = templates.INTERVENTION_PLAN[key];
    if (!plan) return;
    const title = templates.INTERVENTION_PLAN_TITLES[key] || key;
    const level = planLevelFor(key);

    ensureSpace(doc, 120);
    if (doc.y > 630) doc.addPage();
    doc.x = m;
    doc.fontSize(11).fillColor('#1E40AF').font('Helvetica-Bold');
    doc.text(level ? `${title}  (nivel de riesgo ${level})` : title, m, doc.y, { width: pageW });
    doc.moveDown(0.3);

    doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#1F2937').text('Objetivo:', m, doc.y, { width: pageW });
    doc.font('Helvetica').fillColor('#374151').text(plan.objetivo, m, doc.y, { width: pageW, align: 'justify' });
    doc.moveDown(0.3);

    doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#1F2937').text('Acciones:', m, doc.y, { width: pageW });
    doc.moveDown(0.15);
    doc.fontSize(9).font('Helvetica').fillColor('#374151');
    plan.acciones.forEach((a, i) => {
      ensureSpace(doc, 22);
      doc.text(`${i + 1}. ${a}`, m, doc.y, { width: pageW, align: 'justify' });
      doc.moveDown(0.12);
    });
    doc.moveDown(0.6);
  });

  drawPlanComplement(doc, t.planIntervencionComplemento, { m, pageW });

  // Signature: cierra el informe después del plan. Sin el ensureSpace, al
  // final de una página la línea quedaba en una y el nombre en la siguiente.
  doc.x = m;
  ensureSpace(doc, 170);
  drawEvaluatorSignature(doc, evaluator, pageW, m);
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
function drawCompanyRiskLevel(doc, companyRisk, { m, pageW }) {
  if (!companyRisk || companyRisk.rows.length === 0) return;
  // Subtítulo dentro de CONCLUSIONES (no sección propia).
  ensureSpace(doc, 160);
  doc.x = m;
  doc.moveDown(0.6);
  doc.fontSize(12).fillColor('#1E40AF').font('Helvetica-Bold')
    .text('Nivel de riesgo psicosocial de la empresa', m, doc.y, { width: pageW });
  doc.moveDown(0.4);
  doc.fontSize(10).fillColor('#374151').font('Helvetica');
  doc.text('De acuerdo con el parágrafo del artículo 3 de la Resolución 2764 de 2022, el nivel de riesgo psicosocial de la empresa se establece con el promedio del puntaje bruto total de los trabajadores, transformado con la fórmula del Manual del Usuario de la Batería y comparado con los baremos; el nivel intralaboral se calcula por separado para la Forma A (cargos de nivel técnico, profesional y directivo) y la Forma B (cargos de nivel auxiliar y operativo). Para el extralaboral, el estrés y el puntaje general, este informe aplica el mismo procedimiento con el baremo del grupo ocupacional que corresponde a cada forma.', m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(0.4);
  doc.text('Este es el nivel de riesgo de la empresa. Los párrafos de las secciones por factor describen otra cosa: cómo se distribuyen los trabajadores entre los niveles de riesgo.', m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(0.8);

  const fmt = n => String(n.toFixed(1)).replace('.', ',');
  const rows = companyRisk.rows.map(r => [
    COMPANY_FACTOR_LABELS[r.factor],
    `Forma ${r.form}`,
    String(r.n),
    fmt(r.score),
    (RISK_LABELS[r.level] || r.level).toUpperCase(),
  ]);
  const endY = drawTable(doc, m, doc.y, pageW, [
    { label: 'Factor', width: 0.36 },
    { label: 'Forma', width: 0.12, align: 'center' },
    { label: 'Personas', width: 0.14, align: 'center' },
    { label: 'Puntaje transformado', width: 0.18, align: 'center' },
    { label: 'Nivel de riesgo', width: 0.20, align: 'center' },
  ], rows, { fontSize: 9 });
  doc.y = endY + 16;
  doc.x = m;

  const intra = companyRisk.rows.filter(r => r.factor === 'intra');
  if (companyRisk.periodicity) {
    ensureSpace(doc, 150);
    doc.fontSize(11).fillColor('#1F2937').font('Helvetica-Bold');
    doc.text('Periodicidad de la próxima evaluación', m, doc.y, { width: pageW });
    doc.moveDown(0.4);
    const describe = r => `Forma ${r.form}: ${(RISK_LABELS[r.level] || r.level).toLowerCase()}`;
    const niveles = intra.map(describe).join('; ');
    doc.fontSize(10).fillColor('#374151').font('Helvetica');
    if (companyRisk.periodicity === 'anual') {
      const altasList = intra.filter(r => r.level === 'riesgo_alto' || r.level === 'riesgo_muy_alto').map(r => `la Forma ${r.form}`);
      const altas = altasList.join(' y ');
      doc.text(`El nivel de riesgo psicosocial intralaboral de la empresa es: ${niveles}. Como ${altas} ${altasList.length > 1 ? 'se ubican' : 'se ubica'} en riesgo alto o muy alto, conforme al artículo 3 de la Resolución 2764 de 2022 la evaluación de factores de riesgo psicosocial debe realizarse de forma ANUAL, enmarcada en el sistema de vigilancia epidemiológica de factores de riesgo psicosocial, y se requiere intervención en la fuente de forma inmediata.`, m, doc.y, { width: pageW, align: 'justify' });
    } else {
      doc.text(`El nivel de riesgo psicosocial intralaboral de la empresa es: ${niveles}. Al no ubicarse ninguna forma en riesgo alto o muy alto, conforme al artículo 3 de la Resolución 2764 de 2022 la evaluación de factores de riesgo psicosocial debe realizarse CADA DOS AÑOS, con intervención tanto en la fuente como en el trabajador. Si se identifican factores de riesgo que estén causando efectos negativos en la salud, el bienestar o el trabajo, la evaluación debe realizarse de forma anual.`, m, doc.y, { width: pageW, align: 'justify' });
    }
    doc.moveDown(0.5);
    doc.text('La periodicidad se cuenta a partir del inicio de la ejecución de las acciones de intervención y control.', m, doc.y, { width: pageW, align: 'justify' });
    doc.moveDown(0.5);
  }

  doc.fontSize(8).fillColor('#6B7280').font('Helvetica');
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
  ensureSpace(doc, 40);
  doc.text(notas.join(' '), m, doc.y, { width: pageW, align: 'justify' });
}

/**
 * Resumen ejecutivo (una página, después de la portada). Pedido de Petroworks
 * (dic-2026): quien recibe el informe en la empresa no lee 70 páginas. Solo
 * reúne cifras que el informe ya calcula más adelante; no introduce ninguna.
 */
function drawExecutiveSummary(doc, { evaluation, aggResults, atRiskDimensions, companyRisk, m, pageW }) {
  const pop = aggResults.population || {};
  if (!pop.total) return;
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'RESUMEN EJECUTIVO');
  doc.y += 40;
  doc.moveDown(0.3);
  doc.x = m;

  const sub = (txt) => {
    doc.moveDown(0.5);
    doc.fontSize(10.5).fillColor('#1E40AF').font('Helvetica-Bold').text(txt, m, doc.y, { width: pageW });
    doc.moveDown(0.25);
    doc.fontSize(9).fillColor('#374151').font('Helvetica');
  };
  const pctAlto = (counts) => {
    const total = sumCounts(counts || {});
    if (!total) return null;
    return (((counts.riesgo_alto || 0) + (counts.riesgo_muy_alto || 0)) / total * 100).toFixed(1);
  };

  doc.fontSize(9).fillColor('#374151').font('Helvetica');
  const formas = [pop.formaA ? `Forma A: ${pop.formaA}` : null, pop.formaB ? `Forma B: ${pop.formaB}` : null].filter(Boolean).join('; ');
  doc.text(`Se evaluaron ${pop.total} trabajadores de ${evaluation.company_name}${formas ? ` (${formas})` : ''} con la Batería de Instrumentos para la Evaluación de Factores de Riesgo Psicosocial del Ministerio de la Protección Social. Este resumen reúne los resultados principales; el detalle, la metodología y el plan de intervención están en las secciones siguientes.`, m, doc.y, { width: pageW, align: 'justify' });

  // Distribución por factor (A + B)
  const intra = {};
  for (const level of RISK_ORDER) intra[level] = (aggResults.intralaboralA.overall[level] || 0) + (aggResults.intralaboralB.overall[level] || 0);
  const factores = [
    ['Condiciones intralaborales', pctAlto(intra)],
    ['Condiciones extralaborales', pctAlto(aggResults.extralaboral.general.overall)],
    ['Síntomas de estrés', pctAlto(aggResults.estres.general)],
  ].filter(([, v]) => v != null);
  if (factores.length > 0) {
    sub('Trabajadores en riesgo alto o muy alto, por factor');
    doc.text(factores.map(([n, v]) => `${n}: ${v.replace('.', ',')}%`).join('   ·   '), m, doc.y, { width: pageW });
  }

  // Nivel de riesgo de la empresa (Res. 2764/2022, art. 3)
  if (companyRisk && companyRisk.rows.length > 0) {
    sub('Nivel de riesgo psicosocial de la empresa (Resolución 2764 de 2022, art. 3)');
    const fmt = n => String(n.toFixed(1)).replace('.', ',');
    const endY = drawTable(doc, m, doc.y, pageW, [
      { label: 'Factor', width: 0.40 },
      { label: 'Forma', width: 0.14, align: 'center' },
      { label: 'Puntaje transformado', width: 0.22, align: 'center' },
      { label: 'Nivel de riesgo', width: 0.24, align: 'center' },
    ], companyRisk.rows.map(r => [
      COMPANY_FACTOR_LABELS[r.factor], `Forma ${r.form}`, fmt(r.score), (RISK_LABELS[r.level] || r.level).toUpperCase(),
    ]), { fontSize: 8, rowHeight: 15 });
    doc.y = endY + 6;
    doc.x = m;
    doc.fontSize(9).fillColor('#374151').font('Helvetica');
    if (companyRisk.periodicity === 'anual') {
      doc.text('Periodicidad de la próxima evaluación: ANUAL (el nivel intralaboral de al menos una forma es alto o muy alto).', m, doc.y, { width: pageW });
    } else if (companyRisk.periodicity === 'bienal') {
      doc.text('Periodicidad de la próxima evaluación: CADA DOS AÑOS (el nivel intralaboral de ninguna forma es alto o muy alto).', m, doc.y, { width: pageW });
    }
  }

  // Dimensiones priorizadas
  const prioritarias = (atRiskDimensions || []).filter(d => d.highRiskPct >= 20).slice(0, 8);
  sub('Dimensiones priorizadas para intervención');
  if (prioritarias.length === 0) {
    doc.text('Ninguna dimensión intralaboral o extralaboral tiene un 20% o más de trabajadores en riesgo alto o muy alto.', m, doc.y, { width: pageW });
  } else {
    const formaTxt = f => f === 'TODOS' ? 'Extralaboral' : `Intralaboral ${f === 'A y B' ? 'A y B' : f}`;
    const endY = drawTable(doc, m, doc.y, pageW, [
      { label: 'Dimensión', width: 0.52 },
      { label: 'Cuestionario', width: 0.26, align: 'center' },
      { label: '% riesgo alto o muy alto', width: 0.22, align: 'center' },
    ], prioritarias.map(d => [
      templates.DIMENSION_DISPLAY_NAMES[d.dimension] || d.dimension,
      formaTxt(d.form),
      `${String(d.highRiskPct.toFixed(1)).replace('.', ',')}%`,
    ]), { fontSize: 8, rowHeight: 15 });
    doc.y = endY + 6;
    doc.x = m;
    doc.fontSize(8).fillColor('#6B7280').font('Helvetica')
      .text('Se listan hasta 8 dimensiones con 20% o más de trabajadores en riesgo alto o muy alto, de mayor a menor.', m, doc.y, { width: pageW });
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
function drawPlanComplement(doc, lineas, { m, pageW }) {
  const items = Array.isArray(lineas) ? lineas.map(l => String(l).trim()).filter(Boolean) : [];
  if (items.length === 0) return;
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'PROPUESTA COMPLEMENTARIA DE INTERVENCIÓN');
  doc.y += 40;
  doc.moveDown(0.5);
  let enLista = false;
  items.forEach(linea => {
    doc.x = m;
    // Título: "1.", "2.1.", "2.1" con segmentos de 1-2 dígitos y texto que
    // empieza en mayúscula. Así "1.200 trabajadores…" o "3.5 horas…" siguen
    // siendo párrafos.
    const titulo = linea.length <= 140 && linea.match(/^(\d{1,2}(?:\.\d{1,2})+\.?|\d{1,2}\.)\s+([¿¡"“(]?\p{Lu}.*)$/u);
    if (titulo) {
      enLista = false;
      const nivel = titulo[1].replace(/\.$/, '').split('.').length;
      ensureSpace(doc, 60);
      doc.moveDown(nivel === 1 ? 0.6 : 0.4);
      doc.fontSize(nivel === 1 ? 11 : 10).fillColor(nivel === 1 ? '#1E40AF' : '#1F2937').font('Helvetica-Bold')
        .text(linea, m, doc.y, { width: pageW });
      doc.moveDown(0.25);
      return;
    }
    const viñetaExplicita = linea.startsWith('- ') || linea.startsWith('• ');
    if (!viñetaExplicita && linea.endsWith(':') && linea.length <= 80) {
      enLista = true;
      ensureSpace(doc, 40);
      doc.moveDown(0.2);
      doc.fontSize(9.5).fillColor('#1F2937').font('Helvetica-Bold').text(linea, m, doc.y, { width: pageW });
      doc.moveDown(0.15);
      return;
    }
    // "Etiqueta: texto" solo fuera de una lista: dentro de "Acciones
    // propuestas:" una acción con dos puntos sigue siendo viñeta.
    const etiqueta = !viñetaExplicita && !enLista && linea.match(/^([^:]{3,40}):\s+(\S.*)$/);
    if (etiqueta) {
      ensureSpace(doc, 30);
      doc.fontSize(9.5).fillColor('#1F2937').font('Helvetica-Bold').text(`${etiqueta[1]}: `, m, doc.y, { width: pageW, continued: true, align: 'justify' });
      doc.font('Helvetica').fillColor('#374151').text(etiqueta[2], { width: pageW, align: 'justify' });
      doc.moveDown(0.3);
      return;
    }
    const viñeta = viñetaExplicita;
    ensureSpace(doc, 24);
    doc.fontSize(9.5).font('Helvetica').fillColor('#374151');
    if (viñeta || enLista) {
      const texto = viñeta ? linea.slice(2).trim() : linea;
      doc.text(`•  ${texto}`, m + 10, doc.y, { width: pageW - 10, align: 'justify' });
      doc.moveDown(0.15);
    } else {
      doc.text(linea, m, doc.y, { width: pageW, align: 'justify' });
      doc.moveDown(0.35);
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
  const m = doc.page.margins.left;
  const pageW = doc.page.width - m * 2;
  doc.addPage();
  drawSectionBanner(doc, m, doc.y, pageW, 'ANEXO: PREGUNTAS Y RESPUESTAS');
  doc.y += 40;
  doc.x = m;
  doc.fontSize(8.5).fillColor('#92400E').font('Helvetica-Bold')
    .text('Documento confidencial de uso exclusivo del profesional responsable de la evaluación.', m, doc.y, { width: pageW });
  doc.font('Helvetica').fillColor('#6B7280')
    .text('Contiene las respuestas individuales del trabajador, que son datos sensibles (Ley 1581 de 2012) y reservados (Resolución 2646 de 2008). No debe entregarse a la empresa ni a terceros. Las preguntas condicionales que no aplicaron a la persona (atención a clientes, jefatura) no se listan; cualquier otra pregunta sin respuesta aparece como \"Sin respuesta\", y una pregunta con dos respuestas distintas, como \"Doble marcación (anulada)\", igual que en la calificación oficial.', m, doc.y, { width: pageW, align: 'justify' });
  doc.moveDown(1);
  if (secciones.length === 0) {
    doc.fontSize(9).fillColor('#374151').text('No hay respuestas guardadas para esta persona.', m, doc.y, { width: pageW });
    return;
  }
  secciones.forEach(sec => {
    ensureSpace(doc, 80);
    doc.x = m;
    doc.fontSize(10.5).fillColor('#1E40AF').font('Helvetica-Bold').text(sec.titulo, m, doc.y, { width: pageW });
    doc.moveDown(0.3);
    const headers = sec.columnas.length === 2
      ? [{ label: sec.columnas[0], width: 0.45 }, { label: sec.columnas[1], width: 0.55 }]
      : [{ label: sec.columnas[0], width: 0.07, align: 'center' }, { label: sec.columnas[1], width: 0.71 }, { label: sec.columnas[2], width: 0.22, align: 'center' }];
    const endY = drawTable(doc, m, doc.y, pageW, headers, sec.filas, { fontSize: 7.5, rowHeight: 14 });
    doc.y = endY + 14;
    doc.x = m;
  });
}

function addFooters(doc) {
  const pages = doc.bufferedPageRange();
  const totalPages = pages.count;
  const dateStr = new Date().toLocaleString('es-CO');

  // Prevent PDFKit from creating new pages during footer/switchToPage writing
  const origAddPage = doc.addPage;
  doc.addPage = function() { return doc; };

  for (let i = 0; i < totalPages; i++) {
    doc.switchToPage(i);
    doc.fontSize(7).fillColor('#9CA3AF');
    doc.text(
      `Fecha: ${dateStr} | Página ${i + 1} de ${totalPages}`,
      doc.page.margins.left,
      doc.page.height - 25,
      { width: doc.page.width - doc.page.margins.left * 2, align: 'center', lineBreak: false }
    );
  }

  doc.addPage = origAddPage;
}

module.exports = router;
