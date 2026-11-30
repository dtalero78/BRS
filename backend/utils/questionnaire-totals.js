const fs = require('fs');
const path = require('path');

let cache = null;

function loadTotals() {
  if (cache) return cache;
  const dataPath = path.join(__dirname, '../../bateria_riesgo_psicosocial_preguntas.json');
  const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  const c = data.cuestionarios || {};
  cache = {
    intralaboral_a: c.forma_a_intralaboral?.total_preguntas || 123,
    intralaboral_b: c.forma_b_intralaboral?.total_preguntas || 97,
    extralaboral: c.extralaboral?.total_preguntas || 31,
    estres: c.estres?.total_sintomas || 31,
    coping: c.coping?.total_preguntas || 28,
    sofi: c.sofi?.total_preguntas || 18,
    ficha_datos: c.ficha_datos_generales?.campos?.length || 18,
  };
  return cache;
}

function getExpectedTotal(questionnaireType) {
  const totals = loadTotals();
  return totals[questionnaireType] || null;
}

function isQuestionnaireComplete(questionnaireType, responses) {
  const expected = getExpectedTotal(questionnaireType);
  if (!expected) return false;
  // Se cuentan PREGUNTAS distintas con respuesta, no elementos. La ficha
  // guarda las preguntas de dos partes (ciudad/departamento, "más de un año" +
  // años) como dos elementos con el mismo número: contar elementos daba por
  // terminada una ficha a la que le faltaban 3 preguntas, y en VATCO
  // (shaddai, oct-2026) 17 personas quedaron sin estado civil, contrato o
  // dependientes porque el menú ya les mostraba la ficha completa.
  const valor = (v) => v !== undefined && v !== null && String(v).trim() !== '';
  const respondidas = new Set();
  if (Array.isArray(responses)) {
    responses.forEach(r => {
      const qn = r && (r.questionNumber ?? r.question_number);
      const v = r && (r.responseValue !== undefined ? r.responseValue : r.response_value);
      if (qn != null && valor(v)) respondidas.add(String(qn));
    });
  } else if (responses && typeof responses === 'object') {
    Object.entries(responses).forEach(([qn, v]) => { if (valor(v)) respondidas.add(String(qn)); });
  }
  return respondidas.size >= expected;
}

module.exports = { getExpectedTotal, isQuestionnaireComplete };
