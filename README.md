# Biliardino Classico

Gioco di biliardino (calcio balilla) sviluppato in **HTML5 / Canvas 2D / JavaScript ES Modules**, senza dipendenze o build step.

## Funzionalità principali
- **Tavolo classico 11 vs 11 (8 aste)** con spaziatura uniforme, copertura totale del campo senza punti ciechi e rampe angolari in salita con gravità reale verso il centro.
- **Portieri vincolati lungo la porta** con gommini di arresto visibili sulle aste.
- **Aste avanzate sollevate automaticamente** per tirare dalla difesa/centrocampo senza auto-bloccarsi.
- **Profili di controllo configurabili (`localStorage`)**:
  - **Pro 2 Mani *(default)***: `A`/`D` o **rotellina mouse** cambiano asta, `Mouse Y` (con **Pointer Lock** e ancoraggio per asta) scorre l’asta attiva, `W`/`S` muovono indipendentemente la seconda mano (**Portiere** o **Asta a sinistra**), `Shift SX` ammortizza e stoppa la palla sul piede.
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
