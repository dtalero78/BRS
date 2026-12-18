const { computeCompanyRiskLevel } = require('../utils/company-risk-level');

const row = (pe, type, dimension, rawScore) => ({
  participant_evaluation_id: pe, questionnaire_type: type,
  results: [{ dimension, rawScore }],
});
const intraA = (pe, raw) => row(pe, 'intralaboral_a', 'puntaje_total_intralaboral', raw);
const intraB = (pe, raw) => row(pe, 'intralaboral_b', 'puntaje_total_intralaboral', raw);
const extra = (pe, raw) => row(pe, 'extralaboral', 'puntaje_total_extralaboral', raw);
const estres = (pe, raw) => row(pe, 'estres', 'puntaje_total_estres', raw);

describe('computeCompanyRiskLevel (Res. 2764/2022, art. 3)', () => {
  test('promedia el puntaje bruto por forma, transforma y busca en el baremo', () => {
    // Forma A: (100 + 160)/2 = 130 → 130/492 = 26.4 → Tabla 33 A: riesgo medio (25.9–31.5)
    const { rows } = computeCompanyRiskLevel([intraA(1, 100), intraA(2, 160)]);
    expect(rows).toEqual([{ factor: 'intra', form: 'A', n: 2, avgRaw: 130, score: 26.4, level: 'riesgo_medio' }]);
  });

  test('forma B en riesgo alto → evaluación anual aunque A esté baja', () => {
    // B: 140/388 = 36.1 → riesgo alto (31.3–38.7). A: 50/492 = 10.2 → sin riesgo.
    const r = computeCompanyRiskLevel([intraA(1, 50), intraB(2, 140)]);
    expect(r.rows.find(x => x.form === 'B').level).toBe('riesgo_alto');
    expect(r.periodicity).toBe('anual');
  });

  test('intralaboral medio o bajo en ambas → cada dos años, aunque el estrés esté alto', () => {
    const r = computeCompanyRiskLevel([intraA(1, 130), extra(1, 22), estres(1, 40)]);
    expect(r.rows.find(x => x.factor === 'estres').level).toBe('riesgo_muy_alto');
    expect(r.periodicity).toBe('bienal');
  });

  test('general = (intra + extra) / 616 en A, solo con ambos calculables; extra con baremo de jefes', () => {
    const r = computeCompanyRiskLevel([intraA(1, 130), extra(1, 22), intraA(2, 100)]);
    const g = r.rows.find(x => x.factor === 'general');
    expect(g).toMatchObject({ n: 1, score: 24.7, level: 'riesgo_medio' }); // 152/616 = 24.68
    expect(r.rows.find(x => x.factor === 'extra')).toMatchObject({ score: 17.7, level: 'riesgo_medio' }); // jefes: 17.0–22.6
  });

  test('ignora totales no calculables y cuenta a quien no tiene forma', () => {
    const r = computeCompanyRiskLevel([intraA(1, null), extra(1, 22), extra(2, 30), { participant_evaluation_id: 3, questionnaire_type: 'estres', results: '[{"dimension":"puntaje_total_estres","rawScore":10}]' }]);
    expect(r.rows.find(x => x.factor === 'intra')).toBeUndefined();
    expect(r.periodicity).toBeNull();
    expect(r.sinForma).toBe(2);
  });

  test('excluye totales guardados con otro denominador (motor anterior al 2026-07-20)', () => {
    const vieja = { participant_evaluation_id: 9, questionnaire_type: 'intralaboral_a',
      results: [{ dimension: 'puntaje_total_intralaboral', rawScore: 80, transformedScore: 30.1 }] }; // 80/492 = 16.3 ≠ 30.1
    const buena = { participant_evaluation_id: 1, questionnaire_type: 'intralaboral_a',
      results: [{ dimension: 'puntaje_total_intralaboral', rawScore: 130, transformedScore: 26.4 }] };
    const r = computeCompanyRiskLevel([vieja, buena]);
    expect(r.rows.find(x => x.factor === 'intra')).toMatchObject({ n: 1, score: 26.4 });
    expect(r.excluidos).toBe(1);
  });
});
