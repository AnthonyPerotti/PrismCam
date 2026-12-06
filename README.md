# PrismCam

<p align="center">
  <img src="public/assets/icon.svg" alt="PrismCam Logo" width="130" height="130" />
</p>

<p align="center">
  <strong>Controle PTZ, varredura de rede e captura de câmeras IP para produção de vídeo e OBS Studio.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-v18%2B-2ea44f.svg" alt="Node.js" />
  <img src="https://img.shields.io/badge/OBS%20Studio-Compatível-8250df.svg" alt="OBS Studio" />
  <img src="https://img.shields.io/badge/Protocolos-Datavideo%20%7C%20VISCA%20%7C%20ONVIF-0969da.svg" alt="Datavideo, VISCA e ONVIF" />
  <img src="https://img.shields.io/badge/License-CC%20BY--NC%204.0-d97706.svg" alt="Licença CC BY-NC 4.0" />
</p>

---

## Sobre o Projeto

O **PrismCam** é uma aplicação para operadores de transmissão e produção ao vivo com câmeras PTZ conectadas em rede : Datavideo, qualquer câmera **ONVIF** e câmeras **VISCA over IP** (PTZOptics, Sony, Lumens, Marshall, AVer e similares).

Principais objetivos:
1. **Identificar câmeras:** Varredura automática na sub-rede local ou cadastro manual por IP.
2. **Streaming em tempo real no navegador:** Monitoramento com latência ultrabaixa com chaveamento entre resolução **HD (1080p Main Stream)** e **SD (Sub Stream)**.
3. **Controle PTZ completo:** Movimentação Pan/Tilt em 8 direções, velocidades independentes, Zoom, Foco manual/automático, Home e Presets de 1 a 9.
4. **Integração direta com OBS Studio:** Fontes de vídeo prontas para tela cheia (sem bordas pretas), RTSP e integração com o plugin de docas PTZ do OBS.

---

## Funcionalidades

- **Varredura de Rede:** Descobre câmeras IP conectadas à rede local automaticamente.
- **Cadastro Manual:** Adiciona câmeras com IP estático, porta e credenciais personalizadas. Câmeras cadastradas podem ser editadas a qualquer momento.
- **Três protocolos:**
  - **Datavideo:** CGI/AJAX nativo da linha Datavideo.
  - **ONVIF:** descobre sozinho os perfis e as URLs RTSP da câmera; PTZ contínuo, zoom, foco, home e presets. Autenticação WS-Security (corrigindo a diferença de relógio da câmera) com fallback para HTTP Digest.
  - **VISCA over IP:** TCP (porta 5678 padrão, 1259 na Datavideo), UDP puro (1259) ou UDP Sony com cabeçalho (52381). Endereço VISCA configurável (1–7).
- **URLs RTSP personalizadas:** Em "Avançado" no cadastro, para câmeras com caminhos de stream fora do padrão.
- **Vídeo ao Vivo (Navegador):** Conversão contínua RTSP para MJPEG com baixa latência, permitindo guiar movimentos em tempo real.
- **Seletor de Qualidade HD / SD:**
  - **HD:** Stream principal 1080p (`/live/av0`), com nitidez máxima para enquadramento e transmissão.
  - **SD:** Sub-stream otimizado (`/live/av1`), ultraleve para redes com menor largura de banda.
- **Controle PTZ:**
  - Movimentos Pan e Tilt em 8 direções com sliders de velocidade.
  - Zoom In/Out e Foco (+ / - manual e modo Auto).
  - Posição Home e chamada de Presets de 1 a 9.
  - Gravação de novos presets (1 a 255) diretamente pela interface.
- **Atalhos de Teclado:**
  - `WASD` ou `Setas direcionais`: Pan e Tilt contínuos.
  - `Q` / `E` ou `+` / `-`: Zoom.
  - `H` ou tecla `Home`: Retorno à posição Home.
  - Números `1` a `9` (linha superior ou teclado numérico Numpad): Chamada imediata do preset.
  - `Esc`: Libera o foco de campos de texto para reativar atalhos imediatamente.
- **Doca de Acesso Rápido no OBS:** Painel compacto (`/dock`) para as Docas de Navegador Personalizadas do OBS, com troca de câmera, direcional, zoom, presets (segure para gravar) e tracking.
- **Tracking Automático de Pessoa:** Detecta pessoas no vídeo (IA rodando localmente, sem internet) e move a câmera para manter a pessoa enquadrada. Atalho `T`.
- **Instalador para Windows:** `PrismCam-Setup.exe` instala sem pedir administrador e cria atalhos no Menu Iniciar e na Área de Trabalho.
- **Atualização Automática:** Verifica novas versões no GitHub, baixa e instala sozinho quando nenhuma câmera está em uso, sem derrubar transmissões.
- **Inicializador para Windows:** Arquivo `start.bat` para iniciar o programa com duplo clique sem precisar abrir o terminal.

