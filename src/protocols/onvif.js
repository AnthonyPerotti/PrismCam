const http = require('http');
const crypto = require('crypto');

/**
 * Protocolo ONVIF (Profile S / PTZ)
 *
 * Cliente SOAP próprio, sem dependências: descobre os serviços da câmera, lê os perfis de
 * mídia (URLs RTSP principal e secundária) e controla PTZ, presets, home e foco.
 *
 * Autenticação: WS-Security UsernameToken (PasswordDigest), com o relógio ajustado ao da
 * câmera. Se a câmera exigir, cai para HTTP Digest.
 *
 * Campos opcionais da câmera: onvifPort (padrão 80), onvifPath (padrão /onvif/device_service).
 */

const NS = {
  tds: 'http://www.onvif.org/ver10/device/wsdl',
  trt: 'http://www.onvif.org/ver10/media/wsdl',
  tptz: 'http://www.onvif.org/ver20/ptz/wsdl',
  timg: 'http://www.onvif.org/ver20/imaging/wsdl',
  tt: 'http://www.onvif.org/ver10/schema'
};

// ---------- Leitura de XML (sem parser externo; ignora prefixos de namespace) ----------

/** Conteúdo de todas as tags <prefixo:nome ...>...</prefixo:nome>, com seus atributos. */
function findAll(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push({ attrs: m[1] || '', body: m[2] || '' });
  return out;
}

function find(xml, name) {
  const all = findAll(xml, name);
  return all.length ? all[0] : null;
}

function text(xml, name) {
  const el = find(xml, name);
  return el ? decodeXml(el.body.trim()) : null;
}

function attr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)(?:[\\w-]+:)?${name}="([^"]*)"`).exec(attrs || '');
  return m ? decodeXml(m[1]) : null;
}

function decodeXml(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function esc(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

// ---------- Transporte SOAP ----------

function httpPost(url, body, headers, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port || 80,
        path: u.pathname + u.search,
        method: 'POST',
        headers: { 'Content-Length': Buffer.byteLength(body), ...headers },
        timeout
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf-8') }));
      }
    );
    req.on('timeout', () => req.destroy(new Error(`Tempo esgotado ao falar com ${u.hostname}`)));
    req.on('error', reject);
    req.end(body);
  });
}

function md5(s) {
  return crypto.createHash('md5').update(s).digest('hex');
}

