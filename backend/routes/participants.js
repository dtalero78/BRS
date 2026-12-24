const express = require('express');
// Vigencia de un enlace renovado: la misma de la puerta /acceso
// (LOOKUP_TOKEN_TTL_DAYS en participant-access.js).
const TOKEN_TTL_DAYS = 90;
const router = express.Router();
const Joi = require('joi');
const { auth, authorize, getOwnedCompanyIds, isSuperAdmin } = require('../middleware/auth');
const db = require('../config/database');
const multer = require('multer');
const XLSX = require('xlsx');
const whatsappSender = require('../services/whatsapp-sender');
const { REQUIRE_PAID_EVALUATION } = require('../config/brand');
const { calcularTiempos } = require('../utils/battery-timing');
const { riskDetailColumns, extractRisk } = require('../utils/risk-export');
const { evaluationClosedReason } = require('../utils/evaluation-closed');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  // Solo aceptar archivos Excel (.xlsx/.xls) por extensión o mimetype.
  // Mitiga subida de tipos arbitrarios hacia el parser XLSX.
  fileFilter: (req, file, cb) => {
    const name = (file.originalname || '').toLowerCase();
    const validExt = name.endsWith('.xlsx') || name.endsWith('.xls');
    const excelMimes = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel'
    ];
    if (validExt || excelMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Tipo de archivo no permitido. Solo se aceptan archivos Excel (.xlsx, .xls)'));
    }
  }
});

// Helper to get the base URL for participant evaluation links
function getBaseUrl(req) {
  if (process.env.FRONTEND_URL) return process.env.FRONTEND_URL;
  const protocol = req.get('x-forwarded-proto') || req.protocol;
  const host = req.get('x-forwarded-host') || req.get('host');
  return `${protocol}://${host}`;
}

// Valida que un parámetro de ruta sea un entero positivo (evita 500 opacos de Postgres)
function isValidId(value) {
  return /^\d+$/.test(String(value));
}

// Normaliza page/limit: enteros positivos, con limit acotado a un máximo razonable
function parsePagination(query, defaultLimit = 50, maxLimit = 200) {
  let page = parseInt(query.page, 10);
  let limit = parseInt(query.limit, 10);
  if (!Number.isInteger(page) || page < 1) page = 1;
  if (!Number.isInteger(limit) || limit < 1) limit = defaultLimit;
  if (limit > maxLimit) limit = maxLimit;
  return { page, limit, offset: (page - 1) * limit };
}

// Validation schema for creating participant
const createParticipantSchema = Joi.object({
  evaluationId: Joi.alternatives().try(Joi.number().integer(), Joi.string()).required(),
  firstName: Joi.string().required(),
  lastName: Joi.string().required(),
  documentType: Joi.string().valid('CC', 'CE', 'Pasaporte').required(),
  documentNumber: Joi.string().required(),
  birthYear: Joi.number().integer().min(1940).max(new Date().getFullYear()).required(),
  gender: Joi.string().valid('Masculino', 'Femenino', 'Otro').required(),
  maritalStatus: Joi.string().valid('Soltero(a)', 'Casado(a)', 'Unión libre', 'Separado(a)', 'Divorciado(a)', 'Viudo(a)').required(),
  educationLevel: Joi.string().allow('').optional(),
  department: Joi.string().allow('').optional(),
  position: Joi.string().allow('').optional(), 
  contractType: Joi.string().allow('').optional(),
  employmentType: Joi.string().allow('').optional(),
  tenureMonths: Joi.number().integer().min(0).optional(),
  salaryRange: Joi.string().allow('').optional(),
  workHoursPerDay: Joi.number().integer().min(1).max(24).required(),
  workDaysPerWeek: Joi.number().integer().min(1).max(7).required(),
  formType: Joi.string().valid('A', 'B').required(),
  phone: Joi.string().allow('').optional(),
  // Idioma en que esta persona responde la batería (ver participantLanguage()
  // en utils/questionnaire-data.js). Ausente = español.
  language: Joi.string().valid('es', 'en').optional()
});

