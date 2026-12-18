const { riskDetailColumns, extractRisk } = require('../utils/risk-export');

describe('risk-export', () => {
  test('columnas: dominio con sus dimensiones, totales y estrés, sin repetir', () => {
    const cols = riskDetailColumns();
    const keys = cols.map(c => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys[0]).toBe('liderazgo_relaciones_sociales_total');
    expect(keys).toContain('relacion_colaboradores'); // solo Forma A
    expect(keys.indexOf('puntaje_total_intralaboral')).toBeLessThan(keys.indexOf('tiempo_fuera_trabajo'));
    expect(keys[keys.length - 1]).toBe('puntaje_total_estres');
    expect(cols.every(c => !/_/.test(c.label))).toBe(true); // todo con nombre legible
  });

  test('extrae totales y detalle; ignora COPE/SOFI y JSON roto', () => {
    const r = extractRisk([
      { questionnaire_type: 'intralaboral_b', results: [{ dimension: 'claridad_rol', riskLevel: 'riesgo_alto' }, { dimension: 'puntaje_total_intralaboral', riskLevel: 'riesgo_medio' }] },
      { questionnaire_type: 'extralaboral', results: JSON.stringify([{ dimension: 'puntaje_total_extralaboral', riskLevel: 'sin_riesgo' }]) },
      { questionnaire_type: 'coping', results: [{ dimension: 'puntaje_total_estres', riskLevel: 'alto' }] },
      { questionnaire_type: 'estres', results: '{roto' },
    ]);
    expect(r.totals).toEqual({ intralaboral: 'riesgo_medio', extralaboral: 'sin_riesgo', estres: null });
    expect(r.detail.claridad_rol).toBe('riesgo_alto');
  });

  test('con filas de las dos formas usa la forma asignada', () => {
    const rows = [
      { questionnaire_type: 'intralaboral_b', results: [{ dimension: 'puntaje_total_intralaboral', riskLevel: 'riesgo_bajo' }] },
      { questionnaire_type: 'intralaboral_a', results: [{ dimension: 'puntaje_total_intralaboral', riskLevel: 'riesgo_alto' }, { dimension: 'relacion_colaboradores', riskLevel: 'riesgo_alto' }] },
    ];
    const b = extractRisk(rows, 'B');
    expect(b.totals.intralaboral).toBe('riesgo_bajo');
    expect(b.detail.relacion_colaboradores).toBeUndefined();
    expect(extractRisk(rows, 'A').totals.intralaboral).toBe('riesgo_alto');
  });

  test('devuelve el puntaje transformado junto al nivel', () => {
    const r = extractRisk([
      { questionnaire_type: 'intralaboral_a', results: [{ dimension: 'puntaje_total_intralaboral', riskLevel: 'riesgo_medio', transformedScore: 26.4 }, { dimension: 'claridad_rol', riskLevel: 'no_calculable', transformedScore: null }] },
      { questionnaire_type: 'estres', results: [{ dimension: 'puntaje_total_estres', riskLevel: 'sin_riesgo', transformedScore: 0 }] },
    ], 'A');
    expect(r.totalScores).toEqual({ intralaboral: 26.4, extralaboral: null, estres: 0 });
    expect(r.scores.claridad_rol).toBeUndefined();
    expect(r.detail.claridad_rol).toBe('no_calculable');
  });
});
