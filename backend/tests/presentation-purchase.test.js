// Cobro de la presentación de PowerPoint: qué se exige antes de pagar y antes de
// descargar. La base y Wompi son dobles; el recorrido con base real se prueba a mano.
process.env.BRAND_REQUIRE_PAID_EVALUATION = 'true';
process.env.WOMPI_PUBLIC_KEY = 'pub_test_x';
process.env.WOMPI_INTEGRITY_SECRET = 'secreto';
process.env.JWT_SECRET = 'x';
delete process.env.BRS_PRESENTATION_PRICE_COP;

const mockState = { evaluations: [], companies: [], unpaid: 0, hasResults: true, approved: [], inserted: [] };
const EVALS = [
  { id: 12, name: 'Uno', company_id: 1, company_name: 'ACME', paid: false },
  { id: 15, name: 'Dos', company_id: 1, company_name: 'ACME', paid: false },
  { id: 99, name: 'Ajena', company_id: 2, company_name: 'Otra', paid: false },
];

jest.mock('../config/database', () => {
  const db = jest.fn((tabla) => {
    const f = { ids: null, companyIds: null, where: {} };
    const rows = () => {
      if (/^evaluations/.test(tabla)) {
        return mockState.evaluations.filter((e) => f.ids.includes(String(e.id)) && (!f.companyIds || f.companyIds.includes(e.company_id)));
      }
      if (/^results/.test(tabla)) return mockState.hasResults ? [{ id: 1 }] : [];
      if (/^participant_evaluations/.test(tabla)) return [{ c: mockState.unpaid }];
      if (/^payments/.test(tabla) && f.where.status === 'pending') return mockState.pending ? [{ reference: 'BRSP-1', wompi_transaction_id: 'tx-1234' }] : [];
      if (/^payments/.test(tabla)) return mockState.approved.includes(f.where.presentation_key) && f.where.status === 'approved' && f.where.kind === 'presentation' ? [{ id: 7 }] : [];
      if (/^users/.test(tabla)) return [{ email: 'e@x.co', full_name: 'Eva' }];
      return [];
    };
    const q = {};
    for (const m of ['join', 'leftJoin', 'select', 'whereNull', 'whereExists', 'whereRaw', 'orderBy', 'count', 'whereNotNull']) q[m] = () => q;
    q.whereIn = (col, v) => { if (col === 'e.id') f.ids = v.map(String); if (col === 'e.company_id') f.companyIds = v; return q; };
    q.where = (a, b) => { Object.assign(f.where, typeof a === 'object' ? a : { [a]: b }); return q; };
    q.first = async () => rows()[0];
    q.insert = (row) => { mockState.inserted.push(row); return { returning: async () => [{ id: 1, ...row }] }; };
    q.then = (ok, err) => Promise.resolve(rows()).then(ok, err);
    return q;
  });
  return db;
});
jest.mock('../middleware/auth', () => ({
  auth: (req, res, next) => { req.user = { userId: 5, role: 'evaluator', email: 'e@x.co', admin: req.get('x-admin') === '1' }; next(); },
  authorize: () => (req, res, next) => next(),
  getOwnedCompanyIds: async () => mockState.companies,
  isSuperAdmin: (u) => u.admin,
}));

const express = require('express');
const request = require('supertest');
const app = express();
app.use(express.json());
app.use('/payments', require('../routes/payments'));
app.use('/reports', require('../routes/reports'));
const { presentationKey } = require('../utils/report-access');

beforeEach(() => Object.assign(mockState, { evaluations: EVALS, companies: [1], unpaid: 0, hasResults: true, approved: [], inserted: [], pending: false }));

const checkout = (body) => request(app).post('/payments/presentation/checkout').send(body);
const descargar = (body) => request(app).post('/reports/presentation').send(body);

