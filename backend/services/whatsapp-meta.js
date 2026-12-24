/**
 * Envio de la invitacion por la API de Meta (WhatsApp Cloud API) cuando el
 * remitente es la linea 315 de BSL (+57 315 336 9631) y el interruptor esta en
 * "meta". Mismo patron que BSL-PLATAFORMA2 (meta-lineas.js) y BODYTECH-CONSULTA.
 *
 * Interruptor: WHATSAPP_PROVIDER_315 = twilio (default) | meta.
 * - Apagado (o cualquier valor que no sea "meta") todo sale por Twilio, igual
 *   que antes.
 * - Encendido, SOLO lo que sale desde la 315 va a Meta. Si la instancia manda
 *   por otro numero (p. ej. la app `brs`), sigue por Twilio.
 * - Volver atras = poner WHATSAPP_PROVIDER_315=twilio en DO.
 *
 * Variables: META_WA_ACCESS_TOKEN, META_WA_LINEA_315_PHONE_ID,
 * META_WA_API_VERSION (opcional, default v21.0).
 *
 * La plantilla se sigue pidiendo por su Content SID de Twilio
 * (TWILIO_TEMPLATE_BRS_INVITACION): el mapa fijo de abajo la traduce al nombre
 * de Meta y dice que variable va en cada parametro. A Twilio no se le pregunta
 * nada. Sin fallback a Twilio: con el numero ya en Meta, Twilio no podria
 * entregarlo y un respaldo silencioso esconderia el problema.
 *
 * El entorno entra por parametro para que las pruebas no toquen process.env.
 */

/** Linea 315, solo digitos (con y sin indicativo). */
const NUMEROS_315 = ['573153369631', '3153369631'];

/**
 * Content SID de Twilio -> plantilla de Meta. `plan` = de que variable de
 * Twilio ({{1}}, {{2}}…) sale cada parametro de Meta.
 */
const PLANTILLAS_META = Object.freeze({
  // Invitacion a la bateria (Shaddai). Body {{1}} nombre, {{2}} empresa;
  // boton URL .../participant/evaluation/{{1}} <- token ({{3}} en Twilio).
  HXb368f1698e6c0f1ccc6ef761e5e5b242: Object.freeze({
    nombre: 'shaddai_saludo_hxb368f1698e6c0f1ccc6ef761e5e5b242',
    idioma: 'es',
    plan: { body: ['1', '2'], header: [], buttons: [['3']] },
  }),
});

const MAX_INTENTOS = 2;
const TIMEOUT_MS = 10000; // lote de 25 con pausas de 2 s debe caber en el ~60 s del proxy
const ESPERA_REINTENTO_MS = 1000;

const soloDigitos = (s) => String(s == null ? '' : s).replace(/\D/g, '');
const limpio = (v) => String(v == null ? '' : v).trim();

/** ¿Este "from" es la 315? Acepta "whatsapp:+57…", "+57…" o solo digitos. */
function esLinea315(from) {
  return NUMEROS_315.includes(soloDigitos(from));
}

/** ¿El interruptor esta en Meta? Solo el valor "meta" (sin importar mayusculas). */
function metaEncendido(env = process.env) {
  return limpio(env.WHATSAPP_PROVIDER_315).toLowerCase() === 'meta';
}

/** 'meta' solo si el remitente es la 315 Y el interruptor esta en meta; si no, 'twilio'. */
function proveedorParaEnvio(from, env = process.env) {
  return metaEncendido(env) && esLinea315(from) ? 'meta' : 'twilio';
}

/** Credenciales de Meta, o la lista de las que faltan. */
function configMeta(env = process.env) {
  const phoneNumberId = limpio(env.META_WA_LINEA_315_PHONE_ID);
  const token = limpio(env.META_WA_ACCESS_TOKEN);
  const faltan = [];
  if (!phoneNumberId) faltan.push('META_WA_LINEA_315_PHONE_ID');
  if (!token) faltan.push('META_WA_ACCESS_TOKEN');
  if (faltan.length) return { ok: false, faltan };
  return { ok: true, phoneNumberId, token, version: limpio(env.META_WA_API_VERSION) || 'v21.0' };
}

class PlantillaMetaError extends Error {}

/**
 * Cuerpo de POST /{phone-number-id}/messages para una plantilla. `to` en E.164
 * ("+573001234567"); Meta lo quiere sin "+". Las variables llegan como las
 * manda Twilio ({1: …, 2: …}). Si falta una que el plan pide, lanza
 * PlantillaMetaError: Meta lo rechazaria igual, asi se sabe cual falta.
 */
