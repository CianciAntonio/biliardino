// PeerJS WebRTC 1v1 multiplayer manager for Biliardino Classico

const PEER_PREFIX = 'biliardino-classico-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(length = 5) {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeRoomCode(raw) {
  return String(raw || '')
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
    this.role = null; // 'host' | 'guest' | null
    this.roomCode = '';
    this.connected = false;
    this.pingTimer = null;
    this.rttMs = null;
    this.destroyed = false;
  }

  isAvailable() {
    return typeof window.Peer === 'function';
  }

  _emitStatus(status, message) {
    if (this.handlers.onStatus) this.handlers.onStatus(status, message);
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

  _attachConnection(conn) {
    this.conn = conn;

    const handleOpen = () => {
      this.connected = true;
      this._startPing();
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
      const wasConnected = this.connected;
      this.connected = false;
      this._stopPing();
      if (wasConnected && !this.destroyed) {
        this._emitStatus('disconnected', 'Avversario disconnesso.');
        if (this.handlers.onDisconnected) this.handlers.onDisconnected();
      }
    });

    conn.on('error', (err) => {
      if (!this.destroyed) {
        this._emitStatus('error', err?.message || 'Errore di connessione WebRTC.');
      }
    });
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

    const peer = new window.Peer(peerId, {
      debug: 0,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:global.stun.twilio.com:3478' },
        ],
      },
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      this._emitStatus('waiting', 'Stanza pronta! Condividi il codice o il link.');
      if (this.handlers.onRoomReady) this.handlers.onRoomReady(this.roomCode);
    });

    peer.on('connection', (conn) => {
      if (this.destroyed) return;
      if (this.conn && this.connected) {
        // Room already full (1v1)
        conn.on('open', () => {
          conn.send({ type: 'full' });
          setTimeout(() => conn.close(), 150);
        });
        return;
      }
      this._emitStatus('connecting', 'Avversario in ingresso…');
      this._attachConnection(conn);
    });

    peer.on('error', (err) => {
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

    const peer = new window.Peer(undefined, {
      debug: 0,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:global.stun.twilio.com:3478' },
        ],
      },
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed) return;
      const conn = peer.connect(hostPeerId, {
        reliable: true,
        serialization: 'json',
      });
      this._attachConnection(conn);
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      if (err?.type === 'peer-unavailable') {
        this._emitStatus('error', `Stanza "${code}" non trovata. Verifica il codice.`);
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

  disconnect(keepStatus = false) {
    this.destroyed = true;
    this._stopPing();
    this.connected = false;
    this.rttMs = null;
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
