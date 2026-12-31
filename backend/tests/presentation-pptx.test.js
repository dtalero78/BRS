const JSZip = require('jszip');
const templates = require('../utils/report-templates');
const { aggregateResultsByForm, getAtRiskDimensions } = require('../utils/report-data-aggregator');
const { computeCompanyRiskLevel } = require('../utils/company-risk-level');
const { buildOrganizationalPresentation, buildHeadline, rankInterventionPlan, imageSize } = require('../utils/presentation-pptx');

const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

// Resultados de una persona: todas las dimensiones en `level`, salvo las que
// se pidan en `overrides`.
function person(pe, form, level, overrides = {}) {
  const lv = (key) => overrides[key] || level;
  const intra = [];
  for (const dom of templates.DOMAIN_ORDER) {
    for (const d of templates.DOMAIN_DIMENSIONS[dom][form]) intra.push({ dimension: d, transformedScore: 30, riskLevel: lv(d) });
    intra.push({ dimension: `${dom}_total`, transformedScore: 30, riskLevel: lv(`${dom}_total`) });
  }
  const factor = form === 'A' ? 492 : 388;
  intra.push({ dimension: 'puntaje_total_intralaboral', rawScore: 130, transformedScore: Math.round((130 / factor) * 1000) / 10, riskLevel: lv('intra') });
  const extra = templates.EXTRALABORAL_DIMENSIONS.map(d => ({ dimension: d, transformedScore: 20, riskLevel: lv(d) }));
  extra.push({ dimension: 'puntaje_total_extralaboral', rawScore: 22, transformedScore: 17.7, riskLevel: lv('extra') });
  return [
    { participant_evaluation_id: pe, questionnaire_type: `intralaboral_${form.toLowerCase()}`, results: intra },
    { participant_evaluation_id: pe, questionnaire_type: 'extralaboral', results: extra },
    { participant_evaluation_id: pe, questionnaire_type: 'estres', results: [{ dimension: 'puntaje_total_estres', rawScore: 12, transformedScore: 19.6, riskLevel: lv('estres') }] },
  ];
}

function payloadFrom(allResults, extra = {}) {
  const aggResults = aggregateResultsByForm(allResults);
  return {
    evaluation: { company_name: 'Empresa de Prueba S.A.S.', name: 'Medición 2026' },
    demographics: { gender: { Femenino: 3, Masculino: 1 }, ageRanges: { '18 - 30 años': 2, '31 - 40 años': 2, '41 - 50 años': 0, 'Mayores de 51': 0 }, education: {}, total: 4 },
    aggResults,
    atRiskDimensions: getAtRiskDimensions(aggResults),
    stressTypology: { 'Fisiológico': 40, 'Psicoemocionales': 60 },
    totalParticipants: 5,
    completedParticipants: 4,
    declinedParticipants: 1,
    evaluator: { email: 'psico@prueba.com', fullName: 'Psicóloga de Prueba', title: 'Psicóloga', license: '123', logoImage: null },
    texts: templates.buildDefaultOrgTexts({ companyName: 'Empresa de Prueba S.A.S.', totalEvaluated: aggResults.population.total, city: 'Cali' }),
    evaluationGroups: [],
    evaluacionesOmitidas: [],
    companyRisk: computeCompanyRiskLevel(allResults),
    ...extra,
  };
}

async function unzip(payload) {
  const buffer = await buildOrganizationalPresentation(payload).write({ outputType: 'nodebuffer' });
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files);
  const slideNames = names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const slides = await Promise.all(slideNames.map(n => zip.file(n).async('string')));
  const noteNames = names.filter(n => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n));
  const notes = await Promise.all(noteNames.map(n => zip.file(n).async('string')));
  const charts = names.filter(n => /^ppt\/charts\/chart\d+\.xml$/.test(n));
  return { slides, notes, charts, text: slides.join('\n') };
}