describe('compra de la presentación', () => {
  test('la llave no depende del orden ni de repetidos, y ordena como números', () => {
    expect(presentationKey(['15', '12'])).toBe('12-15');
    expect(presentationKey(['100', '9', '9'])).toBe('9-100');
  });

  test('cobra $45.000 fijados por el servidor, sin importar lo que mande el navegador', async () => {
    const res = await checkout({ evaluationId: 15, evaluationIds: ['12'], amountInCents: 100, priceCop: 1 });
    expect(res.status).toBe(201);
    expect(mockState.inserted).toHaveLength(1);
    expect(mockState.inserted[0]).toMatchObject({ kind: 'presentation', presentation_key: '12-15', amount_in_cents: 4500000, user_id: 5, status: 'pending' });
    expect(new URL(res.body.checkoutUrl).searchParams.get('amount-in-cents')).toBe('4500000');
  });

  test('no cobra lo que después no se podría descargar', async () => {
    mockState.unpaid = 3;
    expect((await checkout({ evaluationId: 12 })).body.error).toBe('TESTS_UNPAID');
    mockState.unpaid = 0; mockState.hasResults = false;
    expect((await checkout({ evaluationId: 12 })).body.error).toBe('NO_RESULTS');
    mockState.hasResults = true; mockState.approved = ['12'];
    expect((await checkout({ evaluationId: 12 })).body.error).toBe('ALREADY_PURCHASED');
    expect(mockState.inserted).toHaveLength(0);
  });

  test('con un pago en proceso no abre otra orden, salvo que Wompi diga que se rechazó', async () => {
    const wompi = require('../services/wompi');
    mockState.pending = true;
    const consulta = jest.spyOn(wompi, 'fetchTransaction').mockRejectedValue(new Error('sin red'));
    const aplica = jest.spyOn(wompi, 'applyTransaction');
    expect((await checkout({ evaluationId: 12 })).body.error).toBe('PAYMENT_IN_PROCESS');
    consulta.mockResolvedValue({ reference: 'BRSP-1' });
    aplica.mockResolvedValue({ payment: { status: 'pending' } });
    expect((await checkout({ evaluationId: 12 })).body.error).toBe('PAYMENT_IN_PROCESS');
    aplica.mockResolvedValue({ payment: { status: 'approved' } });
    expect((await checkout({ evaluationId: 12 })).body.error).toBe('ALREADY_PURCHASED');
    expect(mockState.inserted).toHaveLength(0);
    aplica.mockResolvedValue({ payment: { status: 'declined' } });
    expect((await checkout({ evaluationId: 12 })).status).toBe(201);
    consulta.mockRestore(); aplica.mockRestore();
  });

  test('un consolidado no hereda la ciudad ni las conclusiones de una sola evaluación', () => {
    const { applicableTextOverrides } = require('../utils/report-access');
    const t = { ciudad: 'CALI', conclusiones: ['52 personas'], recomendaciones: ['x'] };
    expect(applicableTextOverrides(t, true)).toEqual({ recomendaciones: ['x'] });
    expect(applicableTextOverrides(t, false)).toBe(t);
    expect(applicableTextOverrides(null, true)).toBeNull();
  });

  test('una evaluación ajena no se puede ver, pagar ni descargar', async () => {
    expect((await request(app).get('/payments/presentation?evaluationId=99')).status).toBe(404);
    expect((await checkout({ evaluationId: 99 })).status).toBe(404);
    expect((await checkout({ evaluationId: 12, evaluationIds: [99] })).status).toBe(404);
    expect((await descargar({ evaluationId: 99 })).status).toBe(404);
  });
});

describe('descarga', () => {
  test('sin comprar se bloquea; la compra de otra combinación no sirve', async () => {
    expect((await descargar({ evaluationId: 12 })).body.error).toBe('PRESENTATION_NOT_PURCHASED');
    mockState.approved = ['12-15'];
    expect((await descargar({ evaluationId: 12 })).body.error).toBe('PRESENTATION_NOT_PURCHASED');
  });
  test('comprada pero con pruebas sin pagar sigue bloqueada', async () => {
    mockState.approved = ['12']; mockState.unpaid = 2;
    const res = await descargar({ evaluationId: 12 });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('payment_required');
  });
});

describe('vista previa', () => {
  test('solo trae la portada: ningún resultado', async () => {
    const res = await request(app).get('/payments/presentation?evaluationId=12');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ purchased: false, canDownload: false, priceCop: 45000 });
    expect(Object.keys(res.body.cover).sort()).toEqual(['author', 'companyName', 'dateLine', 'evaluationName', 'logoImage']);
    expect(Object.keys(res.body).sort()).toEqual(['available', 'canDownload', 'charged', 'cover', 'evaluationCount', 'hasResults', 'paymentInProcess', 'paymentsReady', 'priceCop', 'purchased', 'sandbox', 'unpaidTests']);
  });
  test('el administrador descarga sin comprar', async () => {
    const res = await request(app).get('/payments/presentation?evaluationId=99').set('x-admin', '1');
    expect(res.body.canDownload).toBe(true);
  });
});

test('las imágenes de muestra y el video de la novedad existen', () => {
  const fs = require('fs'); const path = require('path');
  const front = path.join(__dirname, '..', '..', 'frontend');
  const preview = fs.readFileSync(path.join(front, 'components/PresentationPreview.tsx'), 'utf8');
  const files = [...preview.matchAll(/^ {2}\['([a-z-]+)',/gm)].map((m) => `presentacion-muestra/${m[1]}.jpg`);
  expect(files).toHaveLength(12);
  const novedad = fs.readFileSync(path.join(front, 'components/NovedadModal.tsx'), 'utf8');
  files.push(...[...novedad.matchAll(/'\/(novedades\/[^']+)'/g)].map((m) => m[1]));
  expect(files).toHaveLength(14);
  files.forEach((f) => expect([f, fs.existsSync(path.join(front, 'public', f))]).toEqual([f, true]));
});
