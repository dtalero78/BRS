// VATCO (shaddai, nov-2026): 437 evaluados y estado civil sumaba 422.
const { isQuestionnaireComplete } = require('../utils/questionnaire-totals');
const { resolveFicha, parseYearsValue } = require('../utils/report-data-aggregator');

// Ficha real de VATCO (pe 1100): 19 elementos, pero 6/10/11/14 vienen en dos
// partes y faltan las preguntas 16, 18 y 19.
const fichaPe1100 = [
  [1, 'MARIA ANA DE JESUS'], [2, 'Femenino'], [3, '1970'], [5, 'CAJERO'], [12, 'CAJERO'],
  [13, 'Operario, operador, ayudante, servicios generales'], [15, 'OPERACIONES'], [17, '8'],
  [4, 'Técnico / tecnológico completo'], [6, 'Bogotá'], [6, 'Cundinamarca'], [7, '3'], [8, 'En arriendo'],
  [9, '3'], [10, 'Bogotá'], [10, 'Cundinamarca'], [11, 'Si lleva más de un año'], [11, '2'],
  [14, 'Si lleva menos de un año'],
].map(([questionNumber, responseValue]) => ({ questionNumber, responseValue }));

describe('isQuestionnaireComplete cuenta preguntas, no elementos', () => {
  test('la ficha de pe 1100 (19 elementos, 16 preguntas) NO está completa', () => {
    expect(fichaPe1100.length).toBe(19);
    expect(isQuestionnaireComplete('ficha_datos', fichaPe1100)).toBe(false);
  });
  test('con las 3 que faltan, sí', () => {
    const completa = [...fichaPe1100, ...[[16, 'Término indefinido'], [18, 'Fijo'], [19, 'Casado (a)']]
      .map(([questionNumber, responseValue]) => ({ questionNumber, responseValue }))];
    expect(isQuestionnaireComplete('ficha_datos', completa)).toBe(true);
  });
  test('un valor vacío no cuenta como respuesta', () => {
    const conVacio = fichaPe1100.concat([16, 18].map(q => ({ questionNumber: q, responseValue: 'x' })), [{ questionNumber: 19, responseValue: '' }]);
    expect(isQuestionnaireComplete('ficha_datos', conVacio)).toBe(false);
  });
  test('formato mapa e intralaboral siguen igual', () => {
    const mapa = Object.fromEntries(Array.from({ length: 97 }, (_, i) => [i + 1, 2]));
    expect(isQuestionnaireComplete('intralaboral_b', mapa)).toBe(true);
    expect(isQuestionnaireComplete('intralaboral_b', Object.fromEntries(Object.entries(mapa).slice(0, 96)))).toBe(false);
    const arr = Array.from({ length: 31 }, (_, i) => ({ questionNumber: i + 1, responseValue: 0 }));
    expect(isQuestionnaireComplete('estres', arr)).toBe(true);
  });
});

describe('resolveFicha: un vacío no pisa la otra parte de la pregunta', () => {
  test('pe 1134: "Si lleva menos de un año" + número vacío → menos de un año', () => {
    const f = resolveFicha([
      { questionNumber: 1, responseValue: 'JAMES' }, { questionNumber: 19, responseValue: 'Soltero(a)' },
      { questionNumber: 11, responseValue: 'Si lleva menos de un año' }, { questionNumber: 11, responseValue: '' },
    ]);
    expect(f.anosEmpresa).toBe('Si lleva menos de un año');
    expect(parseYearsValue(f.anosEmpresa)).toBeLessThan(1);
  });
  test('"Si lleva más de un año" + "5" sigue dando 5', () => {
    const f = resolveFicha([
      { questionNumber: 1, responseValue: 'X' }, { questionNumber: 19, responseValue: 'Soltero(a)' },
      { questionNumber: 11, responseValue: 'Si lleva más de un año' }, { questionNumber: 11, responseValue: '5' },
    ]);
    expect(parseYearsValue(f.anosEmpresa)).toBe(5);
  });
});
