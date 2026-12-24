// Los eventos de ventas de PGIRASA llegan a este webhook (mismo comercio de
// Wompi) y se reenvian. Los de BRS siguen exactamente igual.
process.env.WOMPI_EVENTS_SECRET = 'secreto-de-prueba';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x';
jest.mock('../config/database', () => jest.fn(() => { throw new Error('BRS no debe tocar su base'); }));

const crypto = require('crypto');
const http = require('http');
const express = require('express');
const wompi = require('../services/wompi');

const REF = `PG-${'a1'.repeat(12)}`;
const evento = (reference, secreto = 'secreto-de-prueba') => {
  const transaction = { id: 'tx-1', status: 'APPROVED', amount_in_cents: 5000000, reference };
  const checksum = crypto.createHash('sha256').update(`tx-1APPROVED50000001${secreto}`).digest('hex');
  return { event: 'transaction.updated', data: { transaction }, timestamp: 1, signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'], checksum } };
};

let srv;
let fetchReal;
beforeAll((done) => {
  const app = express();
  app.use(express.json());
  app.use('/p', require('../routes/payments'));
  srv = app.listen(0, '127.0.0.1', done);
  fetchReal = global.fetch;
  ['log', 'warn', 'error'].forEach((m) => jest.spyOn(console, m).mockImplementation(() => {}));
});
afterAll((done) => { jest.restoreAllMocks(); global.fetch = fetchReal; srv.close(done); });

// http y no fetch: fetch es justo lo que se reemplaza.
const enviar = (cuerpo) => new Promise((ok, mal) => {
  const r = http.request({ host: '127.0.0.1', port: srv.address().port, path: '/p/wompi/events', method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
  r.on('error', mal);
  r.end(JSON.stringify(cuerpo));
});

test('reenvia intacto el evento de PGIRASA y no toca la base de BRS', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
  const e = evento(REF);
  expect(await enviar(e)).toBe(200);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url, opciones] = global.fetch.mock.calls[0];
  expect(url).toBe('https://pgirasa.com/api/wompi/eventos');
  expect(JSON.parse(opciones.body)).toEqual(e);
});

test('si PGIRASA no lo recibe responde 500 para que Wompi reintente', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 });
  expect(await enviar(evento(REF))).toBe(500);
  global.fetch = jest.fn().mockRejectedValue(new Error('caida'));
  expect(await enviar(evento(REF))).toBe(500);
});

test('un evento con firma falsa no se reenvia', async () => {
  global.fetch = jest.fn();
  expect(await enviar(evento(REF, 'otro'))).toBe(401);
  expect(global.fetch).not.toHaveBeenCalled();
});

test('las ordenes de BRS siguen su camino de siempre', async () => {
  global.fetch = jest.fn();
  const aplicar = jest.spyOn(wompi, 'applyTransaction').mockResolvedValue(null);
  expect(await enviar(evento('BRS-88-abc-1234'))).toBe(200);
  expect(aplicar).toHaveBeenCalledTimes(1);
  expect(global.fetch).not.toHaveBeenCalled();
  for (const r of ['BRS-1-PG-x', 'PG-', `PG-${'z'.repeat(24)}`, undefined, 5]) expect(wompi.isPgirasaReference(r)).toBe(false);
});
