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
- `onPlay`: egy objektum **vagy objektumok tömbje** (láncolható effektek, egymás után futnak le!). Az atomi típusok:
  - `draw` – `amount` (lap húzása)
  - `damageRandomEnemy` – `amount` (sebzés véletlen *élő* ellenséges karakterre vagy hősre)
  - `damageTarget` – `amount`, opcionális `target`: `"enemy"` (alap) | `"any"` (ha több `damageTarget` van egy láncon belül, ugyanazt a kiválasztott célpontot használják)
  - `buffAllies` – `attack`, `health` (karakternél a kijátszott lapot nem erősíti)
  - `heal` – `amount`, `target: "allyHero"` – a saját hős gyógyul, legfeljebb a max. 20 HP-ig
  - `manaLock` – `amount` – az ellenfél következő körében ennyivel kevesebb manát kap

Példa kombinált kártyára programozás nélkül:
```json
"onPlay": [
  { "type": "damageTarget", "amount": 1, "target": "enemy" },
  { "type": "manaLock", "amount": 1 }
]
```
*(A régi `damageAndManaLock` és `manaLockAndDraw` típusok visszafelé kompatibilitásból továbbra is működnek – betöltéskor atomi effekttömbbé alakulnak.)*

## Nehézségi szintek
A jobb oldali sávban választható (a böngésző megjegyzi a választást, alapértelmezett: **Normál**):
- **Könnyű** – néha pontatlan célzás és csere, kihagyhat extra kijátszást/támadást, nem számolja ki előre a halálos csapást.
- **Normál** – kiegyensúlyozott ellenfél, kisebb véletlen hibákkal.
- **Nehéz** – a legerősebb, determinisztikus AI.

## Egyensúly-ellenőrzés (szimuláció)
```powershell
node tools/balance_report.mjs 2000
```
Lefuttat 2000 szabad draft + 2000 standard meccset (plusz nehézségi szint összehasonlítást), és kiírja kártyánként a győzelmi arányt (`Deck WR%`), a húzás/kijátszás statisztikákat, valamint jelzi a túl erős (`>= 54%`) vagy gyenge (`<= 46%`) lapokat.
- `image` elhagyható; alapértelmezés: `assets/cards/<id>.png`.
- `imageFocus` (opcionális): a kis kártyákon látszó képkivágás helye CSS `object-position` formában, pl. `"50% 25%"` (alap: `"50% 10%"` – fej és felsőtest). A nagy előnézetben mindig a teljes figura látszik.

### Új képek előkészítése
Az átlátszó hátterű, nagy PNG-ket tedd az `assets/cards/` mappába `<id>.png` néven, majd futtasd:
```powershell
python tools/optimize_images.py
```
A szkript levágja az üres szegélyt, 640 px magasra kicsinyít, az eredetit pedig az `assets/cards/eredeti/` mappába menti.

A pakli automatikusan, véletlenszerűen épül (20 lap, max. 3 példány/lap). Fix paklihoz adj a JSON gyökeréhez egy `decks` mezőt:
```json
"decks": { "player": ["id1", "id1", "..."], "ai": ["..."] }
```
Érvénytelen pakli esetén figyelmeztetés kerül a konzolra, és véletlen pakli készül.

A szabályszámok (HP, kézméret, pályaméret stb.) a `src/state.js` `RULES` objektumában állíthatók.
