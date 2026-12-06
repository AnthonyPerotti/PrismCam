const net = require('net');
const dgram = require('dgram');

/**
 * Protocolo VISCA over IP
 *
 * Compatível com a maioria das câmeras PTZ de mercado (PTZOptics, Sony, Lumens, Marshall,
 * BirdDog, Avonic, Minrray/OEMs chineses, Datavideo e outras).
 *
 * Transportes suportados (campo camera.viscaTransport):
 *   - 'tcp'  : bytes VISCA puros sobre TCP            (porta padrão 5678)
 *   - 'udp'  : bytes VISCA puros sobre UDP            (porta padrão 1259)
 *   - 'sony' : UDP com cabeçalho VISCA-over-IP de 8 bytes (tipo, tamanho, sequência) (porta 52381)
 *
 * Endereço da câmera (camera.viscaAddress) padrão 1 => byte inicial 0x81.
 */

const DEFAULT_PORTS = { tcp: 5678, udp: 1259, sony: 52381 };
const REPLY_TIMEOUT_MS = 1500;
const ERROR_MESSAGES = {
  0x01: 'tamanho de mensagem inválido',
  0x02: 'erro de sintaxe (comando não suportado por esta câmera)',
  0x03: 'buffer de comandos cheio',
  0x04: 'comando cancelado',
  0x05: 'socket inexistente',
  0x41: 'comando não executável agora'
};

// Sony VISCA-over-IP: tipos de payload do cabeçalho
const SONY_COMMAND = 0x0100;
const SONY_INQUIRY = 0x0110;
const SONY_CONTROL = 0x0200;

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, Math.round(Number(v) || 0)));
}

/** Divide um buffer recebido em mensagens VISCA (cada uma termina em 0xFF). */
function splitMessages(buf) {
  const msgs = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0xff) {
      msgs.push(buf.subarray(start, i + 1));
      start = i + 1;
    }
  }
  return { msgs, rest: buf.subarray(start) };
}

/**
 * Conexão com uma câmera. Os comandos são enviados um de cada vez (fila), e cada um espera
 * pelo ACK/Completion da câmera, ou por um tempo limite, antes do próximo.
 */
class ViscaLink {
  constructor(host, port, transport) {
    this.host = host;
    this.port = port;
    this.transport = transport;
    this.socket = null;
    this.connecting = null;
    this.rx = Buffer.alloc(0);
    this.waiter = null; // { resolve, reject, inquiry, timer }
    this.queue = Promise.resolve();
    this.sequence = 1;
    this.sonyReady = false;
    this.repliesSeen = false;
  }

  _onData(data) {
    let payload = data;
    if (this.transport === 'sony') {
      // Remove o cabeçalho de 8 bytes das respostas (tipo 0x0111 = resposta VISCA, 0x0201 = controle)
      if (data.length < 8) return;
      const type = data.readUInt16BE(0);
      if (type === 0x0201) return; // confirmação do reset de sequência
      payload = data.subarray(8);
    }
    const { msgs, rest } = splitMessages(Buffer.concat([this.rx, payload]));
    this.rx = Buffer.from(rest);
    for (const m of msgs) this._handleMessage(m);
  }

  _handleMessage(msg) {
    this.repliesSeen = true;
    const w = this.waiter;
    if (!w || msg.length < 3) return;
    const kind = msg[1] & 0xf0;
    if (kind === 0x60) {
      const code = msg[2];
      this._finish(null, new Error(`Câmera recusou o comando: ${ERROR_MESSAGES[code] || `erro 0x${code.toString(16)}`}`));
    } else if (w.inquiry) {
      if (kind === 0x50) this._finish(msg);
    } else if (kind === 0x40 || kind === 0x50) {
      // Comando aceito (ACK) ou concluído: não precisamos esperar o movimento terminar
      this._finish(msg);
    }
  }

  _finish(msg, err) {
    const w = this.waiter;
    if (!w) return;
    clearTimeout(w.timer);
    this.waiter = null;
    if (err) w.reject(err);
    else w.resolve(msg);
  }

  _reset() {
    if (this.socket) {
      try {
        this.transport === 'tcp' ? this.socket.destroy() : this.socket.close();
      } catch (e) {}
    }
    this.socket = null;
    this.sonyReady = false;
    this.rx = Buffer.alloc(0);
  }

