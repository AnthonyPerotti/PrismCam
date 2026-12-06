/**
 * Atualização automática pelo GitHub Releases.
 *
 * Fluxo:
 *   - Consulta a última release do repositório (na inicialização e a cada 6 horas).
 *   - Se houver versão nova, baixa o instalador para a pasta de dados e confere o SHA-256.
 *   - Instala sozinho quando o PrismCam está ocioso (sem streams abertos nem tracking ligado),
 *     para nunca derrubar uma transmissão no meio. Também dá para instalar na hora pela interface.
 *   - O instalador roda em modo silencioso, substitui os arquivos e reabre o PrismCam.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { VERSION, REPOSITORY, DATA_DIR, IS_PACKAGED } = require('./paths');
const settings = require('./settings');

// latest.json é publicado pelo workflow em cada release. O link "releases/latest/download"
// sempre aponta para a release mais nova e não conta no limite de 60 consultas/hora da API.
const MANIFEST_URL = `https://github.com/${REPOSITORY}/releases/latest/download/latest.json`;
const API_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const UPDATE_DIR = path.join(DATA_DIR, 'updates');
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const IDLE_CHECK_MS = 5 * 60 * 1000;
const ASSET_PATTERN = /setup.*\.exe$/i;
const PENDING_FILE = path.join(UPDATE_DIR, 'pending.json');

function parseVersion(v) {
  return String(v || '')
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
}

/** > 0 se a for mais nova que b. */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function request(url, { json = false, onResponse } = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': `PrismCam/${VERSION}`,
          Accept: json ? 'application/vnd.github+json' : 'application/octet-stream'
        },
        timeout: 15000
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
          res.resume();
          return resolve(request(res.headers.location, { json, onResponse }, redirects - 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`GitHub respondeu HTTP ${res.statusCode}`));
        }
        if (onResponse) return onResponse(res, resolve, reject);
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf-8');
          try {
            resolve(json ? JSON.parse(body) : body);
          } catch (err) {
            reject(err);
          }
        });
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(new Error('Tempo esgotado ao falar com o GitHub')));
    req.on('error', reject);
  });
}

class Updater {
  /**
   * @param {() => boolean} isIdle informa se é seguro reiniciar o programa agora
   */
  constructor(isIdle) {
    this.isIdle = isIdle;
    this.state = 'idle'; // idle | checking | downloading | ready | installing | error | uptodate
    this.latest = null; // { version, notes, url, asset }
    this.progress = 0;
    this.error = null;
    this.lastCheck = null;
    this.downloadedFile = null;
    this.idleStreak = 0;
    this.timers = [];
  }

  start() {
    // Uma atualização já baixada numa sessão anterior é aplicada logo na abertura,
    // antes de alguém começar a usar as câmeras.
    if (this._installPendingOnStartup()) return;
    if (!settings.get().updates.autoCheck) return;
    this.timers.push(setTimeout(() => this.checkAndDownload(), 20 * 1000));
    this.timers.push(setInterval(() => this.checkAndDownload(), CHECK_INTERVAL_MS));
    this.timers.push(setInterval(() => this._maybeAutoInstall(), IDLE_CHECK_MS));
  }

  status() {
    return {
      current: VERSION,
      latest: this.latest ? this.latest.version : null,
      notes: this.latest ? this.latest.notes : null,
      releaseUrl: this.latest ? this.latest.url : null,
      available: !!this.latest && compareVersions(this.latest.version, VERSION) > 0,
      state: this.state,
      progress: this.progress,
      error: this.error,
      lastCheck: this.lastCheck,
      canInstall: IS_PACKAGED && process.platform === 'win32',
      settings: settings.get().updates
    };
  }

  /** Lê o latest.json da release mais nova. */
  async _fetchManifest() {
    const m = await request(MANIFEST_URL, { json: true });
    const base = `https://github.com/${REPOSITORY}/releases/download/v${m.version}/`;
    return {
      version: String(m.version),
      notes: m.notes || '',
      url: `https://github.com/${REPOSITORY}/releases/tag/v${m.version}`,
      asset: m.file ? { name: m.file, size: m.size || 0, url: base + encodeURIComponent(m.file), sha256: m.sha256 || null } : null
    };
  }

  /** Plano B: API do GitHub (limitada a 60 consultas/hora por IP sem login). */
  async _fetchFromApi() {
    const rel = await request(API_URL, { json: true });
    const asset = (rel.assets || []).find((a) => ASSET_PATTERN.test(a.name));
    return {
      version: String(rel.tag_name || '').replace(/^v/i, ''),
      notes: rel.body || '',
      url: rel.html_url,
      asset: asset
        ? {
            name: asset.name,
            size: asset.size,
            url: asset.browser_download_url,
            sha256: asset.digest && asset.digest.startsWith('sha256:') ? asset.digest.slice(7) : null
          }
        : null
    };
  }

  async check() {
    this.state = 'checking';
    this.error = null;
    try {
      try {
        this.latest = await this._fetchManifest();
      } catch (manifestErr) {
        try {
          this.latest = await this._fetchFromApi();
        } catch (apiErr) {
          // 404 nos dois: o repositório ainda não tem nenhuma release publicada
          if (/HTTP 404/.test(manifestErr.message) && /HTTP 404/.test(apiErr.message)) {
            throw new Error('Nenhuma versão publicada no GitHub ainda');
          }
          if (/HTTP 403/.test(apiErr.message)) throw new Error('Limite de consultas ao GitHub atingido, tentando mais tarde');
          throw apiErr;
        }
      }
      this.lastCheck = new Date().toISOString();
      const newer = compareVersions(this.latest.version, VERSION) > 0;
      this.state = newer ? 'idle' : 'uptodate';
      if (newer) console.log(`[Updater] Nova versão disponível: ${this.latest.version} (atual ${VERSION})`);
      return this.status();
    } catch (err) {
      this.state = 'error';
      this.error = err.message;
      return this.status();
    }
  }

