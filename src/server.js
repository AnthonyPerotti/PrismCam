const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { VERSION, DATA_DIR, IS_PACKAGED } = require('./paths');
const settings = require('./settings');
const { CameraManager } = require('./camera-manager');
const { NetworkScanner } = require('./network-scanner');
const StreamManager = require('./stream-manager');
const { TrackingManager } = require('./tracking/tracker');
const { Updater } = require('./updater');

const app = express();
const PORT = process.env.PORT || 3737;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// Instâncias globais
const cameraManager = new CameraManager();
const networkScanner = new NetworkScanner();
const streamManager = new StreamManager(cameraManager);
const trackingManager = new TrackingManager(cameraManager);
// Só atualiza sozinho quando ninguém está assistindo nenhuma câmera e o tracking está desligado
const updater = new Updater(
  () => streamManager.activeClientCount() === 0 && trackingManager.trackers.size === 0
);

// ============================================================
// ROTAS DA API
// ============================================================

// --- Sistema ---

app.get('/api/info', (req, res) => {
  res.json({ name: 'PrismCam', version: VERSION, packaged: IS_PACKAGED, dataDir: DATA_DIR, port: PORT });
});

app.get('/api/settings', (req, res) => {
  res.json(settings.get());
});

app.put('/api/settings', (req, res) => {
  const body = req.body || {};
  const patch = {};
  if (body.updates) {
    patch.updates = {};
    if (typeof body.updates.autoCheck === 'boolean') patch.updates.autoCheck = body.updates.autoCheck;
    if (typeof body.updates.autoInstall === 'boolean') patch.updates.autoInstall = body.updates.autoInstall;
  }
  if (body.tracking) {
    const t = body.tracking;
    const clamp = (v, min, max) => Math.min(max, Math.max(min, Number(v)));
    patch.tracking = {};
    if (t.deadzone !== undefined) patch.tracking.deadzone = clamp(t.deadzone, 0.02, 0.4);
    if (t.maxSpeed !== undefined) patch.tracking.maxSpeed = Math.round(clamp(t.maxSpeed, 1, 24));
    if (t.framingY !== undefined) patch.tracking.framingY = clamp(t.framingY, 0.1, 0.9);
    if (t.minScore !== undefined) patch.tracking.minScore = clamp(t.minScore, 0.2, 0.9);
  }
  const updated = settings.update(patch);
  trackingManager.applySettings();
  res.json(updated);
});

// --- Atualizações ---

app.get('/api/update', (req, res) => {
  res.json(updater.status());
});

app.post('/api/update/check', async (req, res) => {
  res.json(await updater.checkAndDownload());
});