function payloadPlantilla(to, plantilla, variables) {
  const valor = (n) => {
    const v = variables[n];
    if (v === undefined || v === null || String(v).trim() === '') {
      throw new PlantillaMetaError(`a la plantilla ${plantilla.nombre} le falta la variable {{${n}}} (o llego vacia)`);
    }
    return String(v);
  };

  const components = [];
  if (plantilla.plan.body.length > 0) {
    components.push({
      type: 'body',
      parameters: plantilla.plan.body.map((n) => ({ type: 'text', text: valor(n) })),
    });
  }
  // Boton URL: el parametro es solo el sufijo variable de la URL.
  plantilla.plan.buttons.forEach((vars, index) => {
    if (!vars || vars.length === 0) return;
    components.push({
      type: 'button',
      sub_type: 'url',
      index: String(index),
      parameters: [{ type: 'text', text: valor(vars[0]) }],
    });
  });

  return {
    messaging_product: 'whatsapp',
    to: soloDigitos(to),
    type: 'template',
    template: {
      name: plantilla.nombre,
      language: { code: plantilla.idioma },
      ...(components.length ? { components } : {}),
    },
  };
}

/** Reintentar solo ante limite de velocidad o caida de Meta, nunca ante errores de datos. */
function esReintentable(status, codigoMeta) {
  if (status === 429 || status >= 500) return true;
  return codigoMeta !== null && [4, 80007, 130429, 131016].includes(codigoMeta);
}

/**
 * Envia la plantilla por Meta. Devuelve la misma forma que el envio por Twilio
 * ({ ok, sid, status } o { ok:false, error, code }) para que el endpoint no cambie.
 * `sid` trae el id de Meta ("wamid.…"); `code` el codigo de error de Meta.
 */
async function enviarPlantillaMeta({ to, contentSid, variables }, opciones = {}) {
  const env = opciones.env || process.env;
  const fetchFn = opciones.fetch || fetch;
  const esperar = opciones.esperar || ((ms) => new Promise((r) => setTimeout(r, ms)));

  const plantilla = PLANTILLAS_META[contentSid];
  if (!plantilla) {
    const error = `META_PLANTILLA_SIN_MAPEO: la plantilla ${contentSid} no esta en services/whatsapp-meta.js`;
    console.error(`❌ [Meta WA 315] ${error}. No se manda por Twilio.`);
    return { ok: false, error };
  }
  const cfg = configMeta(env);
  if (!cfg.ok) {
    const error = `META_NO_CONFIGURADO: falta ${cfg.faltan.join(', ')}`;
    console.error(`❌ [Meta WA 315] WHATSAPP_PROVIDER_315=meta pero ${error}. No se manda por Twilio.`);
    return { ok: false, error };
  }
  let cuerpo;
  try {
    cuerpo = payloadPlantilla(to, plantilla, variables);
  } catch (e) {
    if (e instanceof PlantillaMetaError) {
      const error = `META_PLANTILLA_INCOMPLETA: ${e.message}`;
      console.error(`❌ [Meta WA 315] ${error}`);
      return { ok: false, error };
    }
    throw e;
  }

  const url = `https://graph.facebook.com/${cfg.version}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
  for (let intento = 1; ; intento++) {
    let resultado;
    let reintentable = false;
    try {
      const resp = await fetchFn(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        const id = data && data.messages && data.messages[0] && data.messages[0].id;
        if (id) console.log(`✅ [Meta WA 315] Enviado — id: ${id}`);
        else console.warn(`⚠️  [Meta WA 315] Meta acepto el mensaje (HTTP ${resp.status}) pero no devolvio id`);
        // La columna whatsapp_message_sid es de 64: un id mas largo haria fallar
        // el UPDATE y la invitacion quedaria como "no enviada".
        return { ok: true, sid: id ? String(id).slice(0, 64) : null, status: 'accepted' };
      }
      const codigoMeta = data && data.error && typeof data.error.code === 'number' ? data.error.code : null;
      const detalle = (data && data.error && ((data.error.error_data && data.error.error_data.details) || data.error.message)) || `HTTP ${resp.status}`;
      resultado = { ok: false, error: detalle, code: codigoMeta };
      reintentable = esReintentable(resp.status, codigoMeta);
    } catch (err) {
      // Un timeout no dice si Meta lo acepto: no se reintenta, para no duplicar.
      const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
      resultado = { ok: false, error: timeout ? 'Timeout de Meta' : (err && err.message) || 'Error al enviar por Meta' };
    }
    if (reintentable && intento < MAX_INTENTOS) {
      console.warn(`⚠️  [Meta WA 315] Intento ${intento} fallo (${resultado.error}), reintentando`);
      await esperar(ESPERA_REINTENTO_MS);
      continue;
    }
    console.error(`❌ [Meta WA 315] Error tras ${intento} intento(s): ${resultado.error}`);
    return resultado;
  }
}

module.exports = {
  NUMEROS_315,
  PLANTILLAS_META,
  esLinea315,
  metaEncendido,
  proveedorParaEnvio,
  configMeta,
  payloadPlantilla,
  PlantillaMetaError,
  enviarPlantillaMeta,
};
