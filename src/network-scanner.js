const net = require('net');
const http = require('http');

class NetworkScanner {
  constructor() {
    this.scans = new Map();
  }

  /**
   * Lista todas as interfaces de rede IPv4 disponíveis
   */
  getAvailableInterfaces() {
    const os = require('os');
    const interfaces = os.networkInterfaces();
    const result = [];

    const virtualKeywords = ['tailscale', 'vethernet', 'hyper-v', 'wsl', 'virtualbox', 'vmware', 'zerotier', 'tap', 'vpn'];

    for (const [name, addrs] of Object.entries(interfaces)) {
      for (const addr of addrs) {
        if (addr.family === 'IPv4' && !addr.internal) {
          const parts = addr.address.split('.');
          const subnet = `${parts[0]}.${parts[1]}.${parts[2]}`;
          const isVirtual = virtualKeywords.some(kw => name.toLowerCase().includes(kw)) || addr.address.startsWith('100.');

          result.push({
            name,
            ip: addr.address,
            netmask: addr.netmask,
            subnet,
            isVirtual
          });
        }
      }
    }

    // Ordena colocando interfaces físicas em primeiro lugar
    return result.sort((a, b) => (a.isVirtual ? 1 : 0) - (b.isVirtual ? 1 : 0));
  }

  /**
   * Detecta a sub-rede física padrão do sistema
   */
  getLocalSubnet() {
    const available = this.getAvailableInterfaces();
    if (available.length > 0) {
      return available[0].subnet;
    }
    return '192.168.1';
  }

  /**
   * Inicia uma varredura de rede em background
   */
  startScan(subnet, startIp = 1, endIp = 254) {
    const scanId = `scan-${Date.now()}`;
    subnet = subnet || this.getLocalSubnet();
    startIp = parseInt(startIp) || 1;
    endIp = parseInt(endIp) || 254;

    const scan = {
      id: scanId,
      subnet,
      startIp,
      endIp,
      status: 'scanning',
      progress: 0,
      found: [],
      total: endIp - startIp + 1,
      scanned: 0,
      startedAt: new Date().toISOString()
    };

    this.scans.set(scanId, scan);
    this._runScan(scan);

    return scanId;
  }

  getScanStatus(scanId) {
    return this.scans.get(scanId);
  }

  /**
   * Executa a varredura testando portas comuns de câmeras
   */
  async _runScan(scan) {
    const CONCURRENT_LIMIT = 20;
    const ipsToScan = [];

    for (let i = scan.startIp; i <= scan.endIp; i++) {
      ipsToScan.push(`${scan.subnet}.${i}`);
    }

    // Processa em lotes paralelos
    for (let i = 0; i < ipsToScan.length; i += CONCURRENT_LIMIT) {
      const batch = ipsToScan.slice(i, i + CONCURRENT_LIMIT);
      const promises = batch.map(ip => this._probeCamera(ip));
      const results = await Promise.allSettled(promises);

      for (const result of results) {
        scan.scanned++;
        scan.progress = Math.round((scan.scanned / scan.total) * 100);
        if (result.status === 'fulfilled' && result.value) {
          scan.found.push(result.value);
        }
      }
    }

    scan.status = 'completed';
    scan.completedAt = new Date().toISOString();
  }

  /**
   * Testa se um IP específico é uma câmera Datavideo
   */
  async _probeCamera(ip) {
    // Primeiro testa se a porta 80 está aberta
    const portOpen = await this._testPort(ip, 80, 800);
    if (!portOpen) return null;

    // Tenta identificar como câmera Datavideo
    try {
      const result = await this._httpGet(ip, '/cgi-bin/param.cgi?get_media_view', 2000);
      if (result.statusCode === 200 || result.statusCode === 401) {
        return {
          ip,
          type: 'datavideo',
          name: `Datavideo PTZ (${ip})`,
          authenticated: result.statusCode === 200,
          detectedAt: new Date().toISOString()
        };
      }
    } catch (err) {
      // Não é Datavideo, tenta identificação genérica
    }

    // ONVIF: GetSystemDateAndTime pode ser chamado sem login, pelo padrão
    if (await this._isOnvif(ip)) {
      return {
        ip,
        type: 'onvif',
        name: `Câmera ONVIF (${ip})`,
        vendor: 'ONVIF',
        authenticated: false,
        detectedAt: new Date().toISOString()
      };
    }

    // VISCA over TCP nas portas mais comuns (PTZOptics 5678, várias marcas 1259)
    for (const port of [5678, 1259]) {
      if (await this._testPort(ip, port, 600)) {
        return {
          ip,
          type: 'visca',
          name: `Câmera VISCA (${ip})`,
          vendor: `VISCA TCP ${port}`,
          viscaPort: port,
          authenticated: false,
          detectedAt: new Date().toISOString()
        };
      }
    }

    // Câmera IP sem PTZ conhecido: snapshot ou RTSP abertos
    let isCamera = false;
    try {
      const result = await this._httpGet(ip, '/snapshot.jpg', 2000);
      isCamera = result.statusCode === 200 && !!result.headers['content-type']?.includes('image');
    } catch (err) {
      // Ignora
    }
    if (isCamera || (await this._testPort(ip, 554, 800))) {
      return {
        ip,
        type: 'onvif',
        name: `Câmera IP (${ip})`,
        authenticated: false,
        detectedAt: new Date().toISOString()
      };
    }

    return null;
  }

  /** Responde ao GetSystemDateAndTime do ONVIF? */
  _isOnvif(ip) {
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">' +
      '<s:Body><GetSystemDateAndTime xmlns="http://www.onvif.org/ver10/device/wsdl"/></s:Body></s:Envelope>';
    return new Promise((resolve) => {
      const req = http.request(
        {
          hostname: ip,
          port: 80,
          path: '/onvif/device_service',
          method: 'POST',
          timeout: 2000,
          headers: { 'Content-Type': 'application/soap+xml; charset=utf-8', 'Content-Length': Buffer.byteLength(body) }
        },
        (res) => {
          let data = '';
          res.on('data', (c) => {
            if (data.length < 20000) data += c;
          });
          // Só considera ONVIF se a resposta for SOAP do ONVIF (um 401 genérico pode ser roteador)
          res.on('end', () => resolve(/SystemDateAndTime|onvif\.org/i.test(data)));
        }
      );
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.on('error', () => resolve(false));
      req.end(body);
    });
  }

  /**
   * Testa se uma porta TCP está aberta
   */
  _testPort(ip, port, timeout = 1000) {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(timeout);

      socket.on('connect', () => {
        socket.destroy();
        resolve(true);
      });

      socket.on('timeout', () => {
        socket.destroy();
        resolve(false);
      });

      socket.on('error', () => {
        socket.destroy();
        resolve(false);
      });

      socket.connect(port, ip);
    });
  }

  /**
   * Faz uma requisição HTTP GET simples
   */
  _httpGet(ip, path, timeout = 3000) {
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: ip,
        port: 80,
        path: path,
        method: 'GET',
        timeout: timeout
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
      });

      req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
      req.on('error', (err) => reject(err));
      req.end();
    });
  }
}

module.exports = { NetworkScanner };
