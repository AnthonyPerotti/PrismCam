const { DatavideoProtocol } = require('./protocols/datavideo');
const { OnvifProtocol } = require('./protocols/onvif');
const { ViscaProtocol } = require('./protocols/visca');
const fs = require('fs');
const { CONFIG_PATH } = require('./paths');

/** Campos opcionais de conexão que o usuário pode definir por câmera. */
const OPTIONAL_FIELDS = ['viscaTransport', 'viscaPort', 'viscaAddress', 'onvifPort', 'onvifPath', 'rtspMain', 'rtspSub'];

function pickOptions(source) {
  const out = {};
  for (const k of OPTIONAL_FIELDS) {
    if (source[k] === undefined) continue;
    const v = typeof source[k] === 'string' ? source[k].trim() : source[k];
    out[k] = v === '' ? undefined : v;
  }
  return out;
}

class CameraManager {
  constructor() {
    this.cameras = new Map();
    const onvif = new OnvifProtocol();
    this.protocols = {
      datavideo: new DatavideoProtocol(),
      onvif,
      // Nome antigo, mantido para câmeras cadastradas em versões anteriores
      'generic-onvif': onvif,
      visca: new ViscaProtocol()
    };
    this.loadConfig();
  }

  loadConfig() {
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
        if (data.cameras) {
          for (const cam of data.cameras) {
            if (cam.type === 'generic-onvif') cam.type = 'onvif';
            this.cameras.set(cam.id, cam);
          }
        }
      }
    } catch (err) {
      console.log('Nenhuma configuração anterior encontrada, iniciando limpo.');
    }
  }

  saveConfig() {
    try {
      const data = {
        cameras: Array.from(this.cameras.values())
      };
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {
      console.error('Erro ao salvar configuração:', err.message);
    }
  }

  generateId() {
    return `cam-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
  }

  getProtocol(type) {
    return this.protocols[type] || this.protocols['datavideo'];
  }

  /** Câmera sem a senha, para mandar à interface. */
  _public(cam) {
    return { ...cam, password: '***' };
  }

  getAll() {
    return Array.from(this.cameras.values()).map((cam) => this._public(cam));
  }

  get(id) {
    return this.cameras.get(id);
  }

  /**
   * URL RTSP final de uma câmera: a URL definida pelo usuário (ou descoberta via ONVIF)
   * tem prioridade sobre o padrão do protocolo. Usuário e senha são inseridos se faltarem.
   */
  getStreamUrl(camera, quality = 'hd') {
    const custom = quality === 'sd' ? camera.rtspSub || camera.rtspMain : camera.rtspMain;
    const url = custom || this.getProtocol(camera.type).getRtspUrl(camera, quality);
    try {
      const u = new URL(url);
      if (!u.username && camera.username) {
        u.username = camera.username;
        u.password = camera.password || '';
      }
      return u.toString();
    } catch (e) {
      return url;
    }
  }

  async add({ ip, name, username, password, type, ...rest }) {
    const id = this.generateId();
    const camera = {
      id,
      ip,
      name,
      username,
      password,
      type: type === 'generic-onvif' ? 'onvif' : type || 'datavideo',
      ...pickOptions(rest),
      status: 'desconectado',
      addedAt: new Date().toISOString()
    };

    this.cameras.set(id, camera);
    this.saveConfig();

    // Testa conexão ao adicionar (no ONVIF isso também descobre as URLs de vídeo)
    let test = null;
    try {
      test = await this.testConnection(id);
    } catch (err) {
      camera.status = 'erro';
      test = { connected: false, message: err.message };
    }

    return { ...this._public(camera), test };
  }

  /** Edita nome, credenciais e opções de conexão de uma câmera. */
  async update(id, changes) {
    const camera = this.cameras.get(id);
    if (!camera) throw new Error('Câmera não encontrada');
    for (const k of ['ip', 'name', 'username', 'type']) {
      if (typeof changes[k] === 'string' && changes[k].trim()) camera[k] = changes[k].trim();
    }
    // Senha só muda se vier preenchida (a interface recebe "***")
    if (typeof changes.password === 'string' && changes.password && changes.password !== '***') {
      camera.password = changes.password;
    }
    Object.assign(camera, pickOptions(changes));
    for (const k of OPTIONAL_FIELDS) if (camera[k] === undefined) delete camera[k];
    this.saveConfig();
    let test = null;
    try {
      test = await this.testConnection(id);
    } catch (err) {
      test = { connected: false, message: err.message };
    }
    return { ...this._public(camera), test };
  }

  remove(id) {
    const success = this.cameras.delete(id);
    if (success) {
      this.saveConfig();
    }
    return success;
  }

  /** Aplica dados que o protocolo descobriu (URLs de vídeo, presets ONVIF) e salva. */
  _applyUpdates(camera, result) {
    if (result && result.updates && Object.keys(result.updates).length) {
      Object.assign(camera, result.updates);
      this.saveConfig();
    }
    if (result) delete result.updates;
    return result;
  }

  async testConnection(id) {
    const camera = this.cameras.get(id);
    if (!camera) {
      throw new Error('Câmera não encontrada');
    }

    const protocol = this.getProtocol(camera.type);
    try {
      const result = await protocol.testConnection(camera);
      camera.status = result.connected ? 'conectado' : 'erro';
      this._applyUpdates(camera, result);
      this.saveConfig();
      return { connected: result.connected, message: result.message };
    } catch (err) {
      camera.status = 'erro';
      this.saveConfig();
      throw err;
    }
  }

  async _run(id, method, ...args) {
    const camera = this.cameras.get(id);
    if (!camera) throw new Error('Câmera não encontrada');
    const protocol = this.getProtocol(camera.type);
    return this._applyUpdates(camera, await protocol[method](camera, ...args));
  }

  ptzMove(id, direction, panSpeed = 12, tiltSpeed = 10) {
    return this._run(id, 'ptzMove', direction, panSpeed, tiltSpeed);
  }

  ptzStop(id) {
    return this._run(id, 'ptzStop');
  }

  ptzZoom(id, action, speed = 4) {
    return this._run(id, 'ptzZoom', action, speed);
  }

  ptzFocus(id, action, speed = 4) {
    return this._run(id, 'ptzFocus', action, speed);
  }

  ptzHome(id) {
    return this._run(id, 'ptzHome');
  }

  ptzSetPreset(id, preset) {
    return this._run(id, 'ptzSetPreset', preset);
  }

  ptzGotoPreset(id, preset) {
    return this._run(id, 'ptzGotoPreset', preset);
  }

  async getSnapshot(id) {
    const camera = this.cameras.get(id);
    if (!camera) throw new Error('Câmera não encontrada');
    const protocol = this.getProtocol(camera.type);
    return await protocol.getSnapshot(camera);
  }
}

module.exports = { CameraManager, OPTIONAL_FIELDS };
