const fs = require('fs');
const os = require('os');
const path = require('path');

/** Pasta raiz do aplicativo (onde ficam src/, public/, package.json). */
const APP_ROOT = path.join(__dirname, '..');

/**
 * Pasta de dados do usuário (configurações, câmeras, modelos baixados).
 * Fica fora da pasta do programa para sobreviver às atualizações.
 */
function resolveDataDir() {
  if (process.env.PRISMCAM_DATA) return process.env.PRISMCAM_DATA;
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'PrismCam');
  }
  return path.join(os.homedir(), '.prismcam');
}

const DATA_DIR = resolveDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });

const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

// Migra o config.json antigo (que ficava na pasta do projeto) para a pasta de dados
const LEGACY_CONFIG = path.join(APP_ROOT, 'config.json');
if (!fs.existsSync(CONFIG_PATH) && fs.existsSync(LEGACY_CONFIG)) {
  try {
    fs.copyFileSync(LEGACY_CONFIG, CONFIG_PATH);
    console.log(`[PrismCam] Configuração migrada para ${CONFIG_PATH}`);
  } catch (err) {
    console.warn('[PrismCam] Não foi possível migrar o config.json antigo:', err.message);
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf-8'));

/** true quando rodando a partir da versão instalada (PrismCam.exe). */
const IS_PACKAGED = process.env.PRISMCAM_PACKAGED === '1';

module.exports = {
  APP_ROOT,
  DATA_DIR,
  CONFIG_PATH,
  SETTINGS_PATH,
  VERSION: pkg.version,
  REPOSITORY: 'AnthonyPerotti/PrismCam',
  IS_PACKAGED
};
