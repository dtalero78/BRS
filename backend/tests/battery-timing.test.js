const { calcularTiempos } = require('../utils/battery-timing');
const t = (h, m, s = 0) => new Date(Date.UTC(2026, 11, 1, h, m, s)).toISOString();

test('batería por enlace: total con pausas y tiempo respondiendo por cuestionario', () => {
  const r = calcularTiempos({ consentAcceptedAt: t(14, 0), completedAt: t(16, 30) }, [
    { questionnaire_type: 'ficha_datos', created_at: t(14, 1), completed_at: t(14, 4) },
    { questionnaire_type: 'intralaboral_b', created_at: t(14, 5), completed_at: t(14, 17) },
    { questionnaire_type: 'extralaboral', created_at: t(16, 20), completed_at: t(16, 23) },
    { questionnaire_type: 'estres', created_at: t(16, 25), completed_at: t(16, 30) },
  ]);
  expect(r).toEqual({ medible: true, totalMin: 150, respondiendoMin: 23,
    porCuestionario: { ficha: 3, intralaboral: 12, extralaboral: 3, estres: 5 } });
});

test('carga por foto/Excel (sin consentimiento): no se mide', () => {
  expect(calcularTiempos({ consentAcceptedAt: null, completedAt: t(9, 0) }, []).medible).toBe(false);
});

test('consintió pero un cuestionario se cargó de golpe (foto): no se mide', () => {
  const r = calcularTiempos({ consentAcceptedAt: t(9, 0), completedAt: t(9, 30) }, [
    { questionnaire_type: 'intralaboral_a', created_at: t(9, 10, 0), completed_at: t(9, 10, 1) },
  ]);
  expect(r.medible).toBe(false);
  expect(r.respondiendoMin).toBeNull();
});

test('batería sin terminar: hay tiempos parciales por cuestionario, pero no total', () => {
  const r = calcularTiempos({ consentAcceptedAt: t(9, 0), completedAt: null }, [
    { questionnaire_type: 'ficha_datos', created_at: t(9, 1), completed_at: t(9, 3) },
    { questionnaire_type: 'intralaboral_a', created_at: t(9, 4), completed_at: null },
  ]);
  expect(r.totalMin).toBeNull();
  expect(r.respondiendoMin).toBeNull();
  expect(r.porCuestionario).toEqual({ ficha: 2 });
});

test('COPE y otros instrumentos no suman al tiempo de la batería oficial', () => {
  const r = calcularTiempos({ consentAcceptedAt: t(9, 0), completedAt: t(10, 0) }, [
    { questionnaire_type: 'estres', created_at: t(9, 1), completed_at: t(9, 4) },
    { questionnaire_type: 'coping', created_at: t(9, 5), completed_at: t(9, 50) },
  ]);
  expect(r.respondiendoMin).toBe(3);
});
