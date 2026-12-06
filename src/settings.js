const fs = require('fs');
const { SETTINGS_PATH } = require('./paths');

const DEFAULTS = {
  updates: {
    autoCheck: true,
    autoInstall: true
  },
  tracking: {
    // Zona morta: quanto a pessoa pode sair do centro (fração da imagem) sem mover a câmera
    deadzone: 0.1,
    // Velocidade máxima de pan/tilt usada pelo tracking (escala 1-24 da interface)
    maxSpeed: 10,
    // Altura do enquadramento: onde o rosto/peito deve ficar (0 = topo, 1 = base)
    framingY: 0.35,
    // Confiança mínima da detecção
    minScore: 0.45
  }
};

function deepMerge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(base[k] || {}, v) : v;
  }
  return out;
}

let current = DEFAULTS;
try {
  if (fs.existsSync(SETTINGS_PATH)) {
    current = deepMerge(DEFAULTS, JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8')));
  }
} catch (err) {
  console.warn('[Settings] settings.json inválido, usando padrões:', err.message);
}

function get() {
  return current;
}

function update(patch) {
  current = deepMerge(current, patch);
  try {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(current, null, 2), 'utf-8');
  } catch (err) {
    console.error('[Settings] Erro ao salvar:', err.message);
  }
  return current;
}

module.exports = { get, update };