  async download() {
    const asset = this.latest && this.latest.asset;
    if (!asset) throw new Error('A release não tem instalador para baixar');
    fs.mkdirSync(UPDATE_DIR, { recursive: true });

    const target = path.join(UPDATE_DIR, asset.name);
    if (this.downloadedFile === target && fs.existsSync(target)) {
      this.state = 'ready';
      return target;
    }

    // Remove instaladores antigos (e o pending.json, que fica no mesmo lugar)
    for (const f of fs.readdirSync(UPDATE_DIR)) {
      try {
        fs.unlinkSync(path.join(UPDATE_DIR, f));
      } catch (e) {}
    }

    this.state = 'downloading';
    this.progress = 0;
    const partial = target + '.partial';
    const hash = crypto.createHash('sha256');

    await request(asset.url, {
      onResponse: (res, resolve, reject) => {
        const total = parseInt(res.headers['content-length'], 10) || asset.size || 0;
        let received = 0;
        const out = fs.createWriteStream(partial);
        res.on('data', (c) => {
          received += c.length;
          hash.update(c);
          if (total) this.progress = Math.round((received / total) * 100);
        });
        res.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        res.pipe(out);
      }
    });

    const digest = hash.digest('hex');
    if (asset.sha256 && digest.toLowerCase() !== asset.sha256.toLowerCase()) {
      fs.unlinkSync(partial);
      throw new Error('O instalador baixado não confere com o SHA-256 da release');
    }
    fs.renameSync(partial, target);
    fs.writeFileSync(PENDING_FILE, JSON.stringify({ version: this.latest.version, file: target }), 'utf-8');
    this.downloadedFile = target;
    this.state = 'ready';
    this.progress = 100;
    console.log(`[Updater] Versão ${this.latest.version} baixada e pronta para instalar`);
    return target;
  }

  async checkAndDownload() {
    if (['downloading', 'installing'].includes(this.state)) return this.status();
    await this.check();
    const st = this.status();
    if (st.available && st.canInstall && settings.get().updates.autoInstall) {
      try {
        await this.download();
      } catch (err) {
        this.state = 'error';
        this.error = err.message;
      }
    }
    return this.status();
  }

  _installPendingOnStartup() {
    try {
      if (!fs.existsSync(PENDING_FILE)) return false;
      const pending = JSON.parse(fs.readFileSync(PENDING_FILE, 'utf-8'));
      if (compareVersions(pending.version, VERSION) <= 0 || !fs.existsSync(pending.file)) {
        // Já está nessa versão (ou mais nova): limpa os restos da atualização
        fs.rmSync(UPDATE_DIR, { recursive: true, force: true });
        return false;
      }
      if (!IS_PACKAGED || process.platform !== 'win32' || !settings.get().updates.autoInstall) return false;
      // Se já tentou instalar essa versão na abertura e o programa voltou na versão antiga,
      // o instalador falhou: não tenta de novo (evita um ciclo de abrir e fechar).
      if (pending.startupAttempted) {
        console.warn(`[Updater] A instalação da v${pending.version} não concluiu; será baixada de novo depois.`);
        fs.rmSync(UPDATE_DIR, { recursive: true, force: true });
        return false;
      }
      fs.writeFileSync(PENDING_FILE, JSON.stringify({ ...pending, startupAttempted: true }), 'utf-8');
      this.latest = { version: pending.version, notes: '', url: null, asset: null };
      this.downloadedFile = pending.file;
      this.install();
      return true;
    } catch (err) {
      console.warn('[Updater] Não foi possível aplicar a atualização pendente:', err.message);
      return false;
    }
  }

  _maybeAutoInstall() {
    if (this.state !== 'ready' || !settings.get().updates.autoInstall) return;
    // Exige duas verificações ociosas seguidas (~10 min sem uso) antes de reiniciar
    this.idleStreak = this.isIdle() ? this.idleStreak + 1 : 0;
    if (this.idleStreak >= 2) this.install();
  }

  /** Executa o instalador em modo silencioso e encerra o PrismCam para liberar os arquivos. */
  install() {
    if (!IS_PACKAGED || process.platform !== 'win32') {
      throw new Error('A instalação automática só funciona na versão instalada (PrismCam.exe)');
    }
    if (!this.downloadedFile || !fs.existsSync(this.downloadedFile)) {
      throw new Error('Nenhuma atualização baixada');
    }
    this.state = 'installing';
    console.log('[Updater] Instalando atualização e reiniciando...');

    // Espera alguns segundos (o PrismCam já terá fechado) e roda o instalador silencioso
    const cmd = `ping -n 4 127.0.0.1 >nul & "${this.downloadedFile}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /RELAUNCH=1`;
    const child = spawn('cmd.exe', ['/d', '/c', cmd], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true
    });
    child.unref();
    setTimeout(() => process.exit(0), 500);
  }

  stop() {
    this.timers.forEach((t) => clearTimeout(t));
    this.timers = [];
  }
}

module.exports = { Updater, compareVersions };
