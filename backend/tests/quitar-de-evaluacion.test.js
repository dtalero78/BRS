// Petroworks (dic-2026): quitar un duplicado de "PW 160" borró a la persona
// entera, con las respuestas que tenía en "PW 130".
const state = { pes: [], participants: [], deleted: [] };

jest.mock('../middleware/auth', () => ({
  auth: (req, res, next) => { req.user = { userId: 174, role: 'evaluator' }; next(); },
  authorize: () => (req, res, next) => next(),
  getOwnedCompanyIds: async () => [1],
  isSuperAdmin: () => false,
}));
jest.mock('../config/database', () => {
  const make = () => {
    const db = (spec) => {
      const table = String(spec).split(' ')[0];
      const w = {};
      const chain = {
        leftJoin() { return chain; }, join() { return chain; }, whereIn() { return chain; },
        select() { return chain; },
        where(a, b) { w[a.replace(/^(pe|participants|participant_evaluations)\./, '')] = b; return chain; },
        first() {
          if (table === 'participants') {
            const p = state.participants.find(x => String(x.id) === String(w.id));
            return Promise.resolve(p && { ...p, evaluation_id: 1 });
          }
          if (table === 'participant_evaluations') {
            if (chain._count) {
              return Promise.resolve({ n: state.pes.filter(x => String(x.participant_id) === String(w.participant_id)).length });
            }
            return Promise.resolve(state.pes.find(x => String(x.participant_id) === String(w.participant_id) && String(x.evaluation_id) === String(w.evaluation_id)));
          }
          return Promise.resolve(undefined);
        },
        count() { chain._count = true; return chain; },
        del() {
          state.deleted.push({ table, ...w });
          if (table === 'participant_evaluations') state.pes = state.pes.filter(x => String(x.id) !== String(w.id) && String(x.participant_id) !== String(w.participant_id ?? '-'));
          if (table === 'participants') state.participants = state.participants.filter(x => String(x.id) !== String(w.id));
          return Promise.resolve(1);
        },
        insert() { return Promise.resolve(); },
      };
      return chain;
    };
    db.transaction = async (fn) => fn(db);
    return db;
  };
  return make();
});

const express = require('express');
const request = require('supertest');
const app = express().use(express.json()).use('/', require('../routes/participants'));

beforeEach(() => {
  state.participants = [{ id: 5521, company_id: 1, demographic_data: { firstName: 'HECTOR', lastName: 'RODRIGUEZ' } }];
  state.pes = [{ id: 9001, participant_id: 5521, evaluation_id: 575 }, { id: 9002, participant_id: 5521, evaluation_id: 567 }];
  state.deleted = [];
});

test('quitar de PW 160 no toca PW 130 ni borra a la persona', async () => {
  const r = await request(app).delete('/5521?evaluationId=567');
  expect(r.status).toBe(200);
  expect(r.body.participantDeleted).toBe(false);
  expect(state.pes.map(p => p.evaluation_id)).toEqual([575]);
  expect(state.participants).toHaveLength(1);
  expect(state.deleted.filter(d => d.table === 'responses')).toEqual([{ table: 'responses', participant_evaluation_id: 9002 }]);
});

test('si era su única evaluación, se borra también la persona', async () => {
  state.pes = [{ id: 9002, participant_id: 5521, evaluation_id: 567 }];
  const r = await request(app).delete('/5521?evaluationId=567');
  expect(r.body.participantDeleted).toBe(true);
  expect(state.participants).toHaveLength(0);
});

test('evaluación en la que no está: 404 y no borra nada', async () => {
  const r = await request(app).delete('/5521?evaluationId=999');
  expect(r.status).toBe(404);
  expect(state.deleted).toEqual([]);
});
