const { computeCompanyRiskLevel } = require('../utils/company-risk-level');
const templates = require('../utils/report-templates');

const row = (pe, type, dimension, rawScore) => ({
  participant_evaluation_id: pe, questionnaire_type: type,
  results: [{ dimension, rawScore }],
});

describe('Petroworks dic-2026: cifras que el informe debe explicar', () => {
  test('cuenta por forma y factor quién respondió pero quedó con total no calculable', () => {
    // Persona 1 (Forma A): intralaboral no calculable, extra y estrés sí. Persona 2: todo válido.
    const r = computeCompanyRiskLevel([
      row(1, 'intralaboral_a', 'puntaje_total_intralaboral', null),
      row(1, 'extralaboral', 'puntaje_total_extralaboral', 20),
      row(1, 'estres', 'puntaje_total_estres', 10),
      row(2, 'intralaboral_a', 'puntaje_total_intralaboral', 130),
      row(2, 'extralaboral', 'puntaje_total_extralaboral', 22),
    ]);
    expect(r.noCalculables.A).toEqual({ intra: 1, extra: 0, estres: 0 });
    expect(r.noCalculables.B).toEqual({ intra: 0, extra: 0, estres: 0 });
    expect(r.rows.find(x => x.factor === 'intra').n).toBe(1);
    expect(r.rows.find(x => x.factor === 'extra' && x.form === 'A').n).toBe(2);
  });

  test('sin fila de total (motor viejo) no se atribuye a preguntas sin responder: va a excluidos', () => {
    const r = computeCompanyRiskLevel([
      { participant_evaluation_id: 1, questionnaire_type: 'intralaboral_a', results: [{ dimension: 'claridad_rol', rawScore: 3 }] },
      row(1, 'extralaboral', 'puntaje_total_extralaboral', 20),
    ]);
    expect(r.noCalculables.A.intra).toBe(0);
    expect(r.excluidos).toBe(1);
  });

  test('un cuestionario que la persona no respondió no se cuenta como no calculable', () => {
    const r = computeCompanyRiskLevel([row(1, 'intralaboral_b', 'puntaje_total_intralaboral', 100)]);
    expect(r.noCalculables.B).toEqual({ intra: 0, extra: 0, estres: 0 });
  });

  test('el párrafo de estrés da la distribución completa y explica por qué el grupo queda en medio', () => {
    // Forma A de Petroworks: 11 muy alto, 13 alto, 6 medio, 22 bajo, 26 sin riesgo (n = 78).
    const [p] = templates.generateStressAnalysis({ riesgo_muy_alto: 11, riesgo_alto: 13, riesgo_medio: 6, riesgo_bajo: 22, sin_riesgo: 26 }, 'Forma A');
    expect(p).toContain('riesgo muy alto 14.1%, alto 16.7%, medio 7.7%, bajo 28.2% y sin riesgo 33.3%');
    expect(p).toContain('porque el 30.8% de las personas presenta riesgo alto o muy alto');
    expect(p).toContain('no corresponde al porcentaje de personas ubicadas en riesgo medio (7.7%)');
  });

  test('medio por nivel predominante (menos de 20% en alto) lo dice así', () => {
    const [p] = templates.generateStressAnalysis({ riesgo_alto: 1, riesgo_medio: 6, riesgo_bajo: 2, sin_riesgo: 1 }, null);
    expect(p).toContain('porque el nivel con más personas es riesgo medio');
  });

  test('el campo editable de la propuesta complementaria existe, arranca vacío y se sanea como lista de líneas', () => {
    const campo = templates.ORG_TEXT_FIELDS.find(f => f.key === 'planIntervencionComplemento');
    expect(campo).toBeTruthy();
    const defs = templates.buildDefaultOrgTexts({ companyName: 'X', totalEvaluated: 1 });
    expect(defs.planIntervencionComplemento).toEqual([]);
    const merged = templates.mergeOrgTexts(defs, { planIntervencionComplemento: '1. OBJETIVO\n\n  texto  ' });
    expect(merged.planIntervencionComplemento).toEqual(['1. OBJETIVO', 'texto']);
  });
});