/** Monta o cabeçalho Authorization para HTTP Digest (RFC 2617). */
function digestHeader(challenge, method, uri, user, pass) {
  const p = {};
  challenge.replace(/(\w+)="?([^",]*)"?/g, (_, k, v) => (p[k] = v));
  const cnonce = crypto.randomBytes(8).toString('hex');
  const nc = '00000001';
  const ha1 = md5(`${user}:${p.realm}:${pass}`);
  const ha2 = md5(`${method}:${uri}`);
  const qop = p.qop ? p.qop.split(',')[0].trim() : null;
  const response = qop ? md5(`${ha1}:${p.nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${p.nonce}:${ha2}`);
  let h = `Digest username="${user}", realm="${p.realm}", nonce="${p.nonce}", uri="${uri}", response="${response}"`;
  if (qop) h += `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
  if (p.opaque) h += `, opaque="${p.opaque}"`;
  return h;
}

class OnvifSession {
  constructor(camera) {
    this.camera = camera;
    this.port = parseInt(camera.onvifPort, 10) || 80;
    this.deviceUrl = `http://${camera.ip}:${this.port}${camera.onvifPath || '/onvif/device_service'}`;
    this.timeOffset = 0; // relógio da câmera - relógio local (ms)
    this.useHttpDigest = false;
    this.services = {};
    this.profiles = [];
    this.main = null;
    this.sub = null;
    this.presets = null; // [{ token, name }]
    this.ready = null;
  }

  _security() {
    const user = this.camera.username;
    if (!user || this.useHttpDigest) return '';
    const nonce = crypto.randomBytes(16);
    const created = new Date(Date.now() + this.timeOffset).toISOString().replace(/\.\d+Z$/, 'Z');
    const digest = crypto
      .createHash('sha1')
      .update(Buffer.concat([nonce, Buffer.from(created), Buffer.from(this.camera.password || '')]))
      .digest('base64');
    return `<s:Header><wsse:Security s:mustUnderstand="1" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"><wsse:UsernameToken><wsse:Username>${esc(user)}</wsse:Username><wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${digest}</wsse:Password><wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</wsse:Nonce><wsu:Created>${created}</wsu:Created></wsse:UsernameToken></wsse:Security></s:Header>`;
  }

  /** Envia uma requisição SOAP e devolve o XML do corpo da resposta. */
  async call(url, body, { auth = true } = {}) {
    const ns = Object.entries(NS).map(([k, v]) => `xmlns:${k}="${v}"`).join(' ');
    const envelope = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" ${ns}>${auth ? this._security() : ''}<s:Body>${body}</s:Body></s:Envelope>`;
    const headers = { 'Content-Type': 'application/soap+xml; charset=utf-8' };

    let res = await httpPost(url, envelope, headers);
    if (res.status === 401 && auth && this.camera.username && /digest/i.test(res.headers['www-authenticate'] || '')) {
      // A câmera quer HTTP Digest em vez de (ou além de) WS-Security
      const u = new URL(url);
      headers.Authorization = digestHeader(res.headers['www-authenticate'], 'POST', u.pathname + u.search, this.camera.username, this.camera.password || '');
      res = await httpPost(url, envelope, headers);
      if (res.status !== 401) this.useHttpDigest = true;
    }

    if (res.status === 401) throw new Error('ONVIF: usuário ou senha incorretos');
    const fault = find(res.body, 'Fault');
    if (fault) {
      const reason = text(fault.body, 'Text') || text(fault.body, 'faultstring') || 'erro desconhecido';
      const codes = findAll(fault.body, 'Value').map((v) => v.body).join(' ');
      if (/NotAuthorized|FailedAuthentication|not authorized|authenticat/i.test(`${codes} ${reason}`)) {
        throw new Error('ONVIF: usuário ou senha incorretos');
      }
      throw new Error(`ONVIF: ${reason}`);
    }
    if (res.status >= 400) throw new Error(`ONVIF: a câmera respondeu HTTP ${res.status}`);
    return res.body;
  }

  /** Descobre serviços, perfis e URLs de vídeo. Executado uma vez por sessão. */
  init() {
    if (!this.ready) {
      this.ready = this._init().catch((err) => {
        this.ready = null;
        throw err;
      });
    }
    return this.ready;
  }

  async _init() {
    // 1. Relógio da câmera (sem autenticação), para o digest do WS-Security ser aceito
    try {
      const xml = await this.call(this.deviceUrl, '<tds:GetSystemDateAndTime/>', { auth: false });
      const utc = find(xml, 'UTCDateTime');
      if (utc) {
        const n = (k) => parseInt(text(utc.body, k), 10);
        const camTime = Date.UTC(n('Year'), n('Month') - 1, n('Day'), n('Hour'), n('Minute'), n('Second'));
        if (!Number.isNaN(camTime)) this.timeOffset = camTime - Date.now();
      }
    } catch (err) {
      if (/ECONNREFUSED|EHOSTUNREACH|Tempo esgotado|ETIMEDOUT/.test(err.message)) {
        throw new Error(`ONVIF não respondeu em ${this.camera.ip}:${this.port}`);
      }
      // Algumas câmeras exigem autenticação até para o relógio; segue sem ajuste
    }

    // 2. Endereços dos serviços
    const caps = await this.call(this.deviceUrl, '<tds:GetCapabilities><tds:Category>All</tds:Category></tds:GetCapabilities>');
    for (const svc of ['Media', 'PTZ', 'Imaging']) {
      const el = find(caps, svc);
      const xaddr = el && text(el.body, 'XAddr');
      if (xaddr) this.services[svc] = this._fixHost(xaddr);
    }
    if (!this.services.Media) throw new Error('ONVIF: a câmera não informou o serviço de mídia');

    // 3. Perfis de mídia: o de maior resolução é o principal, o menor é o secundário
    const profXml = await this.call(this.services.Media, '<trt:GetProfiles/>');
    this.profiles = findAll(profXml, 'Profiles').map((p) => {
      const enc = find(p.body, 'VideoEncoderConfiguration');
      const res = enc && find(enc.body, 'Resolution');
      const w = res ? parseInt(text(res.body, 'Width'), 10) || 0 : 0;
      const h = res ? parseInt(text(res.body, 'Height'), 10) || 0 : 0;
      const vsc = find(p.body, 'VideoSourceConfiguration');
      return {
        token: attr(p.attrs, 'token'),
        name: text(p.body, 'Name'),
        pixels: w * h,
        resolution: w && h ? `${w}x${h}` : null,
        videoSource: vsc ? text(vsc.body, 'SourceToken') : null,
        hasPtz: !!find(p.body, 'PTZConfiguration')
      };
    });
    if (this.profiles.length === 0) throw new Error('ONVIF: nenhum perfil de mídia encontrado');
    const bySize = [...this.profiles].sort((a, b) => b.pixels - a.pixels);
    this.main = bySize[0];
    this.sub = bySize.length > 1 ? bySize[bySize.length - 1] : bySize[0];
    // O perfil usado para PTZ precisa ter configuração PTZ
    this.ptzProfile = this.profiles.find((p) => p.hasPtz) || this.main;

    // 4. URLs RTSP
    this.main.uri = await this._streamUri(this.main.token);
    this.sub.uri = this.sub === this.main ? this.main.uri : await this._streamUri(this.sub.token);
  }

  async _streamUri(token) {
    try {
      const xml = await this.call(
        this.services.Media,
        `<trt:GetStreamUri><trt:StreamSetup><tt:Stream>RTP-Unicast</tt:Stream><tt:Transport><tt:Protocol>RTSP</tt:Protocol></tt:Transport></trt:StreamSetup><trt:ProfileToken>${esc(token)}</trt:ProfileToken></trt:GetStreamUri>`
      );
      const uri = text(xml, 'Uri');
      return uri ? this._fixHost(uri) : null;
    } catch (err) {
      return null;
    }
  }

  /** Câmeras atrás de NAT às vezes informam o IP interno; usa o IP que o usuário cadastrou. */
  _fixHost(url) {
    try {
      const u = new URL(url);
      if (u.hostname !== this.camera.ip && /^(0\.0\.0\.0|127\.|localhost)/.test(u.hostname)) {
        u.hostname = this.camera.ip;
        return u.toString();
      }
      return url;
    } catch (e) {
      return url;
    }
  }

  ptz(body) {
    if (!this.services.PTZ) throw new Error('Esta câmera ONVIF não tem serviço PTZ');
    return this.call(this.services.PTZ, body);
  }

  imaging(body) {
    if (!this.services.Imaging) throw new Error('Esta câmera ONVIF não tem controle de imagem (foco)');
    return this.call(this.services.Imaging, body);
  }

  async getPresets(force = false) {
    if (this.presets && !force) return this.presets;
    const xml = await this.ptz(`<tptz:GetPresets><tptz:ProfileToken>${esc(this.ptzProfile.token)}</tptz:ProfileToken></tptz:GetPresets>`);
    this.presets = findAll(xml, 'Preset').map((p) => ({ token: attr(p.attrs, 'token'), name: text(p.body, 'Name') || '' }));
    return this.presets;
  }
}

