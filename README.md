# NSF2SID

Spelar NES-musik (.nsf) genom två emulerade SID-chip och exporterar den till C64 (.sid och .prg).

Starta: dubbelklicka på `start.bat`. Spelaren öppnas på http://localhost:6581/. Kräver bara Node. Lägg fler filer i `NSF/`.

## Så hänger det ihop

| Fil | Uppgift |
|---|---|
| `src/cpu6502.js`, `src/nsf.js` | Kör musikkoden ur NSF-filen |
| `src/apu.js` | NES-ljudchip: referensljud och tillstånd per bildruta |
| `src/arranger.js` | Balans, trummor och anslag; effekttabeller för SID-känsla |
| `src/translator.js` | Gör tidsatta SID-skrivningar (JavaScript) |
| `src/player6502.js`, `src/asm6502.js` | Samma sak som C64-rutin, och assemblern som bygger den |
| `src/export.js` | Hittar loopen, packar och skriver .sid/.prg |
| `src/sid.js` | SID-emulator (8580) |
| `src/engine.js` | Binder ihop delarna |
| `web/`, `server.js` | Spelaren |

SID x2: chip 1 har puls 1 (två röster) och triangel, chip 2 har puls 2 (två röster) och brus. Varför pulserna får två röster var står överst i `translator.js`.
SID x1: puls 1, puls 2 och en röst som delas av triangel och trummor.

## SID-känsla

0 % är trogen NES. Över 0 % läggs effekter på, och reglaget styr hur starkt:
Bas (pulsvåg med resonant filtersvep, 7 cent isärstämd), Filter (svep på puls 2),
Pulsbredd (glidande) och Trummor (ton i anslaget på hårda slag).

Ljudet är mono, som på NES. Reglaget Stereo i spelaren lägger chippen åt var sitt håll om man vill.

## Export

`node tools/export.js "NSF/fil.nsf" [låtar] [--sid 60] [--utan bas,trummor] [--sid2 d420]`

- PSID v3, PAL, två 8580 på `$D400` och `$D420`. `--sid2` ändrar adressen på det andra chippet.
- Ryms inte alla låtar i minnet delas de på flera filer.
- Formatet säger inget om stereo; det avgör spelaren. För mono i VICE: `vsid -soundoutput 1 fil.sid`
- `.prg` startas med RUN. Skärmen släcks (för tidtagningens skull), mellanslag byter låt.
- Ändras logiken i `translator.js` måste `player6502.js` ändras likadant.

## Verktyg

- `node tools/scan.js` visar vad varje låt använder
- `node tools/test.js Mega 3 Robocop 5` mäter SID mot NES per kanal
- `node tools/soak.js "Mega Man 2" 2 60` kör alla låtar med två SID och 60 % SID-känsla
- `node tools/verify.js "Mega Man 2" 14 60` jämför exporterad låt 14 med spelarens ljud
- `node tools/vice.js inspelning.wav "Mega Man 2" 14 60` jämför en stereoinspelning från VICE (`vsid`) med spelarens ljud
- `node tools/checkpack.js Robocop 60 0 1` kontrollerar varje bildruta i exporten
- `node tools/render.js "NSF/fil.nsf" 3 60 out 60` skriver WAV-filer till `out/` (sista talet är SID-känslan)

## Saknas

- Samplingar (DPCM) spelas upp på riktigt: slagverksrösten på chip 2 håller en konstant nivå och `$D418` ritar vågformen med 4 bitar i 5,4 kHz (`toDigi` i `src/dpcm.js`, NMI från CIA 2 på C64). Bruset tystnar så länge, och puls 2 påverkas lite av volymen. Knappen Samplingar i spelaren eller `--utan samplingar` byter till SID-trummor.
- Bassamplingar (t.ex. Sunsoft) spelas alltid som ton på basrösten, annars skulle bruset vara tyst låten igenom.
- Extraljudchip (VRC6 m.fl.) hörs inte alls
- NSF som laddas under $8000 stöds inte
- NES "metalliska" brus efterliknas med en smal pulsvåg
- Synk och ringmodulering: alla sex rösterna är upptagna
- SID-emulatorn är egen, med ett förenklat 8580-filter. Jämförd med VICE 3.10 (reSID) 2026-12-24: klangkorrelation 0,96-0,997