  _connect() {
    if (this.socket) return Promise.resolve();
    if (this.connecting) return this.connecting;

    this.connecting = new Promise((resolve, reject) => {
      if (this.transport === 'tcp') {
        const sock = net.createConnection({ host: this.host, port: this.port });
        sock.setNoDelay(true);
        const timer = setTimeout(() => {
          sock.destroy();
          reject(new Error(`Tempo esgotado conectando em ${this.host}:${this.port} (VISCA TCP)`));
        }, 3000);
        sock.once('connect', () => {
          clearTimeout(timer);
          this.socket = sock;
          resolve();
        });
        sock.on('data', (d) => this._onData(d));
        sock.on('error', (err) => {
          clearTimeout(timer);
          if (this.socket === sock) this._reset();
          this._finish(null, err);
          reject(new Error(`VISCA TCP ${this.host}:${this.port}: ${err.message}`));
        });
        sock.on('close', () => {
          if (this.socket === sock) this._reset();
        });
      } else {
        const sock = dgram.createSocket('udp4');
        sock.on('message', (d, rinfo) => {
          if (rinfo.address === this.host) this._onData(d);
        });
        sock.on('error', (err) => {
          if (this.socket === sock) this._reset();
          this._finish(null, err);
        });
        sock.bind(0, () => {
          this.socket = sock;
          resolve();
        });
      }
    }).finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  _write(bytes, inquiry) {
    if (this.transport === 'tcp') {
      this.socket.write(Buffer.from(bytes));
      return;
    }
    let packet = Buffer.from(bytes);
    if (this.transport === 'sony') {
      const header = Buffer.alloc(8);
      header.writeUInt16BE(inquiry ? SONY_INQUIRY : SONY_COMMAND, 0);
      header.writeUInt16BE(bytes.length, 2);
      header.writeUInt32BE(this.sequence++ >>> 0, 4);
      packet = Buffer.concat([header, packet]);
    }
    this.socket.send(packet, this.port, this.host);
  }

  /** Câmeras Sony pedem um reset do contador de sequência antes do primeiro comando. */
  _sonyHandshake() {
    if (this.transport !== 'sony' || this.sonyReady) return;
    const header = Buffer.alloc(8);
    header.writeUInt16BE(SONY_CONTROL, 0);
    header.writeUInt16BE(1, 2);
    header.writeUInt32BE(0, 4);
    this.socket.send(Buffer.concat([header, Buffer.from([0x01])]), this.port, this.host);
    this.sequence = 1;
    this.sonyReady = true;
  }

  /**
   * Envia um comando (ou consulta) e espera a resposta.
   * @returns {Promise<Buffer|null>} a resposta, ou null se a câmera não respondeu
   *          (algumas câmeras UDP não mandam ACK; o comando é considerado enviado)
   */
  send(bytes, { inquiry = false, requireReply = false } = {}) {
    const job = this.queue.then(async () => {
      await this._connect();
      this._sonyHandshake();
      return new Promise((resolve, reject) => {
        // Câmera que nunca respondeu (UDP sem ACK): não segura a fila esperando resposta
        const wait = inquiry || requireReply || this.repliesSeen || this.transport === 'tcp' ? REPLY_TIMEOUT_MS : 80;
        const timer = setTimeout(() => {
          this.waiter = null;
          if (requireReply || inquiry) reject(new Error(`A câmera ${this.host} não respondeu ao VISCA`));
          else resolve(null);
        }, wait);
        this.waiter = { resolve, reject, inquiry, timer };
        try {
          this._write(bytes, inquiry);
        } catch (err) {
          clearTimeout(timer);
          this.waiter = null;
          this._reset();
          reject(err);
        }
      });
    });
    // A fila continua mesmo se este comando falhar
    this.queue = job.catch(() => {});
    return job;
  }

  close() {
    this._reset();
  }
}

class ViscaProtocol {
  constructor() {
    this.name = 'visca';
    this.displayName = 'VISCA over IP';
    this.links = new Map();
  }

  _config(camera) {
    const transport = ['tcp', 'udp', 'sony'].includes(camera.viscaTransport) ? camera.viscaTransport : 'tcp';
    const port = parseInt(camera.viscaPort, 10) || DEFAULT_PORTS[transport];
    const address = clamp(camera.viscaAddress || 1, 1, 7);
    return { transport, port, address };
  }

  _link(camera) {
    const { transport, port } = this._config(camera);
    const key = `${camera.ip}:${port}:${transport}`;
    let link = this.links.get(key);
    if (!link) {
      link = new ViscaLink(camera.ip, port, transport);
      this.links.set(key, link);
    }
    return link;
  }

