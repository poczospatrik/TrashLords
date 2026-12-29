# TrashLords – böngészős kártyajáték (MVP)

Körökre osztott, egyjátékos (PvE) kártyajáték tiszta HTML/CSS/ES modulokkal, build-lépés nélkül.

## Indítás
A böngésző `file://` alól nem tölt be ES modulokat, ezért egyszerű helyi szerver kell:

```powershell
# a projekt mappájában
python -m http.server 8000
# vagy: npx serve .
```
Majd: http://localhost:8000 — vagy kattints duplán a `start-server.bat` fájlra.

## Mappaszerkezet
| Fájl | Szerep |
|---|---|
| `index.html` | A játéktér váza |
| `style.css` | Megjelenés, animációk, reszponzív elrendezés |
| `data/cards.json` | **Az összes kártya** |
| `assets/cards/` | Kártyaképek (PNG). Ha hiányzik, színes sziluett jelenik meg. |
| `src/state.js` | Szabálykonstansok, állapot, paklíépítés, cards.json validálás |
| `src/engine.js` | UI-független szabálymotor |
| `src/ai.js` | Gépi ellenfél |
| `src/ui.js` | Renderelés, célzás, harcnapló, effektek |
| `src/main.js` | Összekötés, betöltés, AI-kör ütemezése |

## Új kártya hozzáadása (`data/cards.json`)
```json
{
  "id": "egyedi_azonosito",
  "name": "Megjelenő név",
  "type": "unit",
  "cost": 3,
  "attack": 2,
  "health": 4,
  "keywords": ["taunt"],
  "onPlay": { "type": "damageRandomEnemy", "amount": 1 },
  "description": "Kártyaszöveg.",
  "flavorText": "Hangulatszöveg.",
  "image": "assets/cards/egyedi_azonosito.png"
}
```
- `type`: `unit` | `spell` (varázslatnál `attack`/`health` elhagyható)
- `keywords`: `taunt`, `charge`, `shield`
- `onPlay.type`:
  - `draw` – `amount`
  - `damageRandomEnemy` – `amount`
  - `damageTarget` – `amount`, opcionális `target`: `"enemy"` (alap) | `"any"`
  - `buffAllies` – `attack`, `health` (karakternél a kijátszott lapot nem erősíti)
- `image` elhagyható; alapértelmezés: `assets/cards/<id>.png`.

A pakli automatikusan, véletlenszerűen épül (20 lap, max. 3 példány/lap). Fix paklihoz adj a JSON gyökeréhez egy `decks` mezőt:
```json
"decks": { "player": ["id1", "id1", "..."], "ai": ["..."] }
```
Érvénytelen pakli esetén figyelmeztetés kerül a konzolra, és véletlen pakli készül.

A szabályszámok (HP, kézméret, pályaméret stb.) a `src/state.js` `RULES` objektumában állíthatók.