app.post('/api/update/install', async (req, res) => {
  try {
    if (updater.state !== 'ready') await updater.download();
    res.json({ message: 'Instalando atualização, o PrismCam vai reiniciar em instantes.' });
    setTimeout(() => {
      try {
        updater.install();
      } catch (err) {
        console.error('[Updater]', err.message);
      }
    }, 300);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Tracking automático de pessoa ---

app.get('/api/tracking', (req, res) => {
  res.json(trackingManager.statusAll());
});

app.get('/api/tracking/:id', (req, res) => {
  res.json(trackingManager.status(req.params.id));
});

app.post('/api/tracking/:id/start', async (req, res) => {
  try {
    res.json(await trackingManager.start(req.params.id));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tracking/:id/stop', (req, res) => {
  trackingManager.stop(req.params.id);
  res.json(trackingManager.status(req.params.id));
});

// --- Câmeras ---

// Listar todas as câmeras configuradas
app.get('/api/cameras', (req, res) => {
  res.json({ cameras: cameraManager.getAll() });
});

// Adicionar câmera manualmente
app.post('/api/cameras', async (req, res) => {
  try {
    const { ip, name, username, password, type, ...options } = req.body;
    if (!ip) {
      return res.status(400).json({ error: 'IP é obrigatório' });
    }
    const camera = await cameraManager.add({
      ...options,
      ip,
      name: name || `Câmera ${ip}`,
      username: username || 'admin',
      password: password || 'admin',
      type: type || 'datavideo'
    });
    res.json({ camera });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Editar câmera (nome, IP, credenciais, protocolo e opções de conexão)
app.put('/api/cameras/:id', async (req, res) => {
  try {
    const camera = await cameraManager.update(req.params.id, req.body || {});
    res.json({ camera });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Remover câmera
app.delete('/api/cameras/:id', (req, res) => {
  trackingManager.stop(req.params.id);
  const success = cameraManager.remove(req.params.id);
  if (success) {
    res.json({ message: 'Câmera removida' });
  } else {
    res.status(404).json({ error: 'Câmera não encontrada' });
  }
});

// Testar conexão com câmera
app.post('/api/cameras/:id/test', async (req, res) => {
  try {
    const result = await cameraManager.testConnection(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Controle PTZ ---

// Mover câmera (pan/tilt)
app.post('/api/ptz/:id/move', async (req, res) => {
  try {
    const { direction, panSpeed, tiltSpeed } = req.body;
    const result = await cameraManager.ptzMove(req.params.id, direction, panSpeed, tiltSpeed);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Parar movimento
app.post('/api/ptz/:id/stop', async (req, res) => {
  try {
    const result = await cameraManager.ptzStop(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Zoom
app.post('/api/ptz/:id/zoom', async (req, res) => {
  try {
    const { action, speed } = req.body;
    const result = await cameraManager.ptzZoom(req.params.id, action, speed);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Focus
app.post('/api/ptz/:id/focus', async (req, res) => {
  try {
    const { action, speed } = req.body;
    const result = await cameraManager.ptzFocus(req.params.id, action, speed);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Home
app.post('/api/ptz/:id/home', async (req, res) => {
  try {
    const result = await cameraManager.ptzHome(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Presets
app.post('/api/ptz/:id/preset/set', async (req, res) => {
  try {
    const { preset } = req.body;
    const result = await cameraManager.ptzSetPreset(req.params.id, preset);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/ptz/:id/preset/goto', async (req, res) => {
  try {
    const { preset } = req.body;
    const result = await cameraManager.ptzGotoPreset(req.params.id, preset);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Snapshot / Stream ---

// Proxy de snapshot da câmera (para exibir no browser e usar no OBS)
app.get('/api/cameras/:id/snapshot', async (req, res) => {
  try {
    const quality = req.query.quality || 'hd';
    const imageBuffer = await streamManager.getSnapshot(req.params.id, quality);
    const isSvg = imageBuffer.toString('utf-8', 0, 50).includes('<svg');
    res.set('Content-Type', isSvg ? 'image/svg+xml' : 'image/jpeg');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(imageBuffer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// MJPEG stream em tempo real de ultrabaixa latência (Browser e OBS)
// Suporta ?quality=hd (padrão, 1080p) ou ?quality=sd (sub-stream)
app.get('/api/cameras/:id/mjpeg', (req, res) => {
  try {
    const quality = req.query.quality || 'hd';
    streamManager.pipeMjpeg(req.params.id, quality, req, res);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Alias amigável para stream ao vivo
app.get('/api/cameras/:id/live', (req, res) => {
  try {
    const quality = req.query.quality || 'hd';
    streamManager.pipeMjpeg(req.params.id, quality, req, res);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Endpoint dedicado para Fonte de Navegador do OBS Studio (100% Tela Cheia, sem bordas pretas)
app.get('/obs/camera/:id', (req, res) => {
  const camera = cameraManager.get(req.params.id);
  if (!camera) {
    return res.status(404).send('Câmera não encontrada');
  }

  const quality = req.query.quality || 'hd';
  const fit = req.query.fit || 'contain'; // 'contain' ou 'cover'

  res.send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>PrismCam OBS — ${camera.name}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #000;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: ${fit};
      display: block;
    }
  </style>
</head>
<body>
  <img id="stream" src="/api/cameras/${req.params.id}/mjpeg?quality=${quality}" alt="Stream da Câmera" />
  <script>
    const img = document.getElementById('stream');
    img.onerror = () => {
      setTimeout(() => {
        img.src = '/api/cameras/${req.params.id}/mjpeg?quality=${quality}&t=' + Date.now();
      }, 2000);
    };
  </script>
</body>
</html>`);
});

// Retorna informações de stream RTSP e OBS
app.get('/api/cameras/:id/stream-info', (req, res) => {
  const camera = cameraManager.get(req.params.id);
  if (!camera) {
    return res.status(404).json({ error: 'Câmera não encontrada' });
  }
  res.json({
    rtsp: cameraManager.getStreamUrl(camera, 'hd'),
    rtspSub: cameraManager.getStreamUrl(camera, 'sd'),
    obsBrowser: `http://localhost:${PORT}/obs/camera/${req.params.id}`,
    mjpeg: `http://localhost:${PORT}/api/cameras/${req.params.id}/mjpeg?quality=hd`,
    mjpegSd: `http://localhost:${PORT}/api/cameras/${req.params.id}/mjpeg?quality=sd`,
    snapshot: `http://localhost:${PORT}/api/cameras/${req.params.id}/snapshot`
  });
});

// --- Varredura de Rede ---

app.post('/api/scan', async (req, res) => {
  try {
    const { subnet, startIp, endIp } = req.body;
    res.json({ message: 'Varredura iniciada', scanId: networkScanner.startScan(subnet, startIp, endIp) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/scan/:scanId', (req, res) => {
  const status = networkScanner.getScanStatus(req.params.scanId);
  if (!status) {
    return res.status(404).json({ error: 'Scan não encontrado' });
  }
  res.json(status);
});

// Informações de interfaces de rede locais
app.get('/api/network-interfaces', (req, res) => {
  const interfaces = networkScanner.getAvailableInterfaces();
  const defaultSubnet = networkScanner.getLocalSubnet();
  res.json({ interfaces, defaultSubnet });
});

// --- Painel compacto para Docas Personalizadas do OBS ---
// Uso no OBS: Docas > Docas de Navegador Personalizadas > URL http://localhost:3737/dock
// Parâmetros opcionais: ?cam=<id> (abre já nessa câmera) e ?preview=0 (sem vídeo, mais leve)
app.get('/dock', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'dock.html'));
});

// --- Servir o frontend (compatível com Express 4 e 5) ---
app.use((req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// ============================================================
// INICIAR SERVIDOR
// ============================================================

const server = app.listen(PORT, () => {
  console.log('');
  console.log(`  PrismCam v${VERSION} — Controle PTZ & Captura de Câmeras IP`);
  console.log('  ---------------------------------------------------------');
  console.log(`  Painel:     http://localhost:${PORT}`);
  console.log(`  Dock OBS:   http://localhost:${PORT}/dock`);
  console.log(`  API:        http://localhost:${PORT}/api`);
  console.log(`  Dados:      ${DATA_DIR}`);
  console.log('');

  updater.start();

  // Depois de uma atualização automática não abre o navegador de novo
  if (process.argv.includes('--no-browser') || process.argv.includes('--updated')) return;

  // Abrir no navegador automaticamente
  (async () => {
    try {
      const open = (await import('open')).default;
      open(`http://localhost:${PORT}`);
    } catch (err) {
      console.log(`  Abra o navegador em: http://localhost:${PORT}`);
    }
  })();
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  [ERRO] A porta ${PORT} já está em uso. O PrismCam provavelmente já está aberto.`);
    console.error(`  Abra http://localhost:${PORT} no navegador.\n`);
    // Se já existe uma instância rodando, só abre o painel dela
    import('open').then((m) => m.default(`http://localhost:${PORT}`)).catch(() => {});
    setTimeout(() => process.exit(1), 1500);
    return;
  }
  throw err;
});

// Encerramento limpo: para câmeras em movimento e processos FFmpeg
function shutdown() {
  trackingManager.stopAll();
  streamManager.stopAll();
  updater.stop();
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// No Windows os processos FFmpeg filhos não morrem junto com o Node: encerra explicitamente
process.on('exit', () => {
  trackingManager.stopAll();
  streamManager.stopAll();
});
