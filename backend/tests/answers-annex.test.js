const { buildAnswersAnnex, etiqueta } = require('../utils/answers-annex');

test('escala: el número guardado vuelve a la etiqueta que vio la persona', () => {
  const esc = ['Nunca', 'Casi nunca', 'Algunas veces', 'Casi siempre', 'Siempre'];
  expect([4, 3, 2, 1, 0].map(v => etiqueta(esc, v))).toEqual(['Siempre', 'Casi siempre', 'Algunas veces', 'Casi nunca', 'Nunca']);
  expect(etiqueta(esc, '')).toBe('Sin respuesta');
});

test('estrés usa su propia escala de 4 opciones', () => {
  const [sec] = buildAnswersAnnex([{ questionnaire_type: 'estres', responses: { 1: 1, 2: 2 } }]);
  expect(sec.filas.slice(0, 3).map(f => f[2])).toEqual(['A veces', 'Casi siempre', 'Sin respuesta']);
  expect(sec.filas).toHaveLength(31);
});

test('orden: ficha, intralaboral, extralaboral, estrés; condicionales no respondidas no salen', () => {
  const secs = buildAnswersAnnex([
    { questionnaire_type: 'estres', responses: { 1: 0 } },
    { questionnaire_type: 'intralaboral_a', responses: [{ questionNumber: 1, responseValue: 4 }, { questionNumber: 105, responseValue: 0 }] },
    { questionnaire_type: 'ficha_datos', responses: { 1: 'Ana Pérez', 2: 'Femenino', 19: 'Casado (a)' } },
    { questionnaire_type: 'coping', responses: { 1: 3 } },
  ]);
  expect(secs.map(s => s.titulo)).toEqual([
    'Ficha de datos generales', 'Cuestionario intralaboral – Forma A', 'Cuestionario para la evaluación del estrés',
  ]);
  // 1-105 se listan (las que faltan como "Sin respuesta"); 106-123 son
  // condicionales sin respuesta: no aplicaron.
  expect(secs[1].filas).toHaveLength(105);
  expect(secs[1].filas[104]).toEqual(['105', expect.any(String), 'Nunca']);
  expect(secs[1].filas[0][1]).toBe('El ruido en el lugar donde trabajo es molesto');
  expect(secs[0].filas).toContainEqual(['Estado civil', 'Casado (a)']);
});

test('sin respuestas: anexo vacío', () => {
  expect(buildAnswersAnnex([])).toEqual([]);
});

test('ficha web: las preguntas de dos partes muestran ciudad y departamento', () => {
  const [ficha] = buildAnswersAnnex([{ questionnaire_type: 'ficha_datos', responses: [
    { questionNumber: 1, responseValue: 'Héctor' }, { questionNumber: 19, responseValue: 'Unión libre' },
    { questionNumber: 6, responseValue: 'Bogotá' }, { questionNumber: 6, responseValue: 'Cundinamarca' },
    { questionNumber: 11, responseValue: 'Si lleva más de un año' }, { questionNumber: 11, responseValue: '5' },
  ] }]);
  expect(ficha.filas).toContainEqual(['Lugar de residencia', 'Bogotá / Cundinamarca']);
  expect(ficha.filas).toContainEqual(['Años en la empresa', 'Si lleva más de un año / 5']);
});

test('falta una pregunta no condicional: sale "Sin respuesta"; doble marcación: anulada', () => {
  const [sec] = buildAnswersAnnex([{ questionnaire_type: 'intralaboral_b', responses: [
    { questionNumber: 1, responseValue: 4 }, { questionNumber: 1, responseValue: 0 },
    { questionNumber: 3, responseValue: 2 },
  ] }]);
  const porNumero = Object.fromEntries(sec.filas.map(f => [f[0], f[2]]));
  expect(porNumero['1']).toBe('Doble marcación (anulada)');
  expect(porNumero['2']).toBe('Sin respuesta');
  expect(porNumero['3']).toBe('Algunas veces');
  expect(porNumero['89']).toBeUndefined(); // condicional de clientes, no aplicó
  expect(sec.filas).toHaveLength(88);      // 97 menos las 9 de clientes
});
