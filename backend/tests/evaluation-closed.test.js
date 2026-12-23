const { evaluationClosedReason, isPastEndDate } = require('../utils/evaluation-closed');

// 2026-12-23 15:00 UTC = 10:00 en Bogotá.
const NOW = new Date('2026-12-23T15:00:00Z');

describe('evaluationClosedReason', () => {
  test('activa sin cierre automático sigue abierta aunque la fecha haya pasado', () => {
    expect(evaluationClosedReason({ status: 'active', auto_close: false, end_date: '2026-11-14' }, NOW)).toBeNull();
  });
  test('cerrada a mano', () => {
    expect(evaluationClosedReason({ status: 'completed', auto_close: false, end_date: null }, NOW)).toBe('manual');
    expect(evaluationClosedReason({ status: 'archived' }, NOW)).toBe('manual');
  });
  test('cierre automático: el día de cierre todavía está abierta, el siguiente no', () => {
    expect(evaluationClosedReason({ status: 'active', auto_close: true, end_date: '2026-12-23' }, NOW)).toBeNull();
    expect(evaluationClosedReason({ status: 'active', auto_close: true, end_date: '2026-12-22' }, NOW)).toBe('auto');
  });
  test('usa la hora de Colombia: 23 dic a las 02:00 UTC todavía es 22 dic en Bogotá', () => {
    const tarde = new Date('2026-12-23T02:00:00Z');
    expect(evaluationClosedReason({ status: 'active', auto_close: true, end_date: '2026-12-22' }, tarde)).toBeNull();
  });
  test('acepta la fecha como Date (así la entrega node-pg para columnas date)', () => {
    expect(evaluationClosedReason({ status: 'active', auto_close: true, end_date: new Date(2026, 10, 14) }, NOW)).toBe('auto');
  });
  test('cierre automático sin fecha de cierre: abierta', () => {
    expect(evaluationClosedReason({ status: 'active', auto_close: true, end_date: null }, NOW)).toBeNull();
  });
  test('isPastEndDate', () => {
    expect(isPastEndDate({ end_date: '2026-12-22' }, NOW)).toBe(true);
    expect(isPastEndDate({ end_date: '2026-12-23' }, NOW)).toBe(false);
    expect(isPastEndDate({ end_date: null }, NOW)).toBe(false);
  });
});

describe('isIntegrationContainer', () => {
  const { isIntegrationContainer } = require('../utils/evaluation-closed');
  test('reconoce la contenedora y la de re-evaluación', () => {
    expect(isIntegrationContainer({ name: 'Platzi - Integración BSL' })).toBe(true);
    expect(isIntegrationContainer({ name: 'Platzi - Integración BSL (re-eval ord-77)' })).toBe(true);
  });
  test('no confunde evaluaciones normales', () => {
    expect(isIntegrationContainer({ name: 'BRS 2026 Petroworks' })).toBe(false);
    expect(isIntegrationContainer({ name: 'Integración BSL piloto' })).toBe(false);
    expect(isIntegrationContainer(null)).toBe(false);
  });
});
