const { generateGroupDimensionsSummary } = require('../utils/report-templates');

const c = (sin, bajo, medio, alto, muy) => ({ sin_riesgo: sin, riesgo_bajo: bajo, riesgo_medio: medio, riesgo_alto: alto, riesgo_muy_alto: muy });

describe('generateGroupDimensionsSummary', () => {
  test('nombra las dimensiones en riesgo, de mayor a menor, y las protectoras', () => {
    const txt = generateGroupDimensionsSummary('PW 137', [
      { key: 'demandas_carga_mental', counts: c(1, 1, 2, 3, 3) },        // 60% alto+muy alto
      { key: 'demandas_jornada', counts: c(2, 2, 1, 4, 1) },     // 50%
      { key: 'relacion_colaboradores', counts: c(6, 3, 1, 0, 0) },   // 90% sin+bajo
      { key: 'claridad_rol', counts: c(3, 1, 3, 2, 1) },                 // medio: ni uno ni otro
    ]);
    expect(txt).toMatch(/^En PW 137, las dimensiones que requieren atención prioritaria son:/);
    expect(txt.indexOf('60.0%')).toBeLessThan(txt.indexOf('50.0%'));
    expect(txt).toMatch(/factor protector/);
    expect(txt).toMatch(/90\.0%/);
    expect(txt).not.toMatch(/Claridad/i);
    expect(txt).toMatch(/Demandas de la Jornada de Trabajo/);
    expect(txt).not.toMatch(/_/);
  });

  test('sin dimensiones en riesgo lo dice explícitamente', () => {
    const txt = generateGroupDimensionsSummary('Sede X', [{ key: 'claridad_rol', counts: c(8, 2, 0, 0, 0) }]);
    expect(txt).toMatch(/ninguna dimensión intralaboral o extralaboral alcanza el 40%/);
  });

  test('con más de 8 en riesgo resume el resto, y un solo protector va en singular', () => {
    const keys = ['demandas_carga_mental', 'demandas_jornada', 'claridad_rol', 'capacitacion', 'control_autonomia',
      'demandas_cuantitativas', 'demandas_emocionales', 'recompensas_pertenencia', 'reconocimiento_compensacion', 'consistencia_rol'];
    const dims = keys.map(key => ({ key, counts: c(0, 0, 0, 5, 5) }));
    dims.push({ key: 'relaciones_familiares', counts: c(9, 1, 0, 0, 0) });
    const txt = generateGroupDimensionsSummary('G', dims);
    expect(txt).toMatch(/y 2 dimensiones más \(ver tablas\)/);
    expect(txt).toMatch(/Como factor protector se destaca/);
  });

  test('sin datos devuelve null', () => {
    expect(generateGroupDimensionsSummary('X', [{ key: 'claridad_rol', counts: c(0, 0, 0, 0, 0) }])).toBeNull();
    expect(generateGroupDimensionsSummary('X', [])).toBeNull();
  });
});
