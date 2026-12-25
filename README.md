# NSF2SID

Plays NES music (`.nsf`) on two emulated SID chips in your browser, and exports the songs to the Commodore 64 as `.prg` and `.sid`.

**[Open the player in your browser](https://the-cactus-man.github.io/NSF2SID/)** (nothing to install, just choose your own `.nsf` files)

- Live player: switch between two SIDs and the original NES sound while the song plays
- Two 6581 chips, so the pulse channels can change volume without clicks and the drums get their own chip
- Real NES samples (DPCM), played as 4-bit samples through the SID volume register
- "SID flavour": filter sweeps, moving pulse width and punchier drums, from none at all to full (60% is recommended)
- Export that runs on a C64 with two SIDs, tested in VICE and on a C64 Ultimate

**No music is included.** You need your own `.nsf` files.

## Running it on your own computer

The [online player](https://the-cactus-man.github.io/NSF2SID/) does the same thing without installation. A local copy is useful if you want it offline, want your collection in the list every time, or want to use the command line tools.

1. Install [Node.js](https://nodejs.org), version 20 or newer (developed and tested with version 24).
2. Download this project (**Code → Download ZIP**) and unpack it.
3. Start the player:
   - **Windows:** double-click `start.bat`
   - **Mac/Linux:** run `sh start.sh` in the folder (not tested yet)
4. The player opens at http://localhost:6581/. Click **Open files** or **Open folder** and choose your `.nsf` files, or drop them on the page.

There is nothing else to install; the project has no dependencies. Your files are never uploaded anywhere, neither here nor in the online player: everything happens in your browser.

Opened files are forgotten when you reload the page. To have them in the list every time, put them in the `NSF` folder (subfolders work too).

To quit, close the black window or press Ctrl+C in it. Closing the browser tab is not enough.

## Playing on a C64

Choose a song and click `.prg` or `.sid` next to **Save song**. Both kinds are made for two SIDs: they need **PAL**, **two SIDs of type 6581** and the second SID at **`$D420`**. A `.sid` player must support 2SID files, otherwise parts of the music are missing. Start a `.prg` with `RUN`. The screen goes blank while the music plays (the timing needs it), and that is normal.

**VICE (x64sc):** in the SID settings, choose 6581, one extra SID and the address `$D420`. Choose mono in the sound settings; in stereo each chip gets its own speaker.

**C64 Ultimate / Ultimate 64:** use the `.cfg` file described below.

### What is the `.cfg` file for?

It is a settings file for the C64 Ultimate and Ultimate 64. It contains no music, and you do not need it for VICE or an ordinary C64.

These machines have two built-in SIDs, but they are not always set up the way the songs need. The `.cfg` file does that for you: two 6581 SIDs at `$D400` and `$D420`, mono, high sample level, PAL and 1 MHz.

Put it in the same folder as the `.prg`, with the same name (`Song 01.prg` and `Song 01.cfg`). The machine then loads it automatically when you start the program. The content is the same for every song, so you can also run one `.cfg` by hand from the menu and then play as many songs as you like.

The settings remain after the song, until you change them or restart without saving them. The file also unmaps any real SID chips in the sockets, so that they do not play at the same time.

### Troubleshooting

If the drums are missing, the second SID is probably not at `$D420`. If the samples are almost silent, the chip is probably set to 8580.

### From the command line

```
node tools/export.js "NSF/file.nsf" [songs] [--sid 60] [--without bass,lead,pwm,drums,samples] [--sid2 d420] [--out folder]
```

This writes both `.sid` and `.prg`. `songs` is for example `1-5,8`; leave it out for all of them. `--sid` is the SID flavour in percent. Songs that do not fit in memory together are split into several files. In a file with several songs, the space bar changes song.

## Limitations

- Expansion chips (VRC6, VRC7, FDS, MMC5, N163, Sunsoft 5B) are not heard
- NSF files that load below `$8000` are not supported
- Sound that a game writes directly to `$4011` is only heard in NES mode
- In songs with samples, pulse 2 does not go through the filter
- The "metallic" NES noise is imitated with a narrow pulse wave
- The SID emulator is made for this project and has a simplified 6581 filter, so VICE and real hardware can sound slightly different

## How it works

| File | Purpose |
|---|---|
| `src/cpu6502.js`, `src/nsf.js` | Run the music code in the NSF file |
| `src/apu.js` | NES sound chip: reference sound and the state of every frame |
| `src/arranger.js` | Balance, drums and attacks; effect tables for the SID flavour |
| `src/dpcm.js` | Converts samples |
| `src/translator.js` | Makes timed SID writes |
| `src/player6502.js`, `src/asm6502.js` | The same logic as a C64 routine, and the assembler that builds it |
| `src/export.js` | Finds the loop, packs the song and writes `.sid`/`.prg` |
| `src/sid.js` | SID emulator (6581) |
| `src/engine.js` | Ties the parts together |
| `web/`, `server.js` | The player |

Chip 1 plays pulse 1 (two voices) and the triangle. Chip 2 plays pulse 2 (two voices), noise and samples. A SID voice cannot raise its volume in the middle of a note without a click, so each pulse channel switches between two voices at a moment when the waveforms match.

If you change the logic in `translator.js`, make the same change in `player6502.js`. `tools/` has scripts that compare the two, and compare the SID sound with the NES. Code comments and the output of those scripts are in Swedish.

## License

[MIT](LICENSE). The license covers the code in this project, not any music you play with it.
