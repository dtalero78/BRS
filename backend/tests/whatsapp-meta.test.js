// Linea 315 por Meta: interruptor y armado del mensaje. Sin red ni token real:
// fetch siempre es un mock.
const meta = require('../services/whatsapp-meta');

const SID = 'HXb368f1698e6c0f1ccc6ef761e5e5b242';
const FROM_315 = 'whatsapp:+573153369631';
const ENV_META = {
  WHATSAPP_PROVIDER_315: 'meta',
  META_WA_ACCESS_TOKEN: 'token-de-prueba',
  META_WA_LINEA_315_PHONE_ID: '111222333',
};

const respuesta = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data });

describe('interruptor WHATSAPP_PROVIDER_315', () => {
  test('por defecto (sin variable) todo sale por Twilio', () => {
    expect(meta.proveedorParaEnvio(FROM_315, {})).toBe('twilio');
  });
  test('cualquier valor distinto de "meta" es Twilio', () => {
    expect(meta.proveedorParaEnvio(FROM_315, { WHATSAPP_PROVIDER_315: 'twilio' })).toBe('twilio');
    expect(meta.proveedorParaEnvio(FROM_315, { WHATSAPP_PROVIDER_315: 'si' })).toBe('twilio');
  });
  test('en "meta" (sin importar mayusculas) la 315 sale por Meta', () => {
    expect(meta.proveedorParaEnvio(FROM_315, { WHATSAPP_PROVIDER_315: ' META ' })).toBe('meta');
    expect(meta.proveedorParaEnvio('+57 315 336 9631', ENV_META)).toBe('meta');
  });
  test('otro remitente (instancia brs u otro sender) sigue por Twilio aunque el interruptor este en meta', () => {
    expect(meta.proveedorParaEnvio('whatsapp:+15559533027', ENV_META)).toBe('twilio');
    expect(meta.proveedorParaEnvio(undefined, ENV_META)).toBe('twilio');
  });
});

describe('payload de la invitacion (shaddai_saludo)', () => {
  test('body {{1}} nombre, {{2}} empresa y boton URL con el token', () => {
    const p = meta.payloadPlantilla('+573001234567', meta.PLANTILLAS_META[SID], { 1: 'Maria', 2: 'SITEL', 3: 'tok123' });
    expect(p).toEqual({
      messaging_product: 'whatsapp',
      to: '573001234567',
      type: 'template',
      template: {
        name: 'shaddai_saludo_hxb368f1698e6c0f1ccc6ef761e5e5b242',
        language: { code: 'es' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: 'Maria' }, { type: 'text', text: 'SITEL' }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'tok123' }] },
        ],
      },
    });
  });
  test('si falta el token no arma nada', () => {
    expect(() => meta.payloadPlantilla('+573001234567', meta.PLANTILLAS_META[SID], { 1: 'Maria', 2: 'SITEL' }))
      .toThrow(meta.PlantillaMetaError);
  });
});