  /** Monta e envia: [0x80 + endereço, ...corpo, 0xFF] */
  async _cmd(camera, body, opts) {
    const { address } = this._config(camera);
    const reply = await this._link(camera).send([0x80 + address, ...body, 0xff], opts);
    return { success: true, reply: reply ? reply.toString('hex') : null };
  }

  async testConnection(camera) {
    const { transport, port } = this._config(camera);
    try {
      // CAM_PowerInq: consulta simples que toda câmera VISCA responde
      const res = await this._cmd(camera, [0x09, 0x04, 0x00], { inquiry: true });
      const state = res.reply && res.reply.slice(4, 6) === '02' ? 'ligada' : 'em espera';
      return { connected: true, message: `VISCA ${transport.toUpperCase()} ${camera.ip}:${port} respondeu (câmera ${state})` };
    } catch (err) {
      return { connected: false, message: err.message };
    }
  }

  async ptzMove(camera, direction, panSpeed = 12, tiltSpeed = 10) {
    const pan = { left: 0x01, right: 0x02 };
    const tilt = { up: 0x01, down: 0x02 };
    const d = String(direction || '');
    const panDir = d.includes('left') ? pan.left : d.includes('right') ? pan.right : 0x03;
    const tiltDir = d.includes('up') ? tilt.up : d.includes('down') ? tilt.down : 0x03;
    // Pan: 0x01-0x18 (1-24) e Tilt: 0x01-0x14 (1-20), as mesmas escalas da interface
    const vv = clamp(panSpeed, 1, 0x18);
    const ww = clamp(tiltSpeed, 1, 0x14);
    await this._cmd(camera, [0x01, 0x06, 0x01, vv, ww, panDir, tiltDir]);
    return { success: true, direction, panSpeed: vv, tiltSpeed: ww };
  }

  async ptzStop(camera) {
    await this._cmd(camera, [0x01, 0x06, 0x01, 0x01, 0x01, 0x03, 0x03]);
    return { success: true };
  }

  async ptzZoom(camera, action, speed = 4) {
    const p = clamp(speed, 0, 7);
    const value = action === 'zoomin' ? 0x20 | p : action === 'zoomout' ? 0x30 | p : 0x00;
    await this._cmd(camera, [0x01, 0x04, 0x07, value]);
    return { success: true, action };
  }

  async ptzFocus(camera, action, speed = 4) {
    const p = clamp(speed, 0, 7);
    switch (action) {
      case 'autofocus':
        await this._cmd(camera, [0x01, 0x04, 0x38, 0x02]);
        return { success: true, mode: 'auto' };
      case 'manualfocus':
        await this._cmd(camera, [0x01, 0x04, 0x38, 0x03]);
        return { success: true, mode: 'manual' };
      case 'focusnear':
      case 'focusfar':
        await this._cmd(camera, [0x01, 0x04, 0x38, 0x03]);
        await this._cmd(camera, [0x01, 0x04, 0x08, (action === 'focusfar' ? 0x20 : 0x30) | p]);
        return { success: true, action };
      case 'stop':
      case 'focusstop':
        await this._cmd(camera, [0x01, 0x04, 0x08, 0x00]);
        return { success: true, action: 'stop' };
      default:
        return { success: false, error: 'Ação de foco desconhecida' };
    }
  }

  async ptzHome(camera) {
    await this._cmd(camera, [0x01, 0x06, 0x04]);
    return { success: true, action: 'home' };
  }

  async ptzGotoPreset(camera, preset = 1) {
    const n = clamp(preset, 0, 0xff);
    await this._cmd(camera, [0x01, 0x04, 0x3f, 0x02, n]);
    return { success: true, preset: n, action: 'goto_preset' };
  }

  async ptzSetPreset(camera, preset = 1) {
    const n = clamp(preset, 0, 0xff);
    await this._cmd(camera, [0x01, 0x04, 0x3f, 0x01, n]);
    return { success: true, preset: n, action: 'set_preset' };
  }

  /**
   * VISCA não define vídeo: usa as URLs RTSP da câmera (campos rtspMain/rtspSub) ou o
   * padrão mais comum em câmeras PTZ (/1 principal, /2 secundário).
   */
  getRtspUrl(camera, quality = 'hd') {
    const user = camera.username ? `${encodeURIComponent(camera.username)}:${encodeURIComponent(camera.password || '')}@` : '';
    return `rtsp://${user}${camera.ip}:554/${quality === 'sd' ? '2' : '1'}`;
  }

  defaults() {
    return { ports: DEFAULT_PORTS };
  }
}

module.exports = { ViscaProtocol, DEFAULT_VISCA_PORTS: DEFAULT_PORTS };
