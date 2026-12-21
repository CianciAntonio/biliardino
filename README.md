# Biliardino Classico

Gioco di biliardino (calcio balilla) sviluppato in **HTML5 / Canvas 2D / JavaScript ES Modules**, senza build step, con modalità **vs CPU** e **PvP Online 1v1 via WebRTC (PeerJS)**.

🎮 **Gioca online (Cloudflare Pages)**: https://calcio-balilla.pages.dev  
🔁 Mirror (GitHub Pages): https://cianciantonio.github.io/biliardino/

## Funzionalità principali
- **PvP Online 1v1 (WebRTC / PeerJS)**: crea una stanza con codice o link di invito (`?room=XXXXX`). Architettura **host-authoritative** a `120 Hz` con **visuale specchiata** per l’Ospite (entrambi i giocatori vedono la propria squadra a sinistra attaccando verso destra con gli stessi tasti!).
- **Tavolo classico 11 vs 11 (8 aste)** con spaziatura uniforme, copertura totale del campo senza punti ciechi e rampe angolari in salita con gravità reale verso il centro.
- **Portieri vincolati lungo la porta** con gommini di arresto visibili sulle aste.
- **Modalità selezione aste configurabili**:
  - **Arcade (tutte insieme) *(default)***: muovi Difesa, Centrocampo e Attacco simultaneamente col mouse, Portiere indipendente su Rotellina/`W`·`S`.
  - **Auto-Focus sulla palla**: seleziona automaticamente Difesa, Centrocampo o Attacco in base alla palla (bloccata durante carica/Controllo, con override manuale `A`/`D` o `1`–`4`), lasciando il **Portiere** sempre pronto su **Rotellina / `W`·`S`**.
  - **Manuale (`A`/`D` / `1`–`4`)**: controllo manuale classico asta per asta.
- **Profili di controllo configurabili (`localStorage`)**:
  - **Pro 2 Mani *(default)***: `A`/`D` cambiano asta, `Mouse Y` (con **Pointer Lock** e ancoraggio per asta) scorre l’asta attiva, **rotellina del mouse** *(default)* o `W`/`S` muovono indipendentemente la seconda mano (**Portiere** o **Asta a sinistra**), `Shift SX` attiva il **Controllo** (ammortizza palle proprie/battimuro e tiri avversari lenti). *(La rotellina può essere impostata anche per cambiare asta o disattivata).*
  - **Classico**: controllo su singola asta con mouse e tastiera.
- **Tiri separati (zero hitbox in carica)**:
  - **`Click SX`**: carica e tira in avanti (rilascio).
  - **`Click DX`**: carica e tira all’indietro / tacco (rilascio).
- **Lancio a centrocampo (`E`)**: al calcio d’inizio lanci tu; dopo un gol lancia chi lo ha subito (con almeno 2 rimbalzi sulle sponde prima di avvicinarsi casualmente a una delle due squadre).
- **Altre azioni**: **`Spazio`** scuoti tavolo · **`1`–`4`** selezione rapida · **`F`** schermo intero · **`ESC`** pausa/sblocca mouse.
- **Audio procedurale Web Audio** attivabile/disattivabile e CPU su 3 livelli (**Facile / Medio / Difficile**).

## Avvio locale
```bash
python -m http.server 8123 --bind 127.0.0.1
```
Poi apri `http://127.0.0.1:8123/` nel browser.
