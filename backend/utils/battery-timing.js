/**
 * Cuánto tardó una persona en la batería (pedido de Manuela Beltrán, dic-2026).
 *
 * Dos medidas, porque miden cosas distintas:
 *  - totalMin: de autorizar el consentimiento a completar la batería. Incluye
 *    las pausas: en VATCO 145 de 437 personas tardaron más de un día así.
 *  - respondiendoMin: suma, por cuestionario oficial, del tiempo entre su
 *    primer guardado (`responses.created_at`) y su cierre (`completed_at`).
 *    Es lo más cercano a "cuánto estuvo respondiendo" (mediana VATCO: 22 min).
 *
 * No se puede medir (todo en null) cuando la batería se cargó por foto o
 * Excel: esa carga no pasa por el consentimiento y cada cuestionario se guarda
 * de una vez, así que su "duración" son milisegundos. Señales: sin
 * consent_accepted_at, o algún cuestionario cerrado en menos de 10 segundos.
 */
const CUESTIONARIOS = {
  ficha_datos: 'ficha',
  intralaboral_a: 'intralaboral',
  intralaboral_b: 'intralaboral',
  extralaboral: 'extralaboral',
  estres: 'estres',
};
const MIN_SEGUNDOS = 10;

const minutos = (desde, hasta) => {
  const a = new Date(desde).getTime();
  const b = new Date(hasta).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.round(((b - a) / 60000) * 10) / 10;
};

function calcularTiempos({ consentAcceptedAt, completedAt }, responses) {
  const vacio = { medible: false, totalMin: null, respondiendoMin: null, porCuestionario: {} };
  if (!consentAcceptedAt) return vacio;

  const porCuestionario = {};
  for (const r of responses || []) {
    const clave = CUESTIONARIOS[r.questionnaire_type];
    if (!clave || !r.completed_at || !r.created_at) continue;
    const seg = (new Date(r.completed_at) - new Date(r.created_at)) / 1000;
    if (!(seg >= MIN_SEGUNDOS)) return vacio;
    porCuestionario[clave] = minutos(r.created_at, r.completed_at);
  }

  const valores = Object.values(porCuestionario).filter(v => v != null);
  return {
    medible: true,
    totalMin: completedAt ? minutos(consentAcceptedAt, completedAt) : null,
    respondiendoMin: completedAt && valores.length
      ? Math.round(valores.reduce((a, b) => a + b, 0) * 10) / 10
      : null,
    porCuestionario,
  };
}

module.exports = { calcularTiempos };