// Create participant
router.post('/', auth, authorize('admin', 'evaluator'), async (req, res) => {
  try {
    const { error } = createParticipantSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.details[0].message });

    const { evaluationId, ...participantData } = req.body;

    // Check if evaluation exists and belongs to evaluator's companies
    const companyIds = await getOwnedCompanyIds(req.user.userId);
    const evaluation = await db('evaluations')
      .where('id', evaluationId)
      .whereIn('company_id', companyIds)
      .first();

    if (!evaluation) {
      return res.status(404).json({ error: 'Evaluación no encontrada' });
    }

    // Create unique email from document (temporary solution)
    const email = `${participantData.documentType}_${participantData.documentNumber}@temp.com`.toLowerCase();

    // Check if participant already exists by email in the evaluation's company
    const existingParticipant = await db('participants')
      .where('email', email)
      .where('company_id', evaluation.company_id)
      .first();

    let participant;
    
    if (existingParticipant) {
      participant = existingParticipant;
      // La persona ya existía (otra evaluación de la misma empresa): si el
      // evaluador eligió un idioma ahora, ese manda.
      if (participantData.language === 'en' || participantData.language === 'es') {
        let demo = {};
        try {
          demo = typeof participant.demographic_data === 'string'
            ? JSON.parse(participant.demographic_data)
            : { ...(participant.demographic_data || {}) };
        } catch (e) {
          demo = {};
        }
        if (demo.language !== participantData.language) {
          demo.language = participantData.language;
          [participant] = await db('participants')
            .where('id', participant.id)
            .where('company_id', evaluation.company_id)
            .update({ demographic_data: JSON.stringify(demo), updated_at: new Date() })
            .returning('*');
        }
      }
    } else {
      // Create new participant
      const demographicData = {
        firstName: participantData.firstName,
        lastName: participantData.lastName,
        documentType: participantData.documentType,
        documentNumber: participantData.documentNumber,
        birthYear: participantData.birthYear,
        gender: participantData.gender,
        maritalStatus: participantData.maritalStatus,
        educationLevel: participantData.educationLevel,
        department: participantData.department,
        position: participantData.position,
        contractType: participantData.contractType,
        employmentType: participantData.employmentType,
        tenureMonths: participantData.tenureMonths,
        salaryRange: participantData.salaryRange,
        workHoursPerDay: participantData.workHoursPerDay,
        workDaysPerWeek: participantData.workDaysPerWeek,
        formType: participantData.formType,
        phone: participantData.phone || '',
        language: participantData.language === 'en' ? 'en' : 'es'
      };

      [participant] = await db('participants')
        .insert({
          company_id: evaluation.company_id,
          email: email,
          demographic_data: JSON.stringify(demographicData),
          active: true
        })
        .returning('*');
    }

    // Check if participant is already assigned to this evaluation
    const existingAssignment = await db('participant_evaluations')
      .where('evaluation_id', evaluationId)
      .where('participant_id', participant.id)
      .first();

    if (existingAssignment) {
      const existingDemo = typeof participant.demographic_data === 'string'
        ? JSON.parse(participant.demographic_data)
        : (participant.demographic_data || {});
      const fullName = `${existingDemo.firstName || ''} ${existingDemo.lastName || ''}`.trim() || participant.email;
      return res.status(409).json({
        error: `${fullName} (${existingDemo.documentType || ''} ${existingDemo.documentNumber || ''}) ya está asignado a esta evaluación`,
        code: 'PARTICIPANT_ALREADY_ASSIGNED',
        existingParticipant: {
          id: participant.id,
          firstName: existingDemo.firstName || '',
          lastName: existingDemo.lastName || '',
          documentType: existingDemo.documentType || '',
          documentNumber: existingDemo.documentNumber || '',
          email: participant.email,
          evaluationId: evaluationId
        }
      });
    }

    // Generate unique access token
    const crypto = require('crypto');
    const accessToken = crypto.randomBytes(32).toString('hex');
    const tokenExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    // Assign participant to evaluation
    await db('participant_evaluations')
      .insert({
        evaluation_id: evaluationId,
        participant_id: participant.id,
        status: 'assigned',
        assigned_at: new Date(),
        access_token: accessToken,
        token_expires_at: tokenExpiresAt
      });

    // Log creation
    await db('audit_logs').insert({
      user_id: req.user.userId,
      action: 'assign_participant',
      table_name: 'participant_evaluations',
      record_id: participant.id,
      new_values: {
        evaluationId,
        name: `${participantData.firstName} ${participantData.lastName}`,
        document: `${participantData.documentType}-${participantData.documentNumber}`
      }
    });

    const demographicData = typeof participant.demographic_data === 'string' 
      ? JSON.parse(participant.demographic_data) 
      : (participant.demographic_data || {});

    res.status(201).json({
      id: participant.id,
      email: participant.email,
      firstName: demographicData.firstName || participantData.firstName,
      lastName: demographicData.lastName || participantData.lastName,
      documentType: demographicData.documentType || participantData.documentType,
      documentNumber: demographicData.documentNumber || participantData.documentNumber,
      department: demographicData.department || participantData.department,
      position: demographicData.position || participantData.position,
      formType: demographicData.formType || participantData.formType,
      language: demographicData.language === 'en' ? 'en' : 'es',
      evaluationId: evaluationId,
      status: 'assigned',
      completionPercentage: 0,
      createdAt: participant.created_at,
      accessToken: accessToken,
      evaluationUrl: `${getBaseUrl(req)}/participant/evaluation/${accessToken}`
    });

  } catch (error) {
    console.error('Create participant error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

/**
 * Filtro de estado del listado. "No autorizó" (`declined`) es un estado aparte:
 * rechazó el consentimiento y no completó la batería. Antes caía dentro de
 * "Pendiente" (su PE sigue en 'assigned') y el evaluador no distinguía a quién
 * le falta responder de quién ya dijo que no (VATCO, nov-2026: 98 pendientes,
 * 4 de ellos no autorizaron). Aceptar y rechazar se excluyen entre sí
 * (participant-access.js), así que `consent_declined_at` basta.
 * Debe coincidir con `estadoVisible()` de evaluator/participants.tsx.
 */
function aplicarFiltroEstado(q, status) {
  if (!status) return q;
  if (status === 'declined') {
    return q.whereNotNull('pe.consent_declined_at').whereNot('pe.status', 'completed');
  }
  if (status === 'completed') return q.where('pe.status', 'completed');
  return q.where('pe.status', status).whereNull('pe.consent_declined_at');
}

// Get all participants for company
router.get('/', auth, async (req, res) => {
  try {
    const { status, evaluationId } = req.query;
    const { page, limit, offset } = parsePagination(req.query, 50, 200);

    const companyIds = await getOwnedCompanyIds(req.user.userId);
    const superAdmin = isSuperAdmin(req.user);

    // Determinar el tipo de JOIN basado en los filtros
    const joinType = (status || evaluationId) ? 'join' : 'leftJoin';

    let query = db('participants')
      [joinType]('participant_evaluations as pe', 'participants.id', 'pe.participant_id')
      [joinType]('evaluations', 'pe.evaluation_id', 'evaluations.id')
      .leftJoin('companies', 'participants.company_id', 'companies.id')
      .whereIn('participants.company_id', companyIds)
      // El desempate por id no es cosmetico: created_at NO es unico —una
      // importacion de Excel inserta cientos de participantes con el mismo
      // timestamp (en shaddai, ~700 filas comparten uno solo)— y ante empates
      // Postgres no garantiza un orden estable entre consultas. El frontend
      // pide las paginas en paralelo, asi que sin desempate se solapan: se
      // repetian 124 participantes y otros 124 no aparecian nunca.
      .orderBy('participants.created_at', 'desc')
      .orderBy('participants.id', 'desc');

    query = aplicarFiltroEstado(query, status);

    if (evaluationId) {
      query = query.where('pe.evaluation_id', evaluationId);
    }

    const participants = await query
      .limit(limit)
      .offset(offset)
      .select(
        'participants.*',
        'evaluations.name as evaluation_name',
        'evaluations.id as evaluation_id',
        'evaluations.paid as evaluation_paid',
        'pe.paid_at as pe_paid_at',
        'pe.status as evaluation_status',
        'pe.assigned_at',
        'pe.completed_at',
        'pe.access_token',
        'pe.whatsapp_sent_at',
        // Consentimiento informado: el evaluador necesita distinguir "rechazó"
        // de "nunca abrió el link" para no perseguir a quien ya dijo que no.
        'pe.consent_accepted_at',
        'pe.consent_declined_at',
        // Socialización en video (instancias con SOCIALIZATION_VIDEO): cuándo la
        // vio completa. Es el registro que la empresa pide de la socialización.
        'pe.socialization_completed_at',
        'companies.name as company_name'
      );

    // Get total count usando el mismo tipo de JOIN
    let countQuery = db('participants')
      [joinType]('participant_evaluations as pe', 'participants.id', 'pe.participant_id')
      [joinType]('evaluations', 'pe.evaluation_id', 'evaluations.id')
      .whereIn('participants.company_id', companyIds)
      .count('* as count');
    
    countQuery = aplicarFiltroEstado(countQuery, status);

    if (evaluationId) {
      countQuery = countQuery.where('pe.evaluation_id', evaluationId);
    }

    const [{ count }] = await countQuery;

    // Calcular progreso real para cada participante
    const participantsWithProgress = await Promise.all(participants.map(async (p) => {
      let demographicData = {};
      try {
        demographicData = typeof p.demographic_data === 'string' 
          ? JSON.parse(p.demographic_data) 
          : (p.demographic_data || {});
      } catch (e) {
        demographicData = {};
      }

      // Calcular progreso real basado en cuestionarios completados
      let completionPercentage = 0;
      let tiempos = calcularTiempos({}, []);

      if (p.evaluation_id) {
        // Obtener el participant_evaluation_id
        const participantEvaluation = await db('participant_evaluations')
          .where({
            participant_id: p.id,
            evaluation_id: p.evaluation_id
          })
          .first();

        if (participantEvaluation) {
          // Obtener respuestas completadas
          const responses = await db('responses')
            .where('participant_evaluation_id', participantEvaluation.id)
            .select('questionnaire_type', 'created_at', 'completed_at');
          tiempos = calcularTiempos(
            { consentAcceptedAt: p.consent_accepted_at, completedAt: p.completed_at },
            responses
          );

          const formType = demographicData.formType || 'A';
          const requiredTypes = formType === 'A'
            ? ['intralaboral_a', 'extralaboral', 'estres']
            : ['intralaboral_b', 'extralaboral', 'estres'];

          const completedTypes = responses.map(r => r.questionnaire_type);
          const completedRequired = requiredTypes.filter(t => completedTypes.includes(t)).length;
          completionPercentage = Math.round((completedRequired / requiredTypes.length) * 100);
        }
      }

      return {
        id: p.id,
        email: p.email,
        firstName: demographicData.firstName || 'N/A',
        lastName: demographicData.lastName || 'N/A',
        documentType: demographicData.documentType || 'N/A',
        documentNumber: demographicData.documentNumber || 'N/A',
        birthYear: demographicData.birthYear || 0,
        gender: demographicData.gender || 'N/A',
        maritalStatus: demographicData.maritalStatus || 'N/A',
        educationLevel: demographicData.educationLevel || 'N/A',
        department: demographicData.department || 'N/A',
        position: demographicData.position || 'N/A',
        contractType: demographicData.contractType || 'N/A',
        employmentType: demographicData.employmentType || 'N/A',
        tenureMonths: demographicData.tenureMonths || 0,
        salaryRange: demographicData.salaryRange || 'N/A',
        workHoursPerDay: demographicData.workHoursPerDay || 8,
        workDaysPerWeek: demographicData.workDaysPerWeek || 5,
        formType: demographicData.formType || 'A',
        language: demographicData.language === 'en' ? 'en' : 'es',
        phone: demographicData.phone || '',
        evaluationId: p.evaluation_id,
        evaluationName: p.evaluation_name,
        // En instancias sin cobro por evaluacion todo cuenta como habilitado:
        // asi las guardas del frontend (exportar, descargar) dejan de aplicar
        // sin duplicar la regla alla.
        // Liberada por prueba (Wompi, pe.paid_at) o por evaluacion (admin).
        evaluationPaid: (!REQUIRE_PAID_EVALUATION || superAdmin) ? true : (!!p.evaluation_paid || !!p.pe_paid_at),
        paidAt: p.pe_paid_at || null,
        companyName: p.company_name || '',
        status: p.evaluation_status || 'pending',
        completionPercentage: completionPercentage,
        startedAt: p.assigned_at,
        completedAt: p.completed_at,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        accessToken: p.access_token,
        whatsappSentAt: p.whatsapp_sent_at || null,
        consentAcceptedAt: p.consent_accepted_at || null,
        consentDeclinedAt: p.consent_declined_at || null,
        socializationCompletedAt: p.socialization_completed_at || null,
        // Tiempos de la batería (utils/battery-timing.js); null si no se pueden
        // medir (carga por foto/Excel, o batería sin terminar).
        tiempos,
        evaluationUrl: p.access_token ? `${getBaseUrl(req)}/participant/evaluation/${p.access_token}` : null
      };
    }));

    res.json({
      participants: participantsWithProgress,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: parseInt(count),
        pages: Math.ceil(count / limit)
      }
    });

  } catch (error) {
    console.error('Get participants error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Get participants for an evaluation
router.get('/evaluation/:evaluationId', auth, async (req, res) => {
  try {
    const { evaluationId } = req.params;
    if (!isValidId(evaluationId)) {
      return res.status(400).json({ error: 'ID de evaluación inválido' });
    }
    const { status } = req.query;
    const { page, limit, offset } = parsePagination(req.query, 1000, 1000);

    // Check if evaluation belongs to evaluator's companies
    const companyIds = await getOwnedCompanyIds(req.user.userId);
    const evaluation = await db('evaluations')
      .where('id', evaluationId)
      .whereIn('company_id', companyIds)
      .first();

    if (!evaluation) {
      return res.status(404).json({ error: 'Evaluación no encontrada' });
    }

    let query = db('participants')
      .join('participant_evaluations', 'participants.id', 'participant_evaluations.participant_id')
      .where('participant_evaluations.evaluation_id', evaluationId)
      // Mismo desempate que en GET /: created_at empata masivamente tras una
      // importacion de Excel. Aqui todavia no se nota porque el limite es 1000
      // y suele caber en una sola pagina, pero el defecto es identico.
      .orderBy('participants.created_at', 'desc')
      .orderBy('participants.id', 'desc');

    if (status) {
      query = query.where('status', status);
    }

    const participants = await query
      .limit(limit)
      .offset(offset)
      .select('participants.*', 'participant_evaluations.status', 'participant_evaluations.assigned_at', 'participant_evaluations.completed_at', 'participant_evaluations.access_token', 'participant_evaluations.id as pe_id',
        // Estado de pago: la pantalla de Resultados exporta desde aquí y tiene
        // que respetar el mismo candado que la exportación de participantes y
        // que los informes. Sin este dato, exportar sería la puerta de atrás.
        'participant_evaluations.paid_at as pe_paid_at');

    // Get completed questionnaires and results for each participant
    const participantIds = participants.map(p => p.pe_id);
    
    const responses = await db('responses')
      .whereIn('participant_evaluation_id', participantIds)
      .select('participant_evaluation_id', 'questionnaire_type', 'completed_at');

    const results = await db('results')
      .whereIn('participant_evaluation_id', participantIds)
      .select('participant_evaluation_id', 'questionnaire_type', 'results');

    // Group responses and results by participant_evaluation_id
    const responsesByParticipant = {};
    const resultsByParticipant = {};
    const overallRiskByParticipant = {};
    const resultRowsByParticipant = {};
    // ?detail=1 lo pide solo la exportación de Resultados: el nivel de cada
    // dimensión por persona engorda la respuesta y la lista no lo muestra.
    const withDetail = req.query.detail === '1';

    responses.forEach(response => {
      if (!responsesByParticipant[response.participant_evaluation_id]) {
        responsesByParticipant[response.participant_evaluation_id] = [];
      }
      responsesByParticipant[response.participant_evaluation_id].push(response.questionnaire_type);
    });

    results.forEach(result => {
      if (!resultsByParticipant[result.participant_evaluation_id]) {
        resultsByParticipant[result.participant_evaluation_id] = [];
      }
      resultsByParticipant[result.participant_evaluation_id].push(result.questionnaire_type);
      (resultRowsByParticipant[result.participant_evaluation_id] ||= []).push(result);

      // Extract overall risk level from intralaboral results (puntaje_total)
      try {
        const parsed = typeof result.results === 'string' ? JSON.parse(result.results) : (result.results || []);
        for (const dim of parsed) {
          if (dim.dimension && dim.dimension.startsWith('puntaje_total_intralaboral')) {
            overallRiskByParticipant[result.participant_evaluation_id] = dim.riskLevel;
          }
        }
      } catch (e) {}
    });

    // Get total count
    const totalQuery = db('participants')
      .join('participant_evaluations', 'participants.id', 'participant_evaluations.participant_id')
      .where('participant_evaluations.evaluation_id', evaluationId)
      .count('* as count');
    
    if (status) {
      totalQuery.where('participant_evaluations.status', status);
    }

    const [{ count }] = await totalQuery;

    res.json({
      participants: participants.map(p => {
        // Parse demographic data
        let demographicData = {};
        try {
          demographicData = typeof p.demographic_data === 'string'
            ? JSON.parse(p.demographic_data)
            : (p.demographic_data || {});
        } catch (e) {
          demographicData = {};
        }

        const completedQuestionnaires = responsesByParticipant[p.pe_id] || [];
        const hasResults = Boolean(resultsByParticipant[p.pe_id] && resultsByParticipant[p.pe_id].length > 0);
        // Mismo criterio que evaluationPaid: el nivel por cuestionario y por
        // dimensión es el contenido del informe individual (bloqueado sin pago),
        // así que el servidor no lo entrega para una prueba sin pagar. Filtrarlo
        // solo en la pantalla dejaba el candado en el navegador.
        const pagada = (!REQUIRE_PAID_EVALUATION || isSuperAdmin(req.user)) ? true : (!!evaluation.paid || !!p.pe_paid_at);
        const risk = pagada ? extractRisk(resultRowsByParticipant[p.pe_id] || [], demographicData.formType || null) : null;

        return {
          id: p.id,
          participant_evaluation_id: p.pe_id,
          email: `${demographicData.documentType || ''}_${demographicData.documentNumber || ''}@temp.com`.toLowerCase(),
          firstName: demographicData.firstName || 'N/A',
          lastName: demographicData.lastName || 'N/A',
          documentType: demographicData.documentType || 'N/A',
          documentNumber: demographicData.documentNumber || 'N/A',
          department: demographicData.department || 'N/A',
          position: demographicData.position || 'N/A',
          formType: demographicData.formType || 'A',
          language: demographicData.language === 'en' ? 'en' : 'es',
          status: p.status || 'assigned',
          completed_questionnaires: completedQuestionnaires,
          hasResults: hasResults,
          overall_risk_level: overallRiskByParticipant[p.pe_id] || null,
          riskTotals: risk ? risk.totals : null,
          riskTotalScores: risk ? risk.totalScores : null,
          ...(withDetail && risk ? { riskDetail: risk.detail, riskScores: risk.scores } : {}),
          completionPercentage: 0,
          // Misma semántica que en GET /: pagada por prueba (pe.paid_at) o
          // evaluación liberada a mano por el admin (evaluations.paid).
          evaluationPaid: pagada,
          paidAt: p.pe_paid_at || null,
          startedAt: p.assigned_at,
          completedAt: p.completed_at,
          completed_at: p.completed_at,
          createdAt: p.created_at,
          accessToken: p.access_token,
          evaluationUrl: p.access_token ? `${getBaseUrl(req)}/participant/evaluation/${p.access_token}` : null
        };
      }),
      ...(withDetail ? { riskDetailColumns: riskDetailColumns() } : {}),
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: parseInt(count),
        pages: Math.ceil(count / limit)
      }
    });

  } catch (error) {
    console.error('Get participants error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ─── Excel Import ────────────────────────────────────────────────────────────

const FIELD_KEYWORDS = {
  documentType:    [/tipo.*(doc|cc|c[eé]dula)/i, /tipo documento/i],
  documentNumber:  [/n[uú]mero.*(doc|cc)/i, /n[uú]m.*doc/i, /no.*doc/i, /^c[eé]dula$/i, /^cc$/i, /^documento$/i, /^n[uú]mero$/i],
  firstName:       [/^nombres?$/i, /first.*name/i],
  lastName:        [/^apellidos?$/i, /last.*name/i],
  birthYear:       [/a[ñn]o.*nac/i, /nacimiento/i, /birth/i],
  gender:          [/^g[eé]nero$/i, /^sexo$/i, /sex$/i],
  maritalStatus:   [/estado.*civil/i, /civil/i, /marital/i],
  educationLevel:  [/nivel.*educ/i, /educac/i, /escolar/i, /estudio/i],
  department:      [/^[aá]rea$/i, /departamento/i, /department/i],
  position:        [/^cargo$/i, /^puesto$/i, /^rol$/i, /position/i],
  contractType:    [/tipo.*contrato/i, /contrato/i],
  employmentType:  [/tipo.*empleo/i, /tipo.*vinc/i, /vinculaci/i],
  tenureMonths:    [/meses/i, /antig[uü]edad/i, /tenure/i],
  salaryRange:     [/salario/i, /sueldo/i, /rango.*sal/i, /salary/i],
  workHoursPerDay: [/horas.*(d[ií]a|day)/i, /horas\/d/i],
  workDaysPerWeek: [/d[ií]as.*semana/i, /d[ií]as\/sem/i],
  // OJO: la plantilla que emite ESTE archivo escribe el header 'Forma (A/B)'.
  // Los patrones anclados (/^forma$/) no lo reconocian, colMap.formType quedaba
  // undefined y TODOS los participantes entraban como Forma A en silencio.
  formType:        [/^forma\b/i, /^formulario\b/i, /^form$/i, /tipo.*forma/i],
  phone:           [/tel[eé]fono/i, /celular/i, /m[oó]vil/i, /^tel$/i, /^phone$/i, /whatsapp/i],
};

function detectColumn(header) {
  const h = String(header).trim();
  for (const [field, patterns] of Object.entries(FIELD_KEYWORDS)) {
    if (patterns.some(p => p.test(h))) return field;
  }
  return null;
}

function normalizeGender(v) {
  const u = String(v).trim().toUpperCase();
  if (u === 'M' || /^MAS|^HOM/i.test(u)) return 'Masculino';
  if (u === 'F' || /^FEM|^MUJ/i.test(u)) return 'Femenino';
  return 'Otro';
}
function normalizeMaritalStatus(v) {
  const l = String(v).trim().toLowerCase();
  if (/cas/.test(l)) return 'Casado(a)';
  if (/uni|libre|convi/.test(l)) return 'Unión libre';
  if (/sep/.test(l)) return 'Separado(a)';
  if (/div/.test(l)) return 'Divorciado(a)';
  if (/viu/.test(l)) return 'Viudo(a)';
  return 'Soltero(a)';
}
function normalizeEducation(v) {
  const l = String(v).trim().toLowerCase();
  if (/doc/.test(l)) return 'Doctorado';
  if (/maes|master/.test(l)) return 'Maestría';
  if (/espec|posg/.test(l)) return 'Especialización';
  if (/univ|prof|licenc/.test(l)) return 'Universitario';
  if (/tecno.*log/.test(l)) return 'Tecnólogo';
  if (/tecn/.test(l)) return 'Técnico';
  if (/bach|secu|media/.test(l)) return 'Bachiller';
  if (/prim/.test(l)) return 'Primaria';
  return String(v).trim() || 'Bachiller';
}
// La planilla suele traer la FECHA de nacimiento, no el ano. XLSX la entrega como
// serial (36551 = 26/01/2000) y un parseInt directo la guardaba tal cual: el ano
// de nacimiento de toda la planilla quedaba en cinco digitos.
function normalizeBirthYear(v) {
  if (v instanceof Date && !isNaN(v)) return v.getUTCFullYear();
  const s = String(v ?? '').trim();
  if (!s) return 1990;
  const n = Number(s);
  if (Number.isFinite(n)) {
    if (n >= 1900 && n <= 2100) return Math.trunc(n);
    if (n > 0 && n < 100000) {
      const d = XLSX.SSF.parse_date_code(n);
      if (d && d.y >= 1900 && d.y <= 2100) return d.y;
    }
    return 1990;
  }
  const m = s.match(/(1[89]\d{2}|20\d{2})/);
  return m ? parseInt(m[1]) : 1990;
}
function normalizeContract(v) {
  const l = String(v).trim().toLowerCase();
  if (/indef/.test(l)) return 'Indefinido';
  if (/fijo/.test(l)) return 'Fijo';
  if (/prest|servic|honor/.test(l)) return 'Prestación de servicios';
  if (/aprendiz|sena|pasant/.test(l)) return 'Aprendizaje';
  return 'Otro';
}

router.get('/import-excel/template', (req, res) => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Tipo Documento','Número Documento','Nombres','Apellidos','Año Nacimiento','Género','Estado Civil','Nivel Educativo','Área/Departamento','Cargo','Tipo Contrato','Tipo Empleo','Meses en Cargo','Rango Salarial','Horas/Día','Días/Semana','Forma (A/B)','Teléfono/Celular'],
    ['CC','10234567','Juan','Pérez García','1990','Masculino','Soltero(a)','Universitario','Administración','Coordinador','Indefinido','Tiempo completo','24','3-Entre 2 y 3 SM','8','5','A','3001234567'],
    ['CC','98765432','María','López Torres','1985','Femenino','Casado(a)','Técnico','Operaciones','Auxiliar','Fijo','Tiempo completo','12','2-Entre 1 y 2 SM','8','5','B','3109876543'],
  ]);
  ws['!cols'] = Array(18).fill({ wch: 20 });
  XLSX.utils.book_append_sheet(wb, ws, 'Participantes');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', 'attachment; filename="plantilla_participantes.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});

router.post('/import-excel', auth, authorize('admin', 'evaluator'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No se recibió archivo' });
    const { evaluationId } = req.body;
    if (!evaluationId) return res.status(400).json({ error: 'evaluationId es requerido' });

    const companyIds = await getOwnedCompanyIds(req.user.userId);
    const evaluation = await db('evaluations')
      .where('id', evaluationId)
      .whereIn('company_id', companyIds)
      .first();
    if (!evaluation) return res.status(404).json({ error: 'Evaluación no encontrada' });

    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    if (rows.length < 2) return res.status(400).json({ error: 'El archivo no tiene datos' });

    // Map headers to fields
    const headers = rows[0];
    const colMap = {};
    headers.forEach((h, i) => {
      const field = detectColumn(h);
      if (field && !(field in colMap)) colMap[field] = i;
    });

    if (!colMap.documentNumber) {
      return res.status(400).json({ error: 'No se encontró columna de número de documento. Revisa la plantilla.' });
    }

    const results = { created: 0, skipped: 0, errors: [] };

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const docNum = String(row[colMap.documentNumber] ?? '').trim();
      if (!docNum) continue;

      try {
        const docType = colMap.documentType !== undefined
          ? (() => { const v = String(row[colMap.documentType]).trim().toUpperCase(); return v.includes('EX') || v === 'CE' ? 'CE' : v.includes('PAS') ? 'Pasaporte' : 'CC'; })()
          : 'CC';
        const firstName   = colMap.firstName   !== undefined ? String(row[colMap.firstName]).trim()   : 'Sin nombre';
        const lastName    = colMap.lastName    !== undefined ? String(row[colMap.lastName]).trim()    : 'Sin apellido';
        const birthYear   = colMap.birthYear   !== undefined ? normalizeBirthYear(row[colMap.birthYear])       : 1990;
        const gender      = colMap.gender      !== undefined ? normalizeGender(row[colMap.gender])   : 'Masculino';
        const maritalStatus    = colMap.maritalStatus    !== undefined ? normalizeMaritalStatus(row[colMap.maritalStatus])    : 'Soltero(a)';
        const educationLevel   = colMap.educationLevel   !== undefined ? normalizeEducation(row[colMap.educationLevel])      : 'Bachiller';
        const department       = colMap.department       !== undefined ? String(row[colMap.department]).trim()               : 'General';
        const position         = colMap.position         !== undefined ? String(row[colMap.position]).trim()                 : 'Empleado';
        const contractType     = colMap.contractType     !== undefined ? normalizeContract(row[colMap.contractType])         : 'Indefinido';
        const employmentType   = colMap.employmentType   !== undefined ? String(row[colMap.employmentType]).trim() || 'Tiempo completo' : 'Tiempo completo';
        const tenureMonths     = colMap.tenureMonths     !== undefined ? parseInt(row[colMap.tenureMonths]) || 0              : 0;
        const salaryRange      = colMap.salaryRange      !== undefined ? String(row[colMap.salaryRange]).trim()               : '';
        const workHoursPerDay  = colMap.workHoursPerDay  !== undefined ? parseInt(row[colMap.workHoursPerDay]) || 8           : 8;
        const workDaysPerWeek  = colMap.workDaysPerWeek  !== undefined ? parseInt(row[colMap.workDaysPerWeek]) || 5           : 5;
        const formType         = colMap.formType         !== undefined ? (String(row[colMap.formType]).trim().toUpperCase() === 'B' ? 'B' : 'A') : 'A';

        const email = `cc_${docNum}@temp.com`.toLowerCase();
        const phone = colMap.phone !== undefined ? String(row[colMap.phone] ?? '').trim() : '';
        const demographicData = { firstName, lastName, documentType: docType, documentNumber: docNum, birthYear, gender, maritalStatus, educationLevel, department, position, contractType, employmentType, tenureMonths, salaryRange, workHoursPerDay, workDaysPerWeek, formType, phone };

        // Upsert participant
        let participant = await db('participants').where({ company_id: evaluation.company_id, email }).first();
        if (!participant) {
          [participant] = await db('participants').insert({ company_id: evaluation.company_id, email, demographic_data: JSON.stringify(demographicData) }).returning('*');
        } else {
          await db('participants').where('id', participant.id).update({ demographic_data: JSON.stringify(demographicData), updated_at: new Date() });
        }

        // Assign to evaluation if not already assigned
        const existing = await db('participant_evaluations').where({ evaluation_id: evaluationId, participant_id: participant.id }).first();
        if (!existing) {
          const { v4: uuidv4 } = require('uuid');
          const accessToken = uuidv4();
          const tokenExpiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
          await db('participant_evaluations').insert({ evaluation_id: evaluationId, participant_id: participant.id, status: 'assigned', assigned_at: new Date(), access_token: accessToken, token_expires_at: tokenExpiresAt });
          results.created++;
        } else {
          results.skipped++;
        }
      } catch (rowErr) {
        results.errors.push({ row: r + 1, error: rowErr.message });
      }
    }

    res.json({ message: 'Importación completada', ...results });
  } catch (error) {
    console.error('Import participants excel error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────

// Get participant by ID
// Le dice al frontend si mostrar el boton de envio masivo.
// OJO: va ANTES de '/:id' o Express lo captura como si 'whatsapp-status'
// fuera el id de un participante y nunca llega aqui.
router.get('/whatsapp-status', auth, authorize('admin', 'evaluator'), (req, res) => {
  res.json({
    enabled: whatsappSender.isConfigured(),
    from: whatsappSender.WHATSAPP_FROM || null,
    loteMaximo: LOTE_MAXIMO,
    pausaEntreMensajesMs: PAUSA_ENTRE_MENSAJES_MS,
  });
});

// Le dice al frontend si esta instancia tiene verificacion facial (solo asi
// muestra el boton por participante). Se resuelve en el backend a proposito:
// con una NEXT_PUBLIC_ paralela habria dos env vars que mantener en sync y la
// UI podria mentir sobre lo que el backend realmente exige.
// OJO: va ANTES de '/:id', mismo motivo que whatsapp-status.
router.get('/face-verification-status', auth, authorize('admin', 'evaluator'), (req, res) => {
  const { isFaceVerificationEnabled, isRekognitionAvailable } = require('../utils/rekognition');
  res.json({
    enabled: isFaceVerificationEnabled(),
    available: isFaceVerificationEnabled() && isRekognitionAvailable()
  });
});

router.get('/:id', auth, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(400).json({ error: 'ID inválido' });
    }

    const ownedIds = await getOwnedCompanyIds(req.user.userId);
    const participant = await db('participants')
      .leftJoin('participant_evaluations as pe', 'participants.id', 'pe.participant_id')
      .leftJoin('evaluations', 'pe.evaluation_id', 'evaluations.id')
      .where('participants.id', id)
      .whereIn('participants.company_id', ownedIds)
      .select('participants.*', 'evaluations.name as evaluation_name', 'pe.evaluation_id', 'pe.status as evaluation_status', 'pe.assigned_at', 'pe.completed_at')
      .first();

    if (!participant) {
      return res.status(404).json({ error: 'Participante no encontrado' });
    }

    // Parse demographic data
    let demographicData = {};
    try {
      demographicData = typeof participant.demographic_data === 'string'
        ? JSON.parse(participant.demographic_data)
        : (participant.demographic_data || {});
    } catch (e) {
      demographicData = {};
    }

    res.json({
      id: participant.id,
      evaluationId: participant.evaluation_id,
      evaluationName: participant.evaluation_name,
      firstName: demographicData.firstName || 'N/A',
      lastName: demographicData.lastName || 'N/A',
      documentType: demographicData.documentType || 'N/A',
      documentNumber: demographicData.documentNumber || 'N/A',
      birthYear: demographicData.birthYear || 0,
      gender: demographicData.gender || 'N/A',
      maritalStatus: demographicData.maritalStatus || 'N/A',
      educationLevel: demographicData.educationLevel || 'N/A',
      department: demographicData.department || 'N/A',
      position: demographicData.position || 'N/A',
      contractType: demographicData.contractType || 'N/A',
      employmentType: demographicData.employmentType || 'N/A',
      tenureMonths: demographicData.tenureMonths || 0,
      salaryRange: demographicData.salaryRange || 'N/A',
      workHoursPerDay: demographicData.workHoursPerDay || 8,
      workDaysPerWeek: demographicData.workDaysPerWeek || 5,
      formType: demographicData.formType || 'A',
      language: demographicData.language === 'en' ? 'en' : 'es',
      status: participant.evaluation_status || 'assigned',
      completionPercentage: 0,
      startedAt: participant.assigned_at,
      completedAt: participant.completed_at,
      createdAt: participant.created_at,
      updatedAt: participant.updated_at
    });

  } catch (error) {
    console.error('Get participant error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Update participant
router.put('/:id', auth, authorize('admin', 'evaluator'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(400).json({ error: 'ID inválido' });
    }

    // Check if participant exists and belongs to evaluator's companies
    const ownedIds = await getOwnedCompanyIds(req.user.userId);
    const existingParticipant = await db('participants')
      .where('participants.id', id)
      .whereIn('participants.company_id', ownedIds)
      .select('participants.*')
      .first();

    if (!existingParticipant) {
      return res.status(404).json({ error: 'Participante no encontrado' });
    }

    // Parse existing demographic data
    let demographicData = {};
    try {
      demographicData = typeof existingParticipant.demographic_data === 'string'
        ? JSON.parse(existingParticipant.demographic_data)
        : (existingParticipant.demographic_data || {});
    } catch (e) {
      demographicData = {};
    }

    // Update demographic data with new values
    const allowedFields = [
      'firstName', 'lastName', 'department', 'position', 'contractType',
      'employmentType', 'tenureMonths', 'salaryRange', 'workHoursPerDay',
      'workDaysPerWeek', 'formType', 'gender', 'maritalStatus', 'educationLevel',
      // El modal de edición siempre manda el celular, pero sin esta entrada el
      // backend lo descartaba en silencio y respondía 200: la pantalla decía
      // "actualizado" y el número seguía igual (reportado por Shaddai, 2026-11-13).
      'phone',
      // Idioma en que responde la batería ('es' | 'en'), se valida abajo.
      'language'
    ];

    let hasChanges = false;
    allowedFields.forEach(field => {
      if (req.body[field] !== undefined) {
        demographicData[field] = req.body[field];
        hasChanges = true;
      }
    });

    if (!hasChanges) {
      return res.status(400).json({ error: 'No hay datos para actualizar' });
    }

    // Solo se valida lo que viene en ESTE request: lo ya guardado no debe
    // bloquear la edición de otros campos.
    if (req.body.language !== undefined) {
      demographicData.language = req.body.language === 'en' ? 'en' : 'es';
    }
    if (req.body.phone !== undefined) {
      const rawPhone = req.body.phone;
      if (rawPhone !== null && typeof rawPhone !== 'string' && typeof rawPhone !== 'number') {
        return res.status(400).json({ error: 'Celular inválido' });
      }
      demographicData.phone = rawPhone === null ? '' : String(rawPhone).trim();
    }

    const [participant] = await db('participants')
      .where('id', id)
      .whereIn('company_id', ownedIds)
      .update({
        demographic_data: JSON.stringify(demographicData),
        updated_at: new Date()
      })
      .returning('*');

    // Log update
    await db('audit_logs').insert({
      user_id: req.user.userId,
      action: 'update_participant',
      table_name: 'participants',
      record_id: id,
      new_values: { updatedFields: Object.keys(req.body) }
    });

    res.json({
      id: participant.id,
      firstName: demographicData.firstName || 'N/A',
      lastName: demographicData.lastName || 'N/A',
      department: demographicData.department || 'N/A',
      position: demographicData.position || 'N/A',
      formType: demographicData.formType || 'A',
      language: demographicData.language === 'en' ? 'en' : 'es',
      updatedAt: participant.updated_at
    });

  } catch (error) {
    console.error('Update participant error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Delete participant
router.delete('/:id', auth, authorize('admin', 'evaluator'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(400).json({ error: 'ID inválido' });
    }

    // Admins can delete any participant; evaluators only their own companies'.
    const query = db('participants')
      .leftJoin('participant_evaluations as pe', 'participants.id', 'pe.participant_id')
      .where('participants.id', id)
      .select('participants.*', 'pe.evaluation_id', 'pe.status as evaluation_status');

    if (req.user.role !== 'admin') {
      const ownedIds = await getOwnedCompanyIds(req.user.userId);
      query.whereIn('participants.company_id', ownedIds);
    }

    const participant = await query.first();

    if (!participant) {
      return res.status(404).json({ error: 'Participante no encontrado' });
    }

    // Parse demographic data for logging
    let demographicData = {};
    try {
      demographicData = typeof participant.demographic_data === 'string'
        ? JSON.parse(participant.demographic_data)
        : (participant.demographic_data || {});
    } catch (e) {
      demographicData = {};
    }

    // Con ?evaluationId solo se quita a la persona de ESA evaluación. Cada fila
    // de /evaluator/participants es (persona, evaluación), pero el borrado se
    // llevaba a la persona entera: Petroworks (dic-2026) quitó un duplicado de
    // "PW 160" y perdió las respuestas que la persona ya tenía en "PW 130".
    const evaluacionDeLaFila = req.query.evaluationId;
    if (evaluacionDeLaFila !== undefined) {
      if (!isValidId(evaluacionDeLaFila)) {
        return res.status(400).json({ error: 'evaluationId inválido' });
      }
      let peQuery = db('participant_evaluations as pe')
        .join('evaluations as e', 'e.id', 'pe.evaluation_id')
        .where('pe.participant_id', id)
        .where('pe.evaluation_id', evaluacionDeLaFila)
        .select('pe.id');
      if (req.user.role !== 'admin') {
        peQuery = peQuery.whereIn('e.company_id', await getOwnedCompanyIds(req.user.userId));
      }
      const pe = await peQuery.first();
      if (!pe) {
        return res.status(404).json({ error: 'Esta persona no está en esa evaluación' });
      }

      let quedaSinEvaluaciones = false;
      await db.transaction(async (trx) => {
        await trx('responses').where('participant_evaluation_id', pe.id).del();
        await trx('results').where('participant_evaluation_id', pe.id).del();
        await trx('participant_evaluations').where('id', pe.id).del();
        const otras = await trx('participant_evaluations').where('participant_id', id).count('id as n').first();
        if (Number(otras.n) === 0) {
          await trx('participants').where('id', id).del();
          quedaSinEvaluaciones = true;
        }
      });

      try {
        await db('audit_logs').insert({
          user_id: req.user.userId,
          action: 'remove_participant_from_evaluation',
          table_name: 'participant_evaluations',
          record_id: pe.id,
          old_values: {
            participantId: Number(id),
            name: `${demographicData.firstName || 'N/A'} ${demographicData.lastName || 'N/A'}`,
            evaluationId: Number(evaluacionDeLaFila),
            participantDeleted: quedaSinEvaluaciones,
          }
        });
      } catch (auditError) {
        console.error('Audit log (remove_participant_from_evaluation) failed:', auditError);
      }

      return res.json({ message: 'Participante quitado de la evaluación', participantDeleted: quedaSinEvaluaciones });
    }

    await db.transaction(async (trx) => {
      // Delete responses first (using participant_evaluation_id)
      await trx('responses')
        .whereIn('participant_evaluation_id', 
          trx('participant_evaluations')
            .select('id')
            .where('participant_id', id)
        ).del();
      
      // Delete results (using participant_evaluation_id)
      await trx('results')
        .whereIn('participant_evaluation_id', 
          trx('participant_evaluations')
            .select('id')
            .where('participant_id', id)
        ).del();
        
      // Delete participant_evaluations
      await trx('participant_evaluations').where('participant_id', id).del();
      
      // Delete participant
      await trx('participants').where('id', id).del();
    });

    // Log deletion (best-effort: la operación principal ya se commiteó,
    // un fallo del audit_log no debe propagar un 500 al usuario)
    try {
      await db('audit_logs').insert({
        user_id: req.user.userId,
        action: 'delete_participant',
        table_name: 'participants',
        record_id: id,
        old_values: {
          name: `${demographicData.firstName || 'N/A'} ${demographicData.lastName || 'N/A'}`,
          evaluationId: participant.evaluation_id
        }
      });
    } catch (auditError) {
      console.error('Audit log (delete_participant) failed:', auditError);
    }

    res.json({ message: 'Participante eliminado exitosamente' });

  } catch (error) {
    console.error('Delete participant error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Generate access token for existing participant
router.post('/:id/generate-token', auth, authorize('admin', 'evaluator'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(400).json({ error: 'ID inválido' });
    }

    // Check if participant exists and belongs to evaluator's companies
    const ownedIds = await getOwnedCompanyIds(req.user.userId);
    const participant = await db('participants')
      .join('participant_evaluations as pe', 'participants.id', 'pe.participant_id')
      .join('evaluations', 'pe.evaluation_id', 'evaluations.id')
      .where('participants.id', id)
      .whereIn('evaluations.company_id', ownedIds)
      .select('participants.*', 'pe.id as pe_id', 'pe.access_token', 'pe.token_expires_at')
      .first();

    if (!participant) {
      return res.status(404).json({ error: 'Participante no encontrado' });
    }

    let accessToken = participant.access_token;
    // Al reusar un token existente, devolver su expiración real (no una recalculada)
    let tokenExpiresAt = participant.token_expires_at;

    // Vencido: se corre la fecha en vez de generar otro token (el enlace que
    // ya se había compartido sigue sirviendo). Antes se devolvía el token
    // vencido y el evaluador copiaba un enlace muerto.
    if (accessToken && (!tokenExpiresAt || new Date(tokenExpiresAt) < new Date())) {
      tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
      await db('participant_evaluations').where('id', participant.pe_id).update({ token_expires_at: tokenExpiresAt });
    }

    // Generate new token if none exists
    if (!accessToken) {
      const crypto = require('crypto');
      accessToken = crypto.randomBytes(32).toString('hex');
      tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

      // Update participant_evaluations with token
      await db('participant_evaluations')
        .where('id', participant.pe_id)
        .update({
          access_token: accessToken,
          token_expires_at: tokenExpiresAt
        });
    }

    // Log token generation
    await db('audit_logs').insert({
      user_id: req.user.userId,
      action: 'generate_token',
      table_name: 'participant_evaluations',
      record_id: participant.pe_id,
      new_values: {
        participantId: id,
        tokenGenerated: true
      }
    });

    res.json({
      success: true,
      accessToken: accessToken,
      evaluationUrl: `${getBaseUrl(req)}/participant/evaluation/${accessToken}`,
      expiresAt: tokenExpiresAt
    });

  } catch (error) {
    console.error('Generate token error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});


// ---------------------------------------------------------------------------
// Verificación facial: consulta y reinicio de la foto de referencia
// ---------------------------------------------------------------------------
// La verificación del participante es BLOQUEANTE: si su selfie no coincide con
// la referencia, no puede responder. Estos dos endpoints son la válvula de
// escape operativa — sin ellos, un falso negativo (mala luz, cámara de gama
// baja, cambio de aspecto) deja al trabajador varado y sin salida.

/** Busca el PE del participante verificando ownership del evaluador. */
async function findOwnedPe(userId, participantId) {
  const ownedIds = await getOwnedCompanyIds(userId);
  return db('participants')
    .join('participant_evaluations as pe', 'participants.id', 'pe.participant_id')
    .join('evaluations', 'pe.evaluation_id', 'evaluations.id')
    .where('participants.id', participantId)
    .whereIn('evaluations.company_id', ownedIds)
    .select('pe.id as pe_id', 'pe.face_reference_photo', 'pe.face_reference_at')
    .first();
}

// GET /:id/face → estado de la verificación facial + últimos intentos
router.get('/:id/face', auth, authorize('admin', 'evaluator'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ error: 'ID inválido' });

    const pe = await findOwnedPe(req.user.userId, id);
    if (!pe) return res.status(404).json({ error: 'Participante no encontrado' });

    const attempts = await db('face_verifications')
      .where('participant_evaluation_id', pe.pe_id)
      .orderBy('created_at', 'desc')
      .limit(10)
      .select('mode', 'verified', 'score', 'issues', 'created_at');

    res.json({
      enrolled: !!pe.face_reference_photo,
      enrolledAt: pe.face_reference_at,
      attempts
    });
  } catch (error) {
    console.error('Get face status error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// POST /:id/reset-face → borra la foto de referencia para que el participante
// se vuelva a enrolar en su próximo ingreso.
router.post('/:id/reset-face', auth, authorize('admin', 'evaluator'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ error: 'ID inválido' });

    const pe = await findOwnedPe(req.user.userId, id);
    if (!pe) return res.status(404).json({ error: 'Participante no encontrado' });

    await db('participant_evaluations')
      .where('id', pe.pe_id)
      .update({ face_reference_photo: null, face_reference_at: null });

    // La bitácora de intentos NO se borra: es el rastro de auditoría de por qué
    // hubo que reiniciar.
    res.json({
      success: true,
      message: 'Foto de referencia reiniciada. El participante se enrolará de nuevo en su próximo ingreso.'
    });
  } catch (error) {
    console.error('Reset face error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});


// ---------------------------------------------------------------------------
// Envio masivo de invitaciones por WhatsApp (Twilio)
// ---------------------------------------------------------------------------
// Se procesa por lotes desde el frontend (tope de 50 por peticion) en vez de
// mandar los 703 de una: una sola request sincrona con cientos de llamadas a
// Twilio se pasa del timeout del proxy, y por lotes el usuario ve avance real.
// Ritmo del envio masivo.
//
// LOTE_MAXIMO x PAUSA_ENTRE_MENSAJES_MS debe quedar holgadamente por debajo del
// timeout de Cloudflare (100s) o la peticion muere con 524 aunque los mensajes
// hayan salido: 25 x 2s = 50s, mas la latencia de Twilio (~0.3s c/u) = ~58s.
// Subir el lote a 50 con la misma pausa daria 100s y quedaria justo en el corte.
const LOTE_MAXIMO = Number(process.env.WHATSAPP_LOTE_MAXIMO) || 25;
const PAUSA_ENTRE_MENSAJES_MS = Number(process.env.WHATSAPP_PAUSA_MS) || 2000;

// Codigos de Twilio que significan "la cuenta o el remitente esta bloqueado":
// reintentar con los demas destinatarios solo agrava el caso ante Meta.
// Por la 315 en Meta (WHATSAPP_PROVIDER_315=meta) llegan codigos de Meta:
// 131031 cuenta bloqueada, 368 bloqueo temporal por politicas, 131048 limite
// por spam. No chocan con los de Twilio.
const ERRORES_FATALES = new Set([63112, 63113, 63024, 21408, 131031, 368, 131048]);

const dormir = (ms) => new Promise(r => setTimeout(r, ms));

router.post('/send-whatsapp', auth, authorize('admin', 'evaluator'), async (req, res) => {
  try {
    if (!whatsappSender.isConfigured()) {
      return res.status(503).json({ error: 'El envio por WhatsApp no esta habilitado en esta instancia' });
    }

    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items es requerido' });
    }
    if (items.length > LOTE_MAXIMO) {
      return res.status(400).json({ error: `Maximo ${LOTE_MAXIMO} participantes por peticion` });
    }

    const companyIds = await getOwnedCompanyIds(req.user.userId);
    const superAdmin = isSuperAdmin(req.user);

    // Se re-resuelve todo contra la BD: el telefono y el token NO se aceptan
    // del cliente, para que nadie pueda mandar mensajes a numeros arbitrarios
    // ni filtrar tokens de otra empresa.
    let query = db('participant_evaluations as pe')
      .join('participants as p', 'p.id', 'pe.participant_id')
      .join('evaluations as e', 'e.id', 'pe.evaluation_id')
      .leftJoin('companies as c', 'c.id', 'p.company_id')
      .whereIn('pe.participant_id', items.map(i => Number(i.participantId)).filter(Boolean))
      .select(
        'pe.id as pe_id', 'pe.participant_id', 'pe.evaluation_id', 'pe.access_token', 'pe.token_expires_at',
        'p.demographic_data', 'c.name as company_name',
        'e.status as evaluation_status', 'e.auto_close as evaluation_auto_close', 'e.end_date as evaluation_end_date'
      );

    // También por la empresa de la EVALUACIÓN, como generate-token y
    // findOwnedPe: así no depende de que participante y evaluación sean
    // siempre de la misma empresa.
    if (!superAdmin) query = query.whereIn('p.company_id', companyIds).whereIn('e.company_id', companyIds);

    const filas = await query;
    // La clave es (participante, evaluación): una persona puede estar en dos
    // evaluaciones y antes se tomaba cualquiera de sus filas, o sea que podía
    // salir el enlace de la otra evaluación. El frontend manda evaluationId.
    const clave = (pid, eid) => `${pid}:${eid}`;
    const porParticipanteEval = new Map(filas.map(f => [clave(Number(f.participant_id), Number(f.evaluation_id)), f]));
    const porParticipante = new Map(filas.map(f => [Number(f.participant_id), f]));

    const resultados = [];
    let fatal = null;
    for (const item of items) {
      const pid = Number(item.participantId);
      const eid = Number(item.evaluationId);
      const fila = eid ? porParticipanteEval.get(clave(pid, eid)) : porParticipante.get(pid);

      if (!fila) {
        resultados.push({ participantId: pid, ok: false, error: 'No encontrado o sin permiso' });
        continue;
      }
      // Enlace vencido: se le corre la fecha (mismo token), igual que la puerta
      // /acceso. Antes se rechazaba con "regeneralo antes de enviar", pero en
      // la UI no existe forma de regenerarlo: Alliance Risk (shaddai, nov-2026)
      // tenía 1.034 de 1.160 enlaces vencidos y el envío masivo se detenía
      // solo. Mandar la invitación es la decisión explícita del evaluador de
      // que esa persona debe poder entrar.
      if (!fila.access_token) {
        resultados.push({ participantId: pid, ok: false, error: 'Este participante no tiene enlace de acceso' });
        continue;
      }
      // Evaluación cerrada: el enlace respondería "ya cerró". Mandarlo gasta un
      // mensaje real y daña la reputación del remitente sin servir de nada.
      if (evaluationClosedReason({ status: fila.evaluation_status, auto_close: fila.evaluation_auto_close, end_date: fila.evaluation_end_date })) {
        const d = typeof fila.demographic_data === 'string' ? JSON.parse(fila.demographic_data) : (fila.demographic_data || {});
        const nombre = [d.firstName, d.lastName].filter(Boolean).join(' ') || undefined;
        resultados.push({ participantId: pid, nombre, ok: false, error: 'La evaluación está cerrada: reábrela para enviar invitaciones', omitido: true });
        continue;
      }
      if (!fila.token_expires_at || new Date(fila.token_expires_at) < new Date()) {
        const nuevaExpiracion = new Date(Date.now() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
        await db('participant_evaluations').where('id', fila.pe_id).update({ token_expires_at: nuevaExpiracion });
        fila.token_expires_at = nuevaExpiracion;
      }

      const demo = typeof fila.demographic_data === 'string'
        ? JSON.parse(fila.demographic_data)
        : (fila.demographic_data || {});

      const envio = await whatsappSender.enviarInvitacion({
        telefono: demo.phone,
        nombre: (demo.firstName || '').split(' ')[0] || demo.firstName,
        empresa: fila.company_name,
        token: fila.access_token,
      });

      // Se deja constancia del envio para poder reintentar SOLO a los que no
      // recibieron. Si falla el UPDATE no se aborta: el mensaje ya salio y
      // perderlo de vista es preferible a cortar la tanda.
      if (envio.ok) {
        try {
          await db('participant_evaluations')
            .where({ evaluation_id: fila.evaluation_id, participant_id: pid })
            .update({ whatsapp_sent_at: new Date(), whatsapp_message_sid: envio.sid || null });
        } catch (e) {
          console.error('No se pudo marcar whatsapp_sent_at para', pid, e.message);
        }
      }

      resultados.push({
        participantId: pid,
        nombre: `${demo.firstName || ''} ${demo.lastName || ''}`.trim(),
        ...envio,
      });

      // Si Meta bloqueo el remitente, se corta YA: seguir mandando contra un
      // numero restringido es lo que convierte una restriccion en un baneo.
      if (!envio.ok && ERRORES_FATALES.has(Number(envio.code))) {
        fatal = { code: envio.code, error: envio.error };
        break;
      }

      // Espaciado entre mensajes. No evita el baneo por si solo —Meta castiga
      // reportes, no velocidad— pero evita el patron de rafaga automatizada.
      if (item !== items[items.length - 1]) await dormir(PAUSA_ENTRE_MENSAJES_MS);
    }

    const enviados = resultados.filter(r => r.ok).length;
    const fallidos = resultados.filter(r => !r.ok).length;

    res.json({
      enviados,
      fallidos,
      // El frontend frena si esto viene en true.
      fatal: fatal || null,
      // Los omitidos por evaluación cerrada no tocaron WhatsApp: no cuentan
      // como señal de bloqueo del remitente (frenarían el envío sin razón).
      tasaFallo: (() => {
        const intentados = resultados.filter(r => !r.omitido);
        return intentados.length ? intentados.filter(r => !r.ok).length / intentados.length : 0;
      })(),
      resultados,
    });
  } catch (error) {
    console.error('Send whatsapp error:', error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});


module.exports = router;