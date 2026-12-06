/**
 * Gera o PrismCam.exe e o instalador (Windows).
 *
 *   npm run build                      -> usa a versão do package.json
 *   npm run build -- --version 1.0.42  -> força uma versão (usado pelo GitHub Actions)
 *   npm run build -- --no-installer    -> só monta dist/PrismCam (sem rodar o Inno Setup)
 *
 * Resultado:
 *   dist/PrismCam/PrismCam.exe            executável (Node.js SEA) que inicia o servidor
 *   dist/PrismCam/app/                    código, interface, modelo e dependências
 *   dist/PrismCam-Setup-<versao>.exe      instalador
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const STAGE = path.join(DIST, 'PrismCam');
const APP = path.join(STAGE, 'app');
const EXE = path.join(STAGE, 'PrismCam.exe');
// Constante definida pelo Node.js para executáveis SEA
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
const version = argValue('--version') || pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Versão inválida: ${version} (use o formato 1.2.3)`);
  process.exit(1);
}

function step(msg) {
  console.log(`\n> ${msg}`);
}

function run(cmd, cmdArgs, opts = {}) {
  execFileSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
}

function copy(rel) {
  const src = path.join(ROOT, rel);
  if (fs.existsSync(src)) fs.cpSync(src, path.join(APP, rel), { recursive: true });
}

function findIscc() {
  const candidates = [
    process.env.ISCC,
    path.join(process.env['ProgramFiles(x86)'] || '', 'Inno Setup 6', 'ISCC.exe'),
    path.join(process.env.ProgramFiles || '', 'Inno Setup 6', 'ISCC.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe')
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

(async () => {
  if (process.platform !== 'win32') {
    console.error('O build do .exe precisa ser feito no Windows.');
    process.exit(1);
  }

  console.log(`PrismCam build v${version} (Node ${process.version})`);

  step('Limpando dist/');
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(APP, { recursive: true });

  step('Modelo de detecção de pessoas');
  if (!fs.existsSync(path.join(ROOT, 'models', 'coco-ssd', 'model.json'))) {
    run(process.execPath, [path.join(ROOT, 'scripts', 'fetch-models.js')]);
  }

  step('Copiando arquivos do aplicativo');
  ['src', 'public', 'models', 'package-lock.json', 'LICENSE'].forEach(copy);
  fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify({ ...pkg, version }, null, 2));

  step('Instalando dependências de produção');
  run('npm ci --omit=dev --no-audit --no-fund', [], { cwd: APP, shell: true });

  step('Gerando executável (Node.js Single Executable Application)');
  const blob = path.join(DIST, 'sea-prep.blob');
  const seaConfig = path.join(DIST, 'sea-config.json');
  fs.writeFileSync(
    seaConfig,
    JSON.stringify({
      main: path.join(ROOT, 'installer', 'launcher.js'),
      output: blob,
      disableExperimentalSEAWarning: true
    })
  );
  run(process.execPath, ['--experimental-sea-config', seaConfig]);
  fs.copyFileSync(process.execPath, EXE);

  // Ícone e informações de versão (antes de injetar o script)
  const rceditMod = require('rcedit');
  const rcedit = rceditMod.rcedit || rceditMod.default || rceditMod;
  await rcedit(EXE, {
    icon: path.join(ROOT, 'installer', 'icon.ico'),
    'file-version': version,
    'product-version': version,
    'version-string': {
      ProductName: 'PrismCam',
      FileDescription: 'PrismCam - Controle PTZ e Captura de Câmeras IP',
      CompanyName: 'Anthony Perotti',
      LegalCopyright: `Copyright (c) ${new Date().getFullYear()} Anthony Perotti`,
      OriginalFilename: 'PrismCam.exe',
      InternalName: 'PrismCam'
    }
  });

  run(process.execPath, [
    require.resolve('postject/dist/cli.js'),
    EXE,
    'NODE_SEA_BLOB',
    blob,
    '--sentinel-fuse',
    SEA_FUSE,
    '--overwrite'
  ]);
  fs.rmSync(blob, { force: true });
  fs.rmSync(seaConfig, { force: true });

  if (args.includes('--no-installer')) {
    console.log(`\nPronto: ${EXE}`);
    return;
  }

  step('Gerando instalador (Inno Setup)');
  const iscc = findIscc();
  if (!iscc) {
    console.error('Inno Setup 6 não encontrado. Instale em https://jrsoftware.org/isdl.php ou defina a variável ISCC.');
    process.exit(1);
  }
  run(iscc, [
    '/Q',
    `/DAppVersion=${version}`,
    `/DSourceDir=${STAGE}`,
    `/DOutputDir=${DIST}`,
    path.join(ROOT, 'installer', 'PrismCam.iss')
  ]);

  const setup = path.join(DIST, `PrismCam-Setup-${version}.exe`);
  const sizeMb = (fs.statSync(setup).size / 1024 / 1024).toFixed(1);
  console.log(`\nPronto: ${setup} (${sizeMb} MB)`);
})().catch((err) => {
  console.error('\nFalha no build:', err.message);
  process.exit(1);
});