class OnvifProtocol {
  constructor() {
    this.name = 'onvif';
    this.displayName = 'ONVIF';
    this.sessions = new Map();
  }

  /** Uma sessão por câmera; recriada se IP, porta ou credenciais mudarem. */
  async _session(camera) {
    const key = [camera.id, camera.ip, camera.onvifPort, camera.onvifPath, camera.username, camera.password].join('|');
    let s = this.sessions.get(camera.id);
    if (!s || s.key !== key) {
      s = new OnvifSession(camera);
      s.key = key;
      this.sessions.set(camera.id, s);
    }
    await s.init();
    return s;
  }

  async testConnection(camera) {
    try {
      this.sessions.delete(camera.id);
      const s = await this._session(camera);
      const ptz = s.services.PTZ ? 'com PTZ' : 'sem PTZ';
      const updates = {};
      if (s.main.uri) updates.rtspMain = s.main.uri;
      if (s.sub.uri) updates.rtspSub = s.sub.uri;
      return {
        connected: true,
        message: `ONVIF conectado (${ptz}, ${s.profiles.length} perfil(is), principal ${s.main.resolution || '?'})`,
        updates
      };
    } catch (err) {
      return { connected: false, message: err.message };
    }
  }

  async ptzMove(camera, direction, panSpeed = 12, tiltSpeed = 10) {
    const s = await this._session(camera);
    const d = String(direction || '');
    const vx = Math.min(1, Math.max(0.05, panSpeed / 24));
    const vy = Math.min(1, Math.max(0.05, tiltSpeed / 20));
    const x = d.includes('left') ? -vx : d.includes('right') ? vx : 0;
    const y = d.includes('up') ? vy : d.includes('down') ? -vy : 0;
    await s.ptz(
      `<tptz:ContinuousMove><tptz:ProfileToken>${esc(s.ptzProfile.token)}</tptz:ProfileToken><tptz:Velocity><tt:PanTilt x="${x.toFixed(3)}" y="${y.toFixed(3)}"/></tptz:Velocity></tptz:ContinuousMove>`
    );
    return { success: true, direction };
  }

