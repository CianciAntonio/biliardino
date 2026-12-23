// PeerJS WebRTC 1v1 multiplayer manager for Biliardino Classico

const PEER_PREFIX = 'biliardino-classico-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Multi-region STUN + OpenRelay TURN (UDP/TCP/TLS on 80 & 443) for NAT/4G/firewall traversal
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  {
    urls: 'turn:openrelay.metered.ca:80',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

export function generateRoomCode(length = 5) {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeRoomCode(raw) {
  const str = String(raw || '').trim();
  // Support pasting a full invite URL like https://.../?room=7WF9U
  const match = str.match(/[?&]room=([A-Za-z0-9]+)/i);
  const extracted = match ? match[1] : str;
  return extracted
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function buildInviteUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', normalizeRoomCode(code));
  return url.toString();
}

export function getRoomCodeFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = normalizeRoomCode(params.get('room'));
    return code.length >= 4 ? code : '';
  } catch {
    return '';
  }
}

export class BiliardinoNetwork {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.peer = null;
    this.conn = null;
    this.fastConn = null; // unreliable/unordered DataChannel for snapshots & input
    this.role = null; // 'host' | 'guest' | null
    this.roomCode = '';
    this.connected = false;
    this.pingTimer = null;
    this.connectTimeout = null;
    this.rttMs = null;
    this.destroyed = false;