describe('presentación de PowerPoint del informe organizacional', () => {
  // 3 personas en Forma A (2 en riesgo muy alto, 1 sin riesgo) y 1 en Forma B sin riesgo.
  const base = [
    ...person(1, 'A', 'riesgo_muy_alto'),
    ...person(2, 'A', 'riesgo_muy_alto'),
    ...person(3, 'A', 'sin_riesgo'),
    ...person(4, 'B', 'sin_riesgo'),
  ];

  test('las cifras de portada salen de los conteos del agregador (A + B)', () => {
    const head = buildHeadline(payloadFrom(base));
    expect(head.pop).toEqual({ total: 4, formaA: 3, formaB: 1 });
    expect(head.coverage).toBeCloseTo(80); // 4 evaluados de 5 convocados
    // Intralaboral: 2 de 4 (A y B sumadas) en riesgo alto o muy alto.
    expect(head.factors.find(f => f.key === 'intra').high).toEqual({ n: 2, total: 4, pct: 50 });
    expect(head.factors.find(f => f.key === 'estres').high).toEqual({ n: 2, total: 4, pct: 50 });
  });

  test('prioridad = 20% o más en riesgo alto; protector = 60% o más sin riesgo o bajo', () => {
    const head = buildHeadline(payloadFrom(base));
    // Forma A: 2 de 3 (66,7%) en riesgo muy alto en todas → todas prioritarias (tope de 8).
    expect(head.priority).toHaveLength(8);
    expect(head.priority.every(d => d.highRiskPct >= 20)).toBe(true);
    // Forma B: la única persona está sin riesgo → sus dimensiones son protectoras.
    expect(head.protective.length).toBeGreaterThan(0);
    expect(head.protective.every(d => d.low.pct >= 60 && d.highRiskPct < 20)).toBe(true);
    // Una dimensión nunca aparece a la vez como prioridad y como fortaleza.
    const key = d => `${d.dimension}|${d.form}`;
    const prioridades = new Set(head.priority.map(key));
    expect(head.protective.some(d => prioridades.has(key(d)))).toBe(false);
  });

  test('el plan de intervención se ordena por proporción en riesgo alto, y el empate respeta el orden del informe', () => {
    const rows = [
      ...person(1, 'A', 'sin_riesgo', { recompensas_total: 'riesgo_alto' }),
      ...person(2, 'A', 'sin_riesgo'),
    ];
    const ranked = rankInterventionPlan(aggregateResultsByForm(rows));
    expect(ranked).toHaveLength(templates.INTERVENTION_PLAN_ORDER.length);
    expect(ranked[0].key).toBe('recompensas');
    expect(ranked[0].high.pct).toBe(50);
    expect(ranked.slice(1).map(b => b.key)).toEqual(templates.INTERVENTION_PLAN_ORDER.filter(k => k !== 'recompensas'));
  });

  test('genera un .pptx válido: sin NaN ni undefined, con notas del orador y gráficas nativas', async () => {
    const { slides, notes, charts, text } = await unzip(payloadFrom(base));
    expect(slides.length).toBeGreaterThanOrEqual(20);
    expect(/NaN|undefined|\[object Object\]/.test(text)).toBe(false);
    expect(text.includes('Empresa de Prueba S.A.S.')).toBe(true);
    expect(text.includes('50,0%')).toBe(true); // decimales con coma, como en el informe
    expect(notes.length).toBe(slides.length);
    expect(charts.length).toBeGreaterThan(5);
  });

  test('las pruebas adicionales solo aparecen si hay resultados', async () => {
    const sin = await unzip(payloadFrom(base));
    expect(sin.text.includes('SOFI-SM')).toBe(false);
    expect(sin.text.includes('Brief COPE')).toBe(false);
    expect(sin.text.includes('por evaluación')).toBe(false);

    const conCope = await unzip(payloadFrom([
      ...base,
      { participant_evaluation_id: 1, questionnaire_type: 'coping', results: [
        { dimension: 'puntaje_total_coping', transformedScore: 60, riskLevel: 'alto' },
        { dimension: 'problem_focused_total', transformedScore: 60, riskLevel: 'alto' },
      ] },
    ]));
    expect(conCope.text.includes('Brief COPE')).toBe(true);
    expect(conCope.slides.length).toBe(sin.slides.length + 1);
  });

  test('la recomendación de "cada 12 meses" se reemplaza por la periodicidad legal, como en el PDF', async () => {
    const { text } = await unzip(payloadFrom(base));
    expect(text.includes('cada 12 meses')).toBe(false);
    expect(text.includes('Resolución 2764 de 2022')).toBe(true);
  });

  test('un consolidado agrega la diapositiva por evaluación', async () => {
    const grupos = [{ name: 'Centro de costo Norte', agg: aggregateResultsByForm(base) }];
    const { text } = await unzip(payloadFrom(base, { evaluationGroups: grupos }));
    expect(text.includes('Resultado intralaboral por evaluación')).toBe(true);
  });

  test('resultados del primer motor (sin puntaje total intralaboral): no queda una diapositiva en blanco', async () => {
    const sinTotal = base.map(r => (r.questionnaire_type.startsWith('intralaboral')
      ? { ...r, results: r.results.filter(d => d.dimension !== 'puntaje_total_intralaboral') } : r));
    const { text, slides } = await unzip(payloadFrom(sinTotal));
    expect(text.includes('Resultado general: cómo se distribuyen')).toBe(false);
    expect(text.includes('Dominios intralaborales')).toBe(true);
    expect(slides.length).toBeGreaterThanOrEqual(19);
  });

  test('las notas no llaman protectora a una dimensión en riesgo', async () => {
    // Forma A: todas las dimensiones con 66,7% en riesgo muy alto.
    const { notes } = await unzip(payloadFrom(base));
    const todas = notes.join(' ');
    expect(todas.includes('protegen al grupo')).toBe(false);
    expect(todas.includes('Piden atención')).toBe(true);
  });

  test('un carácter de control en el nombre de la empresa no corrompe el archivo', async () => {
    const p = payloadFrom(base);
    p.evaluation.company_name = 'Emp\u000bresa\u0001 SAS';
    p.texts.conclusiones = ['Texto con \u0002 control'];
    // Etiquetas de gráficas: datos libres de la ficha y de las respuestas.
    p.demographics.education = { 'Val\u0001\u000bor': 3, Otro: 1 };
    p.demographics.gender = { 'Fem\u0003enino': 2 };
    p.stressTypology = { 'Fisio\u0004lógico': 100 };
    const buffer = await buildOrganizationalPresentation(p).write({ outputType: 'nodebuffer' });
    const zip = await JSZip.loadAsync(buffer);
    const partes = await Promise.all(Object.keys(zip.files).filter(n => /\.(xml|rels)$/.test(n)).map(n => zip.file(n).async('string')));
    // Cada gráfica embebe un xlsx con sus datos: también tiene que quedar limpio.
    for (const n of Object.keys(zip.files).filter(x => /\.xlsx$/.test(x))) {
      const xlsx = await JSZip.loadAsync(await zip.file(n).async('nodebuffer'));
      for (const m of Object.keys(xlsx.files).filter(x => /\.xml$/.test(x))) partes.push(await xlsx.file(m).async('string'));
    }
    // eslint-disable-next-line no-control-regex
    expect(partes.some(x => /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(x))).toBe(false);
    expect(partes.join('').includes('Empresa SAS')).toBe(true);
  });

  test('el logo del evaluador: se mide si es PNG/JPEG válido y se ignora si está corrupto', async () => {
    expect(imageSize(PNG_1X1)).toEqual({ w: 1, h: 1 });
    expect(imageSize('data:image/png;base64,AAAA')).toBeNull();
    expect(imageSize(null)).toBeNull();
    const p = payloadFrom(base);
    p.evaluator.logoImage = 'data:image/png;base64,no-es-una-imagen';
    await expect(unzip(p)).resolves.toBeTruthy(); // sale sin logo en vez de fallar
  });
});