  async ptzStop(camera) {
    const s = await this._session(camera);
    await s.ptz(
      `<tptz:Stop><tptz:ProfileToken>${esc(s.ptzProfile.token)}</tptz:ProfileToken><tptz:PanTilt>true</tptz:PanTilt><tptz:Zoom>true</tptz:Zoom></tptz:Stop>`
    );
    return { success: true };
  }

  async ptzZoom(camera, action, speed = 4) {
    const s = await this._session(camera);
    if (action !== 'zoomin' && action !== 'zoomout') {
      await s.ptz(
        `<tptz:Stop><tptz:ProfileToken>${esc(s.ptzProfile.token)}</tptz:ProfileToken><tptz:PanTilt>false</tptz:PanTilt><tptz:Zoom>true</tptz:Zoom></tptz:Stop>`
      );
      return { success: true, action: 'stop' };
    }
    const v = (Math.min(7, Math.max(0, speed)) + 1) / 8;
    await s.ptz(
      `<tptz:ContinuousMove><tptz:ProfileToken>${esc(s.ptzProfile.token)}</tptz:ProfileToken><tptz:Velocity><tt:Zoom x="${(action === 'zoomin' ? v : -v).toFixed(3)}"/></tptz:Velocity></tptz:ContinuousMove>`
    );
    return { success: true, action };
  }