---

## Tecnologias

- **Backend:** Node.js, Express, FFmpeg (via `@ffmpeg-installer/ffmpeg`), HTTP Proxy.
- **Frontend:** HTML5, CSS moderno (Dark Theme com design glassmorphic) e Vanilla JavaScript modular.
- **Protocolos:** Datavideo CGI/AJAX, ONVIF (SOAP 1.2), VISCA over IP (TCP/UDP), RTSP e MJPEG multipart streaming.

---

## Instalação e Execução

### Instalador (recomendado)

1. Baixe o **PrismCam-Setup-x.y.z.exe** na página de [Releases](https://github.com/AnthonyPerotti/PrismCam/releases/latest).
2. Execute o instalador (não precisa de administrador).
3. Abra o **PrismCam** pelo Menu Iniciar. O painel abre no navegador em `http://localhost:3737`.

O PrismCam se atualiza sozinho a partir daí. Configurações e câmeras ficam em `%APPDATA%\PrismCam` e são preservadas nas atualizações.

### A partir do código-fonte

#### Pré-requisitos
- [Node.js](https://nodejs.org/) versão 18 ou superior instalado.

#### Modo Rápido (Windows — 100% Automático)

Em qualquer computador com Windows (mesmo em PCs de estúdio ou transmissão que nunca tiveram ferramentas de código instaladas):

1. Dê um duplo clique no arquivo:
   ```cmd
   start.bat
   ```
2. O script detecta automaticamente se o Node.js já existe no sistema:
   - Se não existir, baixa e configura uma versão oficial portátil (Node.js LTS) na pasta local do projeto sem precisar de privilégios de administrador.
   - Instala as dependências e ferramentas de vídeo necessárias automaticamente.
3. O servidor é iniciado e o navegador padrão abre diretamente no painel: `http://localhost:3737`.

#### Modo Manual (Terminal)
```bash
git clone https://github.com/AnthonyPerotti/PrismCam.git
cd PrismCam
npm install
npm start
```

Acesse no navegador:
```
http://localhost:3737
```

---

## Integração com o OBS Studio

### Doca de Acesso Rápido (controle de todas as câmeras dentro do OBS)

1. No OBS Studio, abra **Docas → Docas de Navegador Personalizadas...**
2. Em **Nome da Doca**, digite `PrismCam`. Em **URL**, cole:
   ```
   http://localhost:3737/dock
   ```
3. Clique em **Aplicar** e encaixe a doca onde preferir.

Opções da URL:
- `?cam=<id-da-camera>` abre a doca já na câmera escolhida (as URLs prontas estão na aba **Integração OBS**).
- `?preview=0` esconde o vídeo, para uma doca mais leve.

Na doca, clique num preset para chamá-lo e segure por 1 segundo para gravar a posição atual nele.

### Tracking Automático de Pessoa

Ligue pelo botão **Tracking** (Controle PTZ ou doca) ou pela tecla `T`. O PrismCam analisa o sub-stream da câmera, detecta as pessoas em cena e move o PTZ para manter a pessoa escolhida enquadrada. Velocidade, zona morta, altura do enquadramento e confiança mínima ficam na aba **Configurações**.

A detecção usa o modelo COCO-SSD Lite do TensorFlow.js rodando localmente (WebAssembly), sem enviar imagens para lugar nenhum. Quem roda pelo código-fonte baixa o modelo (~18 MB) automaticamente no primeiro uso, ou antes com `npm run fetch-models`.

### 1. Captura de Vídeo (Fonte de Navegador — Sem Bordas Pretas)

Para evitar que o vídeo apareça com margens pretas no OBS:

1. No OBS Studio, adicione uma nova fonte do tipo **Navegador (Browser Source)**.
2. No campo **URL**, cole o link dedicado do PrismCam:
   ```
   http://localhost:3737/obs/camera/<id-da-camera>
   ```
3. Defina a **Largura** e **Altura** desejadas no OBS (ex: `1920` e `1080`).
4. Este endpoint ajusta o stream em tela cheia automaticamente sem cortes ou margens pretas.

> **Dica para URL MJPEG direta:** Se você usar a URL direta `http://localhost:3737/api/cameras/<id>/mjpeg?quality=hd`, configure a resolução no OBS para `1920x1080` e, no campo **CSS personalizado** do OBS, adicione:
> ```css
> body { margin: 0; background-color: rgba(0, 0, 0, 0); overflow: hidden; }
> img { width: 100%; height: 100%; object-fit: cover; }
> ```

### 2. Captura de Vídeo via RTSP (Fonte de Vídeo VLC)

1. Adicione uma fonte **Fonte de Vídeo VLC** ou **Fonte de Mídia**.
2. Desmarque a opção *Arquivo local*.
3. Insira o endereço RTSP fornecido na aba **Integração OBS**:
   - Datavideo HD (Main): `rtsp://<usuario>:<senha>@<ip>:554/live/av0`
   - Datavideo SD (Sub): `rtsp://<usuario>:<senha>@<ip>:554/live/av1`
4. Ajuste o buffer de rede para 150ms a 300ms para menor latência.

---

### 3. Controle PTZ pelas Docas do OBS (Plugin OBS-PTZ)

Para controlar o Pan, Tilt, Zoom e Presets diretamente pelas docas do OBS Studio sem precisar sair do programa:

1. Instale o plugin oficial **OBS-PTZ**:
   - Repositório: [https://github.com/glikely/obs-ptz](https://github.com/glikely/obs-ptz)
   - Baixe a versão para seu sistema na seção de Releases do plugin e instale.
2. No OBS Studio, abra o menu **Docks > PTZ** (ou **Ferramentas > PTZ**).
3. Adicione uma nova câmera e configure com os seguintes dados:
   - **Type / Protocol:** `VISCA over TCP` (ou VISCA/TCP)
   - **Camera IP / Host:** O IP da sua câmera (ex: `172.16.1.170`)
   - **VISCA Port:** `1259` *(porta padrão para câmeras Datavideo)*
   - **Camera Address:** `1`
4. Salve a configuração. Agora os controles físicos do OBS moverão sua câmera Datavideo diretamente.

---

## Referência da API REST

O PrismCam possui uma API local para integração com scripts, Stream Deck ou automações cURL:

| Método | Rota | Descrição | Parâmetros |
|---|---|---|---|
| `GET` | `/api/cameras` | Lista as câmeras cadastradas | - |
| `POST` | `/api/cameras` | Cadastra câmera | `{ "ip": "172.16.1.170", "name": "Palco", "type": "datavideo" \| "onvif" \| "visca" }` — opcionais: `viscaTransport` (`tcp`/`udp`/`sony`), `viscaPort`, `viscaAddress`, `onvifPort`, `rtspMain`, `rtspSub` |
| `PUT` | `/api/cameras/:id` | Edita câmera (senha vazia mantém a atual) | Mesmos campos do cadastro |
| `DELETE` | `/api/cameras/:id` | Remove câmera | - |
| `POST` | `/api/cameras/:id/test` | Testa conexão e autenticação | - |
| `POST` | `/api/ptz/:id/move` | Move a câmera | `{ "direction": "up", "panSpeed": 12, "tiltSpeed": 10 }` |
| `POST` | `/api/ptz/:id/stop` | Para o movimento | - |
| `POST` | `/api/ptz/:id/zoom` | Controle de Zoom | `{ "action": "zoomin" \| "zoomout" \| "stop", "speed": 4 }` |
| `POST` | `/api/ptz/:id/focus` | Controle de Foco | `{ "action": "autofocus" \| "focusnear" \| "focusfar" \| "stop" }` |
| `POST` | `/api/ptz/:id/home` | Retorna ao centro (Home) | - |
| `POST` | `/api/ptz/:id/preset/goto` | Move para Preset | `{ "preset": 1 }` |
| `POST` | `/api/ptz/:id/preset/set` | Grava posição no Preset | `{ "preset": 1 }` |
| `GET` | `/api/cameras/:id/mjpeg` | Stream MJPEG contínuo | Query: `?quality=hd` ou `?quality=sd` |
| `GET` | `/obs/camera/:id` | Página full screen para OBS | Query: `?quality=hd&fit=contain` |
| `GET` | `/api/cameras/:id/snapshot` | Snapshot estático JPEG | Query: `?quality=hd` |
| `POST` | `/api/scan` | Dispara varredura na rede | `{ "subnet": "172.16.1", "startIp": 1, "endIp": 254 }` |
| `POST` | `/api/tracking/:id/start` | Liga o tracking de pessoa | - |
| `POST` | `/api/tracking/:id/stop` | Desliga o tracking | - |
| `GET` | `/api/tracking` | Status do tracking (pessoas detectadas, alvo) | - |
| `GET` | `/api/update` | Status da atualização | - |
| `POST` | `/api/update/check` | Verifica (e baixa) atualização | - |
| `GET` | `/dock` | Doca compacta para o OBS | Query: `?cam=<id>&preview=0` |

---

## Releases e Atualizações (para desenvolvedores)

Cada push na `main` gera uma release nova automaticamente pelo GitHub Actions (`.github/workflows/release.yml`):

- **Versão:** `MAJOR.MINOR` vêm do `package.json` e o último número é o contador de execuções do workflow, que só cresce e nunca se repete (`1.0.1`, `1.0.2`, `1.0.3`...). Para começar uma nova série, mude a versão do `package.json` (ex.: `1.1.0`).
- **Arquivos da release:** `PrismCam-Setup-x.y.z.exe` e `latest.json` (versão + SHA-256 do instalador), que o atualizador do programa consulta.
- Commits que só alteram `.md`, `LICENSE` ou `.gitignore` não geram release. Para pular uma release, inclua `[skip ci]` na mensagem do commit.

Para gerar o instalador localmente (Windows, Node 20+ e [Inno Setup 6](https://jrsoftware.org/isdl.php)):

```bash
npm install
npm run build
```

O resultado fica em `dist/PrismCam-Setup-<versão>.exe`.

---

## Estrutura de Arquivos

```
PrismCam/
├── .gitignore               # Regras do Git (ignora dados locais, credenciais e testes)
├── README.md                # Documentação técnica do projeto
├── LICENSE                  # Licença de uso não-comercial
├── package.json             # Dependências e metadados
├── start.bat                # Inicializador rápido para Windows
├── .github/workflows/
│   └── release.yml          # Build do instalador e release automática a cada push
├── installer/
│   ├── PrismCam.iss         # Script do instalador (Inno Setup)
│   ├── launcher.js          # Ponto de entrada do PrismCam.exe
│   └── icon.ico             # Ícone do executável
├── scripts/
│   ├── build.js             # Gera PrismCam.exe e o instalador
│   └── fetch-models.js      # Baixa o modelo de detecção de pessoas
├── public/                  # Interface Web
│   ├── index.html           # Estrutura do painel de controle e abas
│   ├── dock.html            # Doca compacta para o OBS
│   ├── assets/
│   │   └── icon.svg         # Ícone vetorial do projeto
│   ├── css/
│   │   └── style.css        # Estilos, tema dark e componentes visuais
│   └── js/
│       └── app.js           # Lógica do painel, atalhos, PTZ e OBS
└── src/                     # Servidor e Lógica de Negócio
    ├── server.js            # Servidor Express, rotas da API e endpoints OBS
    ├── stream-manager.js    # Multiplexação e streaming RTSP para MJPEG (HD/SD)
    ├── camera-manager.js    # Gerenciamento de câmeras e persistência local
    ├── network-scanner.js   # Varredura de IPs e detecção de portas
    ├── paths.js             # Pastas do app e de dados do usuário, versão
    ├── settings.js          # Preferências (atualização, tracking)
    ├── updater.js           # Atualização automática pelo GitHub Releases
    ├── tracking/
    │   ├── detector.js      # Detecção de pessoas (TensorFlow.js + WebAssembly)
    │   └── tracker.js       # Segue o alvo e envia comandos PTZ
    └── protocols/           # Drivers de câmeras
        ├── datavideo.js     # Driver para linha Datavideo (CGI/AJAX/PTZ)
        ├── onvif.js         # Driver ONVIF (perfis, RTSP, PTZ, presets, foco)
        └── visca.js         # Driver VISCA over IP (TCP, UDP e UDP Sony)
```

---

## Licença

Distribuído sob a licença **Atribuição Não-Comercial (CC BY-NC 4.0 Adapted)**.

- **Permitido:** Você pode usar, copiar, modificar, distribuir e contribuir com o projeto livremente.
- **Créditos:** Deve manter os créditos e atribuição ao autor original (**Anthony Perotti**).
- **Não Comercial:** É proibido o uso, venda ou redistribuição deste software para fins comerciais sem autorização prévia por escrito.

Consulte o arquivo [LICENSE](LICENSE) para o texto completo da licença.

### Componentes de terceiros

- [TensorFlow.js](https://github.com/tensorflow/tfjs) e o modelo COCO-SSD Lite MobileNet v2 — Apache License 2.0.
- [FFmpeg](https://ffmpeg.org/) via `@ffmpeg-installer/ffmpeg` — LGPL/GPL conforme a build distribuída.
- [Node.js](https://nodejs.org/) (embutido no PrismCam.exe) — licença MIT.
