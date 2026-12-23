// PeerJS WebRTC 1v1 multiplayer manager for Biliardino Classico

const PEER_PREFIX = 'biliardino-classico-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Reliable public STUN servers (used as immediate fallback when /api/ice TURN is unavailable)
const FALLBACK_ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

const ICE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min client cache for short-lived TURN creds
const CONNECT_TIMEOUT_MS = 22000;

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
    this.reconnectTimer = null;
    this.rttMs = null;
    this.destroyed = false;
    this._sessionSeq = 0;
    this._iceCache = null;
    this._iceCacheAt = 0;
    this.hasTurn = false;

    // Auto-reconnect PeerJS signaling WebSocket when returning from background tab (e.g. mobile WhatsApp)
    this._onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && this.peer && !this.destroyed && this.peer.disconnected) {
        try { this.peer.reconnect(); } catch {}
      }
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);
  }

  isAvailable() {
    return typeof window.Peer === 'function';
  }

  async _loadIceServers() {
    const now = Date.now();
    if (this._iceCache && now - this._iceCacheAt < ICE_CACHE_TTL_MS) {
      return this._iceCache;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch('/api/ice', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
          this._iceCache = data.iceServers;
          this._iceCacheAt = now;
          this.hasTurn = Boolean(data.hasTurn);
          return this._iceCache;
        }
      }
    } catch {
      // Local dev / GitHub Pages / offline fallback to public STUN
    } finally {
      clearTimeout(timer);
    }

    this.hasTurn = false;
    return FALLBACK_ICE_SERVERS;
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

  _clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _startConnectTimeout(ms = CONNECT_TIMEOUT_MS, seq = this._sessionSeq) {
    this._clearConnectTimeout();
    this.connectTimeout = setTimeout(() => {
      if (this.connected || this.destroyed || seq !== this._sessionSeq) return;
      const hint = this.hasTurn
        ? 'Timeout connessione WebRTC. Stanza chiusa o rete/firewall troppo restrittivo: riprova.'
        : 'Timeout connessione WebRTC. Rete/firewall restrittivo (NAT simmetrico/4G) o stanza chiusa: riprova.';
      this._emitStatus('error', hint);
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

  _watchIceState(conn, seq) {
    let attachedPc = null;
    const attach = () => {
      if (this.destroyed || seq !== this._sessionSeq || conn !== this.conn) return;
      const pc = conn?.peerConnection;
      if (!pc || pc === attachedPc) return;
      attachedPc = pc;
      pc.addEventListener('iceconnectionstatechange', () => {
        if (this.destroyed || this.connected || seq !== this._sessionSeq || conn !== this.conn) return;
        const st = pc.iceConnectionState;
        if (st === 'checking') {
          this._emitStatus('connecting', 'Negoziazione WebRTC in corso…');
        } else if (st === 'failed') {
          this._clearConnectTimeout();
          const msg = this.hasTurn
            ? 'Connessione WebRTC fallita nonostante il relay TURN. Riprova o cambia rete.'
            : 'Connessione P2P bloccata da NAT/firewall. Riprova o usa un’altra rete.';
          this._emitStatus('error', msg);
        }
      });
    };
    attach();
    setTimeout(attach, 200);
    setTimeout(attach, 800);
  }

  _attachConnection(conn, seq = this._sessionSeq) {
    // Close any stale/unopened previous connection on this peer before replacing
    if (this.conn && this.conn !== conn) {
      const prev = this.conn;
      this.conn = null;
      try { prev.close(); } catch {}
    }
    this.conn = conn;
    this._startConnectTimeout(CONNECT_TIMEOUT_MS, seq);
    this._watchIceState(conn, seq);

    const isCurrent = () => !this.destroyed && seq === this._sessionSeq && this.conn === conn;

    const handleOpen = () => {
      if (!isCurrent() || this.connected) return;
      this._clearConnectTimeout();
      this._clearReconnectTimer();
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
          this._attachFastConnection(fast, seq);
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
      if (!isCurrent()) return;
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
      if (!isCurrent()) return;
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
      if (!isCurrent()) return;
      this._clearConnectTimeout();
      if (!this.destroyed) {
        this._emitStatus('error', err?.message || 'Errore di connessione WebRTC.');
      }
    });
  }

  _attachFastConnection(conn, seq = this._sessionSeq) {
    if (this.fastConn && this.fastConn !== conn) {
      try { this.fastConn.close(); } catch {}
    }
    this.fastConn = conn;
    conn.on('data', (data) => {
      if (this.destroyed || seq !== this._sessionSeq || this.fastConn !== conn) return;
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

  _buildPeerOptions(iceServers = FALLBACK_ICE_SERVERS) {
    return {
      debug: 0,
      config: {
        iceServers,
        iceCandidatePoolSize: 4,
      },
    };
  }

  _schedulePeerReconnect(peer, seq, attempt = 0) {
    if (this.destroyed || seq !== this._sessionSeq || this.peer !== peer || this.connected) return;
    if (attempt >= 5) return;
    this._clearReconnectTimer();
    const delay = Math.min(8000, 1000 * Math.pow(1.6, attempt));
    this.reconnectTimer = setTimeout(() => {
      if (this.destroyed || seq !== this._sessionSeq || this.peer !== peer || this.connected) return;
      if (peer.disconnected) {
        try {
          peer.reconnect();
        } catch {
          this._schedulePeerReconnect(peer, seq, attempt + 1);
        }
      }
    }, delay);
  }

  createRoom(customCode = '') {
    this.disconnect();
    if (!this.isAvailable()) {
      this._emitStatus('error', 'PeerJS non disponibile. Controlla la connessione internet.');
      return '';
    }

    const seq = ++this._sessionSeq;
    this.destroyed = false;
    this.role = 'host';
    this.roomCode = normalizeRoomCode(customCode) || generateRoomCode(5);
    const peerId = PEER_PREFIX + this.roomCode.toLowerCase();

    this._emitStatus('waiting', 'Creazione stanza WebRTC…');

    this._loadIceServers().then((iceServers) => {
      if (this.destroyed || seq !== this._sessionSeq) return;

      const peer = new window.Peer(peerId, this._buildPeerOptions(iceServers));
      this.peer = peer;

      peer.on('open', () => {
        if (this.destroyed || seq !== this._sessionSeq) return;
        this._clearReconnectTimer();
        this._emitStatus('waiting', 'Stanza pronta! Condividi il codice o il link.');
        if (this.handlers.onRoomReady) this.handlers.onRoomReady(this.roomCode);
      });

      peer.on('connection', (conn) => {
        if (this.destroyed || seq !== this._sessionSeq) return;
        // Secondary unreliable channel from the already-connected guest
        if (conn.metadata?.channel === 'fast' && this.conn && conn.peer === this.conn.peer) {
          this._attachFastConnection(conn, seq);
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
        this._attachConnection(conn, seq);
      });

      peer.on('disconnected', () => {
        if (!this.destroyed && seq === this._sessionSeq && !this.connected) {
          this._schedulePeerReconnect(peer, seq, 0);
        }
      });

      peer.on('error', (err) => {
        if (this.destroyed || seq !== this._sessionSeq) return;
        this._clearConnectTimeout();
        if (err?.type === 'unavailable-id') {
          this._emitStatus('error', 'Codice stanza già in uso. Riprova.');
          this.disconnect(true);
        } else if (err?.type === 'network' || err?.type === 'server-error') {
          this._schedulePeerReconnect(peer, seq, 1);
        } else {
          this._emitStatus('error', `Errore rete (${err?.type || 'sconosciuto'}).`);
        }
      });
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

    const seq = ++this._sessionSeq;
    this.destroyed = false;
    this.role = 'guest';
    this.roomCode = code;
    const hostPeerId = PEER_PREFIX + code.toLowerCase();

    this._emitStatus('connecting', `Connessione alla stanza ${code}…`);
    this._startConnectTimeout(CONNECT_TIMEOUT_MS, seq);

    this._loadIceServers().then((iceServers) => {
      if (this.destroyed || seq !== this._sessionSeq) return;

      const peer = new window.Peer(undefined, this._buildPeerOptions(iceServers));
      this.peer = peer;

      peer.on('open', () => {
        if (this.destroyed || seq !== this._sessionSeq) return;
        this._emitStatus('connecting', `Stanza ${code}: negoziazione P2P…`);
        const conn = peer.connect(hostPeerId, {
          reliable: true,
          serialization: 'json',
        });
        this._attachConnection(conn, seq);
      });

      peer.on('error', (err) => {
        if (this.destroyed || seq !== this._sessionSeq) return;
        this._clearConnectTimeout();
        if (err?.type === 'peer-unavailable') {
          this._emitStatus('error', `Stanza "${code}" non trovata. Verifica che l’Host sia ancora aperto.`);
        } else if (err?.type === 'network' || err?.type === 'server-error') {
          this._emitStatus('error', 'Server di segnalazione momentaneamente irraggiungibile. Riprova.');
        } else {
          this._emitStatus('error', `Errore rete (${err?.type || 'sconosciuto'}).`);
        }
      });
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
    this._sessionSeq++;
    this.destroyed = true;
    this._clearConnectTimeout();
    this._clearReconnectTimer();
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