  async ptzFocus(camera, action, speed = 4) {
    const s = await this._session(camera);
    const source = esc(s.ptzProfile.videoSource || s.main.videoSource || '');
    const setMode = (mode) =>
      s.imaging(
        `<timg:SetImagingSettings><timg:VideoSourceToken>${source}</timg:VideoSourceToken><timg:ImagingSettings><tt:Focus><tt:AutoFocusMode>${mode}</tt:AutoFocusMode></tt:Focus></timg:ImagingSettings><timg:ForcePersistence>true</timg:ForcePersistence></timg:SetImagingSettings>`
      );

    if (action === 'autofocus') {
      await setMode('AUTO');
      return { success: true, mode: 'auto' };
    }
    if (action === 'manualfocus') {
      await setMode('MANUAL');
      return { success: true, mode: 'manual' };
    }
    if (action === 'focusnear' || action === 'focusfar') {
      await setMode('MANUAL').catch(() => {});
      const v = ((Math.min(7, Math.max(0, speed)) + 1) / 8) * (action === 'focusfar' ? 1 : -1);
      await s.imaging(
        `<timg:Move><timg:VideoSourceToken>${source}</timg:VideoSourceToken><timg:Focus><tt:Continuous><tt:Speed>${v.toFixed(3)}</tt:Speed></tt:Continuous></timg:Focus></timg:Move>`
      );
      return { success: true, action };
    }
    if (action === 'stop' || action === 'focusstop') {
      await s.imaging(`<timg:Stop><timg:VideoSourceToken>${source}</timg:VideoSourceToken></timg:Stop>`);
      return { success: true, action: 'stop' };
    }
    return { success: false, error: 'Ação de foco desconhecida' };
  }

  async ptzHome(camera) {
    const s = await this._session(camera);
    await s.ptz(`<tptz:GotoHomePosition><tptz:ProfileToken>${esc(s.ptzProfile.token)}</tptz:ProfileToken></tptz:GotoHomePosition>`);
    return { success: true, action: 'home' };
  }

  /**
   * ONVIF identifica presets por token (texto), não por número. O número da interface é
   * associado a um token assim: mapeamento salvo pelo PrismCam > preset com nome "N" ou
   * "Preset N" > token igual a "N".
   */
  async _presetToken(s, camera, n) {
    const saved = camera.onvifPresets && camera.onvifPresets[n];
    if (saved) return saved;
    const list = await s.getPresets();
    const match = list.find((p) => p.name === String(n) || new RegExp(`^preset\\s*0*${n}$`, 'i').test(p.name) || p.token === String(n));
    return match ? match.token : null;
  }

  async ptzGotoPreset(camera, preset = 1) {
    const s = await this._session(camera);
    const n = parseInt(preset, 10) || 1;
    const token = (await this._presetToken(s, camera, n)) || String(n);
    await s.ptz(
      `<tptz:GotoPreset><tptz:ProfileToken>${esc(s.ptzProfile.token)}</tptz:ProfileToken><tptz:PresetToken>${esc(token)}</tptz:PresetToken></tptz:GotoPreset>`
    );
    return { success: true, preset: n, action: 'goto_preset' };
  }

  async ptzSetPreset(camera, preset = 1) {
    const s = await this._session(camera);
    const n = parseInt(preset, 10) || 1;
    const existing = await this._presetToken(s, camera, n);
    const xml = await s.ptz(
      `<tptz:SetPreset><tptz:ProfileToken>${esc(s.ptzProfile.token)}</tptz:ProfileToken><tptz:PresetName>Preset ${n}</tptz:PresetName>${existing ? `<tptz:PresetToken>${esc(existing)}</tptz:PresetToken>` : ''}</tptz:SetPreset>`
    );
    const token = text(xml, 'PresetToken') || existing;
    s.presets = null;
    // Lembra qual token corresponde a este número (salvo no config.json da câmera)
    const updates = token ? { onvifPresets: { ...(camera.onvifPresets || {}), [n]: token } } : undefined;
    return { success: true, preset: n, action: 'set_preset', updates };
  }

  /** URL RTSP: a descoberta via ONVIF (salva em rtspMain/rtspSub) ou um palpite comum. */
  getRtspUrl(camera, quality = 'hd') {
    const s = this.sessions.get(camera.id);
    const discovered = s && (quality === 'sd' ? s.sub && s.sub.uri : s.main && s.main.uri);
    if (discovered) return discovered;
    return `rtsp://${camera.ip}:554/${quality === 'sd' ? 'stream2' : 'stream1'}`;
  }
}

module.exports = { OnvifProtocol, _xml: { find, findAll, text, attr } };