    // Auto-reconnect PeerJS signaling WebSocket when returning from background tab (e.g. mobile WhatsApp)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.peer && !this.destroyed && this.peer.disconnected) {
        try { this.peer.reconnect(); } catch {}
      }
    });
  }

  isAvailable() {
    return typeof window.Peer === 'function';
  }

  _emitStatus(status, message) {
    if (this.handlers.onStatus) this.handlers.onStatus(status, message);
  }

  _clearConnectTimeout() {
    if (this.connectTimeout) {
      clearTimeout(this.connectTimeout);
      this.connectTimeout = null;
    }
  }

  _startConnectTimeout(ms = 14000) {
    this._clearConnectTimeout();
    this.connectTimeout = setTimeout(() => {
      if (!this.connected && !this.destroyed) {
        this._emitStatus(
          'error',
          'Timeout connessione WebRTC. Rete/firewall troppo restrittivo o stanza chiusa: riprova.'
        );
      }
    }, ms);
  }

  _startPing() {
    this._stopPing();
    this.pingTimer = setInterval(() => {
      if (this.connected && this.conn?.open) {
        this.send({ type: 'ping', t: performance.now() });
      }
    }, 2000);
  }

  _stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  _watchIceState(conn) {
    // PeerJS attaches peerConnection slightly asynchronously
    const attach = () => {
      const pc = conn?.peerConnection;
      if (!pc) return;
      pc.addEventListener('iceconnectionstatechange', () => {
        if (this.destroyed || this.connected) return;
        const st = pc.iceConnectionState;
        if (st === 'checking') {
          this._emitStatus('connecting', 'Negoziazione WebRTC in corso…');
        } else if (st === 'failed') {
          this._clearConnectTimeout();
          this._emitStatus(
            'error',
            'Connessione P2P bloccata da NAT/firewall. Riprova o usa un’altra rete.'
          );
        }
      });
    };
    attach();
    setTimeout(attach, 250);
  }

  _attachConnection(conn) {
    this.conn = conn;
    this._startConnectTimeout(14000);
    this._watchIceState(conn);

    const handleOpen = () => {
      this._clearConnectTimeout();
      this.connected = true;
      this._startPing();
      // Guest opens a secondary unreliable DataChannel for high-frequency input/snapshots
      // to eliminate TCP-like head-of-line blocking (falls back seamlessly to reliable conn).
      if (this.role === 'guest' && this.peer && !this.destroyed && !this.fastConn) {
        try {
          const fast = this.peer.connect(conn.peer, {
            reliable: false,
            serialization: 'json',
            metadata: { channel: 'fast' },
          });
          this._attachFastConnection(fast);
        } catch {}
      }
      this._emitStatus('connected', 'Avversario connesso!');
      if (this.handlers.onConnected) this.handlers.onConnected(this.role, this.roomCode);
    };

    if (conn.open) {
      handleOpen();
    } else {
      conn.on('open', handleOpen);
    }

    conn.on('data', (data) => {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'ping') {
        this.send({ type: 'pong', t: data.t });
        return;
      }
      if (data.type === 'pong') {
        this.rttMs = Math.max(1, Math.round(performance.now() - data.t));
        if (this.handlers.onPing) this.handlers.onPing(this.rttMs);
        return;
      }
      if (this.handlers.onMessage) this.handlers.onMessage(data);
    });

    conn.on('close', () => {
      this._clearConnectTimeout();
      const wasConnected = this.connected;
      this.connected = false;
      this._stopPing();
      if (wasConnected && !this.destroyed) {
        this._emitStatus('disconnected', 'Avversario disconnesso.');
        if (this.handlers.onDisconnected) this.handlers.onDisconnected();
      }
    });

    conn.on('error', (err) => {
      this._clearConnectTimeout();
      if (!this.destroyed) {
        this._emitStatus('error', err?.message || 'Errore di connessione WebRTC.');
      }
    });
  }

  _attachFastConnection(conn) {
    this.fastConn = conn;
    conn.on('data', (data) => {
      if (!data || typeof data !== 'object') return;
      if (this.handlers.onMessage) this.handlers.onMessage(data);
    });
    conn.on('close', () => {
      if (this.fastConn === conn) this.fastConn = null;
    });
    conn.on('error', () => {
      if (this.fastConn === conn) this.fastConn = null;
    });
  }

  _buildPeerOptions() {
    return {
      debug: 0,
      config: {
        iceServers: ICE_SERVERS,
        iceCandidatePoolSize: 4,
      },
    };
  }

  createRoom(customCode = '') {
    this.disconnect();
    if (!this.isAvailable()) {
      this._emitStatus('error', 'PeerJS non disponibile. Controlla la connessione internet.');
      return '';
    }

    this.destroyed = false;
    this.role = 'host';
    this.roomCode = normalizeRoomCode(customCode) || generateRoomCode(5);
    const peerId = PEER_PREFIX + this.roomCode.toLowerCase();

    this._emitStatus('waiting', 'Creazione stanza WebRTC…');

    const peer = new window.Peer(peerId, this._buildPeerOptions());
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      this._emitStatus('waiting', 'Stanza pronta! Condividi il codice o il link.');
      if (this.handlers.onRoomReady) this.handlers.onRoomReady(this.roomCode);
    });

    peer.on('connection', (conn) => {
      if (this.destroyed) return;
      // Secondary unreliable channel from the already-connected guest
      if (conn.metadata?.channel === 'fast' && this.conn && conn.peer === this.conn.peer) {
        this._attachFastConnection(conn);
        return;
      }
      if (this.conn && this.connected) {
        conn.on('open', () => {
          conn.send({ type: 'full' });
          setTimeout(() => conn.close(), 150);
        });
        return;
      }
      this._emitStatus('connecting', 'Avversario in ingresso…');
      this._attachConnection(conn);
    });

    peer.on('disconnected', () => {
      if (!this.destroyed && !this.connected) {
        try { peer.reconnect(); } catch {}
      }
    });

    peer.on('error', (err) => {
      this._clearConnectTimeout();
      if (this.destroyed) return;
      if (err?.type === 'unavailable-id') {
        this._emitStatus('error', 'Codice stanza già in uso. Riprova.');
        this.disconnect(true);
      } else {
        this._emitStatus('error', `Errore rete (${err?.type || 'sconosciuto'}).`);
      }
    });

    return this.roomCode;
  }

  joinRoom(codeInput) {
    this.disconnect();
    if (!this.isAvailable()) {
      this._emitStatus('error', 'PeerJS non disponibile. Controlla la connessione internet.');
      return false;
    }

    const code = normalizeRoomCode(codeInput);
    if (code.length < 4) {
      this._emitStatus('error', 'Inserisci un codice stanza valido (es. K7M4P).');
      return false;
    }

    this.destroyed = false;
    this.role = 'guest';
    this.roomCode = code;
    const hostPeerId = PEER_PREFIX + code.toLowerCase();

    this._emitStatus('connecting', `Connessione alla stanza ${code}…`);
    this._startConnectTimeout(14000);

    const peer = new window.Peer(undefined, this._buildPeerOptions());
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      this._emitStatus('connecting', `Stanza ${code}: negoziazione P2P…`);
      const conn = peer.connect(hostPeerId, {
        reliable: true,
        serialization: 'json',
      });
      this._attachConnection(conn);
    });

    peer.on('error', (err) => {
      this._clearConnectTimeout();
      if (this.destroyed) return;
      if (err?.type === 'peer-unavailable') {
        this._emitStatus('error', `Stanza "${code}" non trovata. Verifica che l’Host sia ancora aperto.`);
      } else if (err?.type === 'network' || err?.type === 'server-error') {
        this._emitStatus('error', 'Server di segnalazione momentaneamente irraggiungibile. Riprova.');
      } else {
        this._emitStatus('error', `Errore rete (${err?.type || 'sconosciuto'}).`);
      }
    });

    return true;
  }

  send(payload) {
    if (!this.conn || !this.conn.open) return false;
    try {
      this.conn.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  sendFast(payload) {
    const ch = (this.fastConn && this.fastConn.open) ? this.fastConn : this.conn;
    if (!ch || !ch.open) return false;
    try {
      ch.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  disconnect(keepStatus = false) {
    this.destroyed = true;
    this._clearConnectTimeout();
    this._stopPing();
    this.connected = false;
    this.rttMs = null;
    if (this.fastConn) {
      try { this.fastConn.close(); } catch {}
      this.fastConn = null;
    }
    if (this.conn) {
      try { this.conn.close(); } catch {}
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
    this.role = null;
    this.roomCode = '';
    if (!keepStatus) this._emitStatus('idle', '');
  }
}
