/**
 * Ponto de entrada do PrismCam.exe (Node.js Single Executable Application).
 *
 * O executável é o próprio Node.js com este script embutido. Ele só prepara o
 * ambiente e carrega o servidor da pasta "app" ao lado do .exe. Assim uma
 * atualização troca apenas os arquivos da pasta app e o PrismCam.exe.
 */
const path = require('path');
const { createRequire } = require('module');

const appDir = path.join(path.dirname(process.execPath), 'app');
process.env.PRISMCAM_PACKAGED = '1';
process.chdir(appDir);

process.title = 'PrismCam';
createRequire(path.join(appDir, 'src', 'server.js'))('./server.js');