describe('enviarPlantillaMeta', () => {
  const vars = { 1: 'Maria', 2: 'SITEL', 3: 'tok123' };
  const sinEspera = async () => {};

  test('manda a graph.facebook.com con el phone id y el token, y devuelve el wamid', async () => {
    const fetch = jest.fn().mockResolvedValue(respuesta(200, { messages: [{ id: 'wamid.ABC' }] }));
    const r = await meta.enviarPlantillaMeta({ to: '+573001234567', contentSid: SID, variables: vars }, { env: ENV_META, fetch });
    expect(r).toEqual({ ok: true, sid: 'wamid.ABC', status: 'accepted' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v21.0/111222333/messages');
    expect(init.headers.Authorization).toBe('Bearer token-de-prueba');
    expect(JSON.parse(init.body).template.name).toBe('shaddai_saludo_hxb368f1698e6c0f1ccc6ef761e5e5b242');
  });

  test('sin token o sin phone id: error claro y no llama a nadie', async () => {
    const fetch = jest.fn();
    const r = await meta.enviarPlantillaMeta({ to: '+573001234567', contentSid: SID, variables: vars },
      { env: { WHATSAPP_PROVIDER_315: 'meta' }, fetch });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/META_NO_CONFIGURADO.*META_WA_LINEA_315_PHONE_ID.*META_WA_ACCESS_TOKEN/);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('SID sin mapeo: error claro y no llama a nadie', async () => {
    const fetch = jest.fn();
    const r = await meta.enviarPlantillaMeta({ to: '+573001234567', contentSid: 'HXotra', variables: vars }, { env: ENV_META, fetch });
    expect(r.error).toMatch(/META_PLANTILLA_SIN_MAPEO/);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('429 se reintenta una vez', async () => {
    const fetch = jest.fn()
      .mockResolvedValueOnce(respuesta(429, { error: { code: 130429, message: 'rate' } }))
      .mockResolvedValueOnce(respuesta(200, { messages: [{ id: 'wamid.OK' }] }));
    const r = await meta.enviarPlantillaMeta({ to: '+573001234567', contentSid: SID, variables: vars }, { env: ENV_META, fetch, esperar: sinEspera });
    expect(r.ok).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test('error de datos (400) no se reintenta y devuelve el codigo de Meta', async () => {
    const fetch = jest.fn().mockResolvedValue(respuesta(400, { error: { code: 131031, message: 'Account locked' } }));
    const r = await meta.enviarPlantillaMeta({ to: '+573001234567', contentSid: SID, variables: vars }, { env: ENV_META, fetch, esperar: sinEspera });
    expect(r).toEqual({ ok: false, error: 'Account locked', code: 131031 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('timeout no se reintenta (podria duplicar)', async () => {
    const e = new Error('t'); e.name = 'TimeoutError';
    const fetch = jest.fn().mockRejectedValue(e);
    const r = await meta.enviarPlantillaMeta({ to: '+573001234567', contentSid: SID, variables: vars }, { env: ENV_META, fetch, esperar: sinEspera });
    expect(r).toEqual({ ok: false, error: 'Timeout de Meta' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('whatsapp-sender.enviarInvitacion elige el proveedor', () => {
  const ENV_ORIGINAL = process.env;
  const fetchOriginal = global.fetch;
  afterEach(() => {
    process.env = ENV_ORIGINAL;
    global.fetch = fetchOriginal;
    jest.resetModules();
  });

  function cargar(env) {
    jest.resetModules();
    process.env = {
      ...ENV_ORIGINAL,
      TWILIO_ACCOUNT_SID: 'ACprueba',
      TWILIO_AUTH_TOKEN: 'x',
      TWILIO_TEMPLATE_BRS_INVITACION: SID,
      ...env,
    };
    global.fetch = jest.fn().mockResolvedValue(respuesta(200, { sid: 'SMtwilio', status: 'queued', messages: [{ id: 'wamid.X' }] }));
    return require('../services/whatsapp-sender');
  }
  const invitar = (s) => s.enviarInvitacion({ telefono: '3001234567', nombre: 'Maria', empresa: 'SITEL', token: 'tok123' });

  test('sin interruptor: sale por Twilio exactamente como antes', async () => {
    const s = cargar({ TWILIO_WHATSAPP_FROM: FROM_315, WHATSAPP_PROVIDER_315: '' });
    const r = await invitar(s);
    expect(r).toEqual({ ok: true, sid: 'SMtwilio', status: 'queued' });
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/ACprueba/Messages.json');
    const form = new URLSearchParams(init.body.toString());
    expect(form.get('From')).toBe(FROM_315);
    expect(form.get('To')).toBe('whatsapp:+573001234567');
    expect(JSON.parse(form.get('ContentVariables'))).toEqual({ 1: 'Maria', 2: 'SITEL', 3: 'tok123' });
  });

  test('con meta y remitente 315: sale por Meta', async () => {
    const s = cargar({ TWILIO_WHATSAPP_FROM: FROM_315, ...ENV_META });
    const r = await invitar(s);
    expect(r).toEqual({ ok: true, sid: 'wamid.X', status: 'accepted' });
    expect(global.fetch.mock.calls[0][0]).toBe('https://graph.facebook.com/v21.0/111222333/messages');
  });

  test('con meta pero otro remitente (app brs): sigue por Twilio', async () => {
    const s = cargar({ TWILIO_WHATSAPP_FROM: 'whatsapp:+15559533027', ...ENV_META });
    await invitar(s);
    expect(global.fetch.mock.calls[0][0]).toMatch(/^https:\/\/api\.twilio\.com\//);
  });
});
