/**
 * Anexo opcional del informe individual: cada pregunta con lo que la persona
 * respondió (pedido dic-2026). Desmarcado por defecto en la UI: son datos
 * sensibles de salud (Ley 1581, Res. 2646) y el anexo es de uso exclusivo del
 * profesional.
 *
 * Las respuestas se guardan como número por posición (Siempre=4 … Nunca=0;
 * estrés Siempre=3 … Nunca=0); aquí se vuelven a la etiqueta en español,
 * igual que las ve el participante. La ficha se lee con resolveFicha (los dos
 * esquemas, web y foto) y se presenta por nombre de campo.
 */
const { questionTexts } = require('./item-risk-analysis');
const { resolveFicha, FICHA_FIELD_MAP } = require('./report-data-aggregator');
const { toResponseList } = require('./response-format');

const ESCALA = ['Nunca', 'Casi nunca', 'Algunas veces', 'Casi siempre', 'Siempre'];
const ESCALA_ESTRES = ['Nunca', 'A veces', 'Casi siempre', 'Siempre'];

const FICHA_ETIQUETAS = [
  ['nombre', 'Nombre completo'], ['fecha', 'Fecha de aplicación'], ['sexo', 'Sexo'],
  ['birthYear', 'Año de nacimiento'], ['maritalStatus', 'Estado civil'],
  ['education', 'Último nivel de estudios'], ['ocupacion', 'Ocupación o profesión'],
  ['ciudadResidencia', 'Lugar de residencia'], ['estrato', 'Estrato'], ['tipoVivienda', 'Tipo de vivienda'],
  ['dependientes', 'Personas que dependen económicamente'], ['ciudadTrabajo', 'Lugar de trabajo'],
  ['anosEmpresa', 'Años en la empresa'], ['cargo', 'Cargo'], ['tipoCargo', 'Tipo de cargo'],
  ['anosCargo', 'Años en el cargo'], ['departamento', 'Departamento / área'],
  ['tipoContrato', 'Tipo de contrato'], ['horasTrabajo', 'Horas diarias de trabajo'], ['tipoSalario', 'Tipo de salario'],
];

const SECCIONES = [
  ['intralaboral_a', 'Cuestionario intralaboral – Forma A', ESCALA],
  ['intralaboral_b', 'Cuestionario intralaboral – Forma B', ESCALA],
  ['extralaboral', 'Cuestionario extralaboral', ESCALA],
  ['estres', 'Cuestionario para la evaluación del estrés', ESCALA_ESTRES],
];

// Preguntas que solo responde a quien le aplican (atención a clientes y, en
// Forma A, jefatura). Si faltan, no aplicaron: no se listan. Cualquier otra que
// falte se lista como "Sin respuesta".
const CONDICIONALES = {
  intralaboral_a: new Set(Array.from({ length: 18 }, (_, i) => 106 + i)),
  intralaboral_b: new Set(Array.from({ length: 9 }, (_, i) => 89 + i)),
};
const DOBLE = 'Doble marcación (anulada)';

/** Igual que buildResponseMap del motor: dos valores distintos anulan el ítem. */
function mapaConDobles(raw) {
  const mapa = {};
  for (const { questionNumber, responseValue } of toResponseList(raw)) {
    if (responseValue === undefined || responseValue === null || String(responseValue).trim() === '') continue;
    const v = String(responseValue);
    if (mapa[questionNumber] === undefined) mapa[questionNumber] = v;
    else if (mapa[questionNumber] !== v) mapa[questionNumber] = DOBLE;
  }
  return mapa;
}

function etiqueta(escala, valor) {
  if (valor === DOBLE) return DOBLE;
  if (valor === undefined || valor === null || String(valor).trim() === '') return 'Sin respuesta';
  const n = Number(valor);
  return Number.isInteger(n) && escala[n] !== undefined ? escala[n] : String(valor);
}

/**
 * @param {Array<{questionnaire_type, responses}>} rows respuestas de un PE
 * @returns {Array<{titulo, columnas, filas}>} secciones en el orden de la batería
 */
function buildAnswersAnnex(rows) {
  const porTipo = Object.fromEntries((rows || []).map(r => [r.questionnaire_type, r.responses]));
  const secciones = [];

  if (porTipo.ficha_datos) {
    const ficha = resolveFicha(porTipo.ficha_datos);
    // Las preguntas de dos partes (ciudad / departamento; "más de un año" +
    // años) se guardan como dos elementos con el mismo número: se muestran
    // las dos, no solo la última como hace resolveFicha.
    const partes = {};
    for (const { questionNumber, responseValue } of toResponseList(porTipo.ficha_datos)) {
      const v = responseValue == null ? '' : String(responseValue).trim();
      if (!v) continue;
      const lista = partes[questionNumber] || (partes[questionNumber] = []);
      if (!lista.includes(v)) lista.push(v);
    }
    const campos = (FICHA_FIELD_MAP && FICHA_FIELD_MAP[ficha._scheme]) || {};
    const filas = FICHA_ETIQUETAS
      .filter(([k]) => ficha[k] !== undefined)
      .map(([k, label]) => {
        const lista = partes[Number(campos[k])];
        return [label, lista && lista.length > 1 ? lista.join(' / ') : String(ficha[k])];
      });
    if (filas.length) secciones.push({ titulo: 'Ficha de datos generales', columnas: ['Campo', 'Respuesta'], filas });
  }

  for (const [tipo, titulo, escala] of SECCIONES) {
    if (!porTipo[tipo]) continue;
    const mapa = mapaConDobles(porTipo[tipo]);
    const textos = questionTexts(tipo);
    const condicionales = CONDICIONALES[tipo] || new Set();
    const numeros = Object.keys(textos).map(Number).sort((a, b) => a - b);
    const filas = numeros
      // Una condicional sin respuesta no le aplicó: no se lista. Cualquier
      // otra que falte sale como "Sin respuesta".
      .filter(n => mapa[n] !== undefined || !condicionales.has(n))
      .map(n => [String(n), textos[n], etiqueta(escala, mapa[n])]);
    if (filas.length) secciones.push({ titulo, columnas: ['N.º', 'Pregunta', 'Respuesta'], filas });
  }
  return secciones;
}

module.exports = { buildAnswersAnnex, etiqueta };
