// C64-spelrutinen. Samma logik som translator.js, i 6502-assembler.
//
// Tidslinje per bildruta (CIA 1 timer A räknar ner från N-1):
//   0      räkna LFO, filter, faser och väntetider
//   SINGLES filter, bas och brus
//   SLOT   puls 1, GAP cykler senare puls 2. 
//   +dt    fasriktiga röstbyten, väntade in mot timern, minst 1024 cykler efter SLOT
//   sist   nästa rad läses, reservröster parkeras och förbereds (klart långt före nästa SLOT)
// Data: varje stämma är en ström av block. 1..63 = så många händelser följer,
// $80+n + adress = spela n händelser från en tidigare plats, 0 = börja om från loopen.
// Händelse: antal bildrutor, lvl | aux<<4 | on<<7, frekvens lo, hi. Stämma 5 är samplingar: aux 1, lvl = takt, adress lo, hi.
// Samplingar: CIA 2 timer A ger ett NMI per punkt (minst 178 cykler) som skriver nästa volymvärde till chip 2 (39 cykler).
// Runt exakta skrivningar spärras NMI:t. Det väntar då och kommer direkt efteråt, så inget tappas.
import { assemble } from './asm6502.js';
import { digiPeriod } from './dpcm.js';
import { PW, NOISE_PW, NOISE_WAVE, BASS_PW, LFO_STEP, MAX_WAIT, MID, PARK, PARK_F } from './translator.js';

export const ORG = 0x0801, SLOT = 7300, GAP = 400, SINGLES = 6200;
const PERIODS = Array.from({ length: 16 }, (_, i) => digiPeriod(i) - 1);
const lo = a => a.map(x => x & 255).join(','), hi = a => a.map(x => x >> 8).join(',');

function mulAdd(N) { // acc += f * N (24 bitar), utrullat för konstanten N
  let s = '';
  for (let b = 0; N >> b; b++) {
    if (b) s += ' asl m0\n rol m1\n rol m2\n';
    if (N >> b & 1) s += ' clc\n lda acc0,x\n adc m0\n sta acc0,x\n lda acc1,x\n adc m1\n sta acc1,x\n lda acc2,x\n adc m2\n sta acc2,x\n';
  }
  return s;
}

export function buildPlayer({ N, sid2, fx, songs }) {
  const src = `
p = $f7
pa = $fb
pb = $fd
SID1 = $d400
SID2 = ${sid2}
 .word stubend
 .word 10
 .byte $9e,$32,$30,$36,$31,0
stubend: .word 0
 jmp prg         ; SYS 2061
; ---- vänta till exakt wh:wl på timern. Ligger först så att hoppen inte korsar en sidgräns.
wait: lda digion
 beq waitex
 lda wl          ; spärra samplingens NMI 75 cykler i förväg
 clc
 adc #75
 sta nl
 lda wh
 adc #0
 sta nh
waitn: lda $dc05
 cmp nh
 bcc waitm
 bne waitn
 lda $dc04
 cmp nl
 bcs waitn
waitm: lda #$01
 sta $dd0d
waitex: lda $dc05
 cmp wh
 bcc waitok
 bne waitex
 lda $dc04
 cmp wl
 bcs waitex
waitok: lda wl
 sec
 sbc $dc04       ; så många cykler för sent är vi (0-47) ...
 cmp #48
 bcc wait2
 lda #47
wait2: sta slide+1
 clv
slide: bvc slide+2 ; ... så hoppa över lika många cykler här
 .byte ${new Array(46).fill('$c9').join(',')},$c5,$ea
 rts
; ---- samplingens NMI
nmi: sta nmia+1
nmip: lda $ffff
 sta SID2+$18
 inc nmip+1
 bne nmia
 inc nmip+2
nmia: lda #0
 jmp $dd0c       ; där ligger RTI, och läsningen av $dd0d på köpet kvitterar avbrottet
; ---- släpp fram NMI igen (rör inte A, X, Y)
rearm: pha
 lda digion
 beq rearm1
 lda #$81
 sta $dd0d
rearm1: pla
 rts
; ---- fristående .prg: mellanslag = nästa låt
prg: sei
 lda #$7f
 sta $dc0d
 lda #$35
 sta $01
 lda #0
 sta song
prgsong: lda song
 jsr init
prgloop: lda $dc0d
 lsr
 bcc prgloop
 jsr play
 lda #$7f
 sta $dc00
 lda $dc01
 and #$10
 cmp key
 beq prgloop
 sta key
 cmp #0
 bne prgloop
 ldx song
 inx
 cpx #${songs}
 bcc prgset
 ldx #0
prgset: stx song
 jmp prgsong
song: .byte 0
key: .byte $10

; ---- init, A = låt
init: ldy #0
 sty p+1
 asl
 rol p+1
 asl
 rol p+1
 asl
 rol p+1
 asl
 rol p+1
 asl
 rol p+1
 clc
 adc #<songtab
 sta p
 lda p+1
 adc #>songtab
 sta p+1
 lda $01
 pha
 lda #$35
 sta $01
 lda #$7f        ; inga NMI från CIA 2
 sta $dd0d
 lda $dd0d
 lda #$40        ; RTI i $dd0c
 sta $dd0c
 lda #<nmi
 sta $0318
 sta $fffa
 lda #>nmi
 sta $0319
 sta $fffb
 lda #$0b        ; släck skärmen: inga badlines som stör tidtagningen
 sta $d011
 lda #0
 ldx #$18
clrsid: sta SID1,x
 sta SID2,x
 dex
 bpl clrsid
 ldx #varend-vars
clrvar: sta vars-1,x
 dex
 bne clrvar
 ldx #0
 ldy #0
cpsong: lda (p),y
 sta tokl,x
 iny
 lda (p),y
 sta tokh,x
 iny
 lda (p),y
 sta loopl,x
 iny
 lda (p),y
 sta looph,x
 iny
 inx
 cpx #5
 bne cpsong
 lda #63
 sta env
 sta env+1
 lda #${MID >> 16}
 sta acc2
 sta acc2+1
 lda #${fx.route[0]}
 sta SID1+$17
 lda #${fx.modeVol[0]}
 sta SID1+$18
 ldy #20         ; puls 2 går inte genom filtret i låtar med samplingar
 lda (p),y
 sta route2
 sta SID2+$17
 iny
 lda (p),y
 sta vol2
 sta SID2+$18
 ldy #3
parkall: sty tmp
 lda vlo,y
 sta pb
 lda vhi,y
 sta pb+1
 jsr park
 ldy tmp
 dey
 bpl parkall
 jsr readrow
 lda #<${N - 1}
 sta $dc04
 lda #>${N - 1}
 sta $dc05
 lda #$11
 sta $dc0e
 pla
 sta $01
 rts

; ---- läs nästa rad till next*
readrow: ldx #4
rr: lda dur,x
 beq rrneed
 dec dur,x
 lda #0
 sta non,x
 jmp rrnext
rrneed: lda left,x
 bne rrev
rrtok: lda tokl,x
 sta p
 lda tokh,x
 sta p+1
 ldy #0
 lda (p),y
 bne rrt1
 lda loopl,x
 sta tokl,x
 lda looph,x
 sta tokh,x
 jmp rrtok
rrt1: bmi rrref
 sta left,x
 asl
 asl
 sec             ; +1 för räknarbyten
 adc tokl,x
 sta tokl,x
 lda tokh,x
 adc #0
 sta tokh,x
 lda p
 clc
 adc #1
 sta evl,x
 lda p+1
 adc #0
 sta evh,x
 jmp rrev
rrref: and #$7f
 sta left,x
 iny
 lda (p),y
 sta evl,x
 iny
 lda (p),y
 sta evh,x
 lda tokl,x
 clc
 adc #3
 sta tokl,x
 bcc rrev
 inc tokh,x
rrev: dec left,x
 lda evl,x
 sta p
 clc
 adc #4
 sta evl,x
 lda evh,x
 sta p+1
 adc #0
 sta evh,x
 ldy #0
 lda (p),y
 sec
 sbc #1
 sta dur,x
 iny
 lda (p),y
 pha
 and #15
 sta nlv,x
 pla
 lsr
 lsr
 lsr
 lsr
 pha
 and #7
 sta nau,x
 pla
 lsr
 lsr
 lsr
 sta non,x
 iny
 lda (p),y
 sta nfl,x
 iny
 lda (p),y
 sta nfh,x
rrnext: dex
 bmi rrdone
 jmp rr
rrdone: rts

; ---- en bildruta
play: lda $01
 pha
 lda #$35
 sta $01
 ldx #24
cpnext: lda next,x
 sta cur,x
 dex
 bpl cpnext
; pulsbredds-LFO
 ldx #1
lfo: lda lfl,x
 clc
 adc stepl,x
 sta lfl,x
 lda lfh,x
 adc steph,x
 sta lfh,x
 lsr
 tay
 lda pwtl,y
 sta offl,x
 lda pwth,y
 sta offh,x
 ldy cau,x
 lda offl,x
 clc
 adc pwl,y
 sta ppl,x
 lda offh,x
 adc pwh,y
 sta pph,x
 dex
 bpl lfo
; filtersvep
 ldx #1
flt: ldy fltch,x
 lda con,y
 beq fltinc
 lda #0
 sta env,x
 beq fltset
fltinc: lda env,x
 cmp #63
 bcs fltset
 inc env,x
fltset: lda clv,y
 beq fltk
 lda cfh,y
 sta fhk,x
fltk: ldy env,x
 txa
 bne flt2
 lda swp1,y
 jmp fltadd
flt2: lda swp2,y
fltadd: clc
 adc fhk,x
 bcc fltok
 lda #255
fltok: sta cut,x
 dex
 bpl flt
 ldx #0
 jsr calc
 ldx #1
 jsr calc
 lda #<SW2
 sta wl
 lda #>SW2
 sta wh
 jsr wait
 lda cut
 sta SID1+$16
 lda cut+1
 sta SID2+$16
 jsr rearm
; bas = stämma 2, brus = stämma 3
 lda #<SID1+14
 sta pa
 lda #>SID1+14
 sta pa+1
 ldy cau+2
 lda bwave,y
 sta wave
 lda offl
 sta spl
 lda offh
 clc
 adc bpwh,y      ; låga byten i BASS_PW är 0
 sta sph
 ldx #2
 jsr single
 lda #<SID2+14
 sta pa
 lda #>SID2+14
 sta pa+1
 ldy cau+3
 lda nwave,y
 sta wave
 lda npwl,y
 sta spl
 lda npwh,y
 sta sph
 ldx #3
 jsr single
 jsr digi
 ldx #0
 jsr now
 ldx #1
 jsr now
; fasriktiga byten i tidsordning
 ldx #0
 lda mode
 cmp #2
 bne second
 lda mode+1
 cmp #2
 bne first
 lda dtl+1       ; puls 2 räknar från en tidpunkt GAP cykler senare
 clc
 adc #<${GAP}
 sta d0
 lda dth+1
 adc #>${GAP}
 sta d1
 lda dtl
 cmp d0
 lda dth
 sbc d1
 bcc first
 ldx #1
 jsr swap
 ldx #0
 jsr swap
 jmp done
first: jsr swap
second: ldx #1
 lda mode,x
 cmp #2
 bne done
 jsr swap
done: jsr readrow  ; först nu: beräkningen före SLOT är den trånga delen
 ldx #0
 jsr later
 ldx #1
 jsr later
 lda #${fx.route[0]}  ; skrivs om varje bildruta: då hörs chip 2 även om det slås på mitt i låten
 sta SID1+$17
 lda #${fx.modeVol[0]}
 sta SID1+$18
 lda route2
 sta SID2+$17
 lda digion      ; samplingen sköter volymen själv
 bne volset
 lda vol2
 sta SID2+$18
volset: pla
 sta $01
 rts

; ---- sampling: starta om, byt takt eller sluta
digi: lda cau+4
 bne digi1
 lda digion
 beq digirts
 lda #0
 sta digion
 lda #$7f
 sta $dd0d
 lda #15
 sta SID2+$18
digirts: rts
digi1: ldy clv+4
 lda dperl,y     ; ny takt gäller från nästa punkt
 sta $dd04
 lda dperh,y
 sta $dd05
 lda con+4
 beq digirts
 lda #$7f
 sta $dd0d
 lda cfl+4
 sta nmip+1
 lda cfh+4
 sta nmip+2
 lda #1
 sta digion
 lda #$11
 sta $dd0e
 lda $dd0d
 lda #$81
 sta $dd0d
 rts

; ---- bestäm vad pulspar X ska göra
calc: lda #0
 sta mode,x
 lda clv,x
 sta vn,x
 cmp level,x
 beq calcf
 bcc calcf
 cmp prep,x
 beq calcup
 lda level,x     ; ingen förberedd röst: vänta en bildruta
 sta vn,x
 jmp calcf
calcup: inc mode,x
calcf: lda #0
 sta prep,x
 lda vn,x
 beq calcm
 lda cfl,x
 sta fl,x
 lda cfh,x
 sta fh,x
calcm: lda mode,x
 bne calcm2
 jmp calcacc
calcm2:
 lda level,x
 bne calcm3
tomid: jmp calcmid
calcm3: lda fh,x
 beq tomid
; dt = (MID - acc - f * 1024) / f + 1 + 1024
 lda fl,x
 sta m0
 lda fh,x
 asl m0
 rol
 asl m0
 rol
 sta m1          ; m = f * 4, dvs. f * 1024 utan lägsta byten (mod 2^24)
 lda #0
 sec
 sbc acc0,x
 sta d0
 lda #0
 sbc acc1,x
 sta d1
 lda #${MID >> 16}
 sbc acc2,x
 sta r0
 lda d1
 sec
 sbc m0
 sta d1
 lda r0
 sbc m1
 sta r0
 lda #0
 sta r1
 jsr div
 lda acc0,x      ; den nya rösten börjar på MID, inte MID + (f - rest)
 clc
 adc r0
 sta acc0,x
 lda acc1,x
 adc r1
 sta acc1,x
 bcc divc
 inc acc2,x
divc:
 lda acc0,x
 sec
 sbc fl,x
 sta acc0,x
 lda acc1,x
 sbc fh,x
 sta acc1,x
 bcs divd
 dec acc2,x
divd:
 lda d0
 clc
 adc #1
 sta dtl,x
 lda d1
 adc #4          ; + 1024
 sta dth,x
 lda dtl,x
 cmp #<${MAX_WAIT}
 lda dth,x
 sbc #>${MAX_WAIT}
 bcs calcmid
 inc mode,x      ; 2 = fasriktigt byte
 jmp clash
calcmid: lda #0
 sta acc0,x
 sta acc1,x
 lda #${MID >> 16}
 sta acc2,x
calcacc: lda fl,x
 sta m0
 lda fh,x
 sta m1
 lda #0
 sta m2
${mulAdd(N)} rts

; ---- r1:r0:d1:d0 / f -> kvot d1:d0, rest r1:r0
div: ldy #16
div1: asl d0
 rol d1
 rol r0
 rol r1
 bcs divsub
 lda r0
 cmp fl,x
 lda r1
 sbc fh,x
 bcc divno
divsub: lda r0
 sec
 sbc fl,x
 sta r0
 lda r1
 sbc fh,x
 sta r1
 inc d0
divno: dey
 bne div1
 rts

; ---- byter båda pulserna röst inom 350 cykler? Låt då puls 2 vänta en period till.
clashx: jmp lead8
clash: cpx #1
 bne clashx
 lda mode
 cmp #2
 bne clashx
 lda dtl+1
 sec
 sbc dtl
 sta m0
 lda dth+1
 sbc dth
 sta m1
 lda m0
 clc
 adc #<${GAP + 350}
 sta m0
 lda m1
 adc #>${GAP + 350}
 sta m1
 lda m0
 cmp #<700
 lda m1
 sbc #>700
 bcs clashx
; o1 = f - rest: så långt förbi MID hamnade första korsningen. Kvar till nästa: 2^24 - o1
 lda fl+1
 sec
 sbc r0
 sta m0
 lda fh+1
 sbc r1
 sta m1
 lda #0
 sec
 sbc m0
 sta d0
 lda #0
 sbc m1
 sta d1
 lda #0
 sbc #0
 sta r0
 lda #0
 sta r1
 jsr div
 lda d0
 sec             ; + 1
 adc dtl+1
 sta wl
 lda d1
 adc dth+1
 sta wh
 lda wl
 cmp #<${MAX_WAIT}
 lda wh
 sbc #>${MAX_WAIT}
 bcs clashno
 lda wl
 sta dtl+1
 lda wh
 sta dth+1
; acc += o1 - o2, o2 = f - ny rest
 lda m0
 clc
 adc acc0+1
 sta acc0+1
 lda m1
 adc acc1+1
 sta acc1+1
 bcc clash1
 inc acc2+1
clash1: lda acc0+1
 clc
 adc r0
 sta acc0+1
 lda acc1+1
 adc r1
 sta acc1+1
 bcc clash2
 inc acc2+1
clash2: lda acc0+1
 sec
 sbc fl+1
 sta acc0+1
 lda acc1+1
 sbc fh+1
 sta acc1+1
 bcs clashno
 dec acc2+1
clashno:
; Vid bytet startar den nya rösten 8 cykler innan den gamla stannar på MID: acc += f * 8
lead8: lda #0
 sta m2
 lda fl,x
 sta m0
 lda fh,x
 ldy #3
lead: asl m0
 rol
 rol m2
 dey
 bne lead
 sta m1
 lda acc0,x
 clc
 adc m0
 sta acc0,x
 lda acc1,x
 adc m1
 sta acc1,x
 lda acc2,x
 adc m2
 sta acc2,x
 jmp calcacc

; ---- pa = aktiv röst, pb = reserv för par X
voices: txa
 asl
 ora act,x
 tay
 lda vlo,y
 sta pa
 lda vhi,y
 sta pa+1
 tya
 eor #1
 tay
 lda vlo,y
 sta pb
 lda vhi,y
 sta pb+1
 rts

; frekvensen skrivs alltid lika långt efter parets tidpunkt, så att faserna går att räkna ut
now: lda swtl,x
 sta wl
 lda swth,x
 sta wh
 lda mode,x
 cmp #1
 bne now1
 lda act,x
 eor #1
 sta act,x
now1: jsr voices
 jsr wait
 ldy #0
 lda fl,x
 sta (pa),y
 iny
 lda fh,x
 sta (pa),y
 lda mode,x
 beq now0
 cmp #1
 bne nowrts      ; 2: resten sker vid bytet
 lda level,x
 beq start
 inc mode,x      ; för långt till korsningen: tysta den gamla direkt (läge 3)
 inc mode,x
 jsr start
 jmp park
start: jsr setpw
 ldy #4
 lda #$41
 sta (pa),y
 lda vn,x
 sta level,x
nowrts: jmp rearm
now0: lda vn,x
 beq nowsr
 jsr setpw
nowsr: lda vn,x
 sta level,x
 asl
 asl
 asl
 asl
 ldy #6
 sta (pa),y
 jmp rearm
setpw: ldy #2
 lda ppl,x
 sta (pa),y
 iny
 lda pph,x
 sta (pa),y
 rts

later: jsr voices
 lda mode,x
 cmp #1
 bne prepare
 jsr park
; gata om reservrösten ohörbart om nästa bildruta är starkare
prepare: lda nlv,x
 cmp level,x
 beq prepno
 bcc prepno
 sta prep,x
 lda mode,x
 bne prepgo
 jsr park        ; tyst sedan förra bildrutan: ställ om den exakt, så att små fel inte ärvs från ton till ton
prepgo: ldy #4
 lda #$20
 sta (pb),y
 lda nlv,x
 asl
 asl
 asl
 asl
 ldy #6
 sta (pb),y
 ldy #4
 lda #$21
 sta (pb),y
prepno: rts

swap: lda sstl,x
 sec
 sbc dtl,x
 sta wl
 lda ssth,x
 sbc dth,x
 sta wh
 lda act,x
 eor #1
 sta act,x
 jsr voices
 jsr wait
 ldy #0
 lda fl,x
 sta (pa),y
 iny
 lda fh,x
 sta (pa),y      ; starta den nya ...
 lda #0
 sta (pb),y      ; ... och stanna den gamla, båda mitt i vågen
 dey
 sta (pb),y
 ldy #4
 lda #$20
 sta (pb),y
 jmp start

; ---- nollställ rösten i pb och kör ackumulatorn till exakt MID
park: lda #$01
 sta $dd0d       ; tiden mellan skrivningarna nedan måste vara exakt
 ldy #2
 lda #0
 sta (pb),y
 iny
 sta (pb),y
 ldy #0
 lda #${PARK_F & 255}
 sta (pb),y
 iny
 lda #${PARK_F >> 8}
 sta (pb),y
 ldy #4
 lda #$48
 sta (pb),y
 lda #$40
 sta (pb),y      ; från denna skrivning ...
 ldy #${(PARK - 16) / 5}
parkw: dey
 bne parkw
 nop
 bit pa           ; 3 cykler
 ldy #1
 lda #0
 sta (pb),y      ; ... till denna: PARK cykler
 dey
 sta (pb),y
 ldy #4
 lda #$20
 sta (pb),y
 jmp rearm

; ---- bas/brus: X = stämma 2 eller 3, pa = röst
single: lda clv,x
 bne sgon
 lda level,x
 beq sgrts
 lda #0
 sta level,x
 ldy #6
 sta (pa),y
 lda swave,x
 ldy #4
 sta (pa),y
sgrts: rts
sgon: ldy #0
 lda cfl,x
 sta (pa),y
 iny
 lda cfh,x
 sta (pa),y
 iny
 lda spl
 sta (pa),y
 iny
 lda sph
 sta (pa),y
 lda wave
 sta swave,x
 lda con,x
 bne sgup
 lda level,x
 beq sgup
 clc
 adc sgstep-2,x
 sta tmp
 lda clv,x
 cmp tmp
 bcs sgup
 lda wave
 ora #1
 ldy #4
 sta (pa),y
 lda clv,x
 cmp level,x
 bcs sgrts
 jmp sgsr
sgup: ldy #4
 lda wave
 sta (pa),y
 jsr sgsr
 ldy #4
 lda wave
 ora #1
 sta (pa),y
 rts
sgsr: lda clv,x
 sta level,x
 asl
 asl
 asl
 asl
 ldy #6
 sta (pa),y
 rts

vlo: .byte <SID1,<SID1+7,<SID2,<SID2+7
vhi: .byte >SID1,>SID1+7,>SID2,>SID2+7
sgstep: .byte 1,2
fltch: .byte 2,1
bwave: .byte ${fx.bass ? 0x40 : 0x10},$40
bpwh: .byte ${hi(BASS_PW)}
nwave: .byte ${NOISE_WAVE.join(',')}
npwl: .byte ${lo(NOISE_PW)}
npwh: .byte ${hi(NOISE_PW)}
pwl: .byte ${lo(PW)}
pwh: .byte ${hi(PW)}
stepl: .byte ${lo(LFO_STEP)}
steph: .byte ${hi(LFO_STEP)}
swtl: .byte <SW0,<SW1
swth: .byte >SW0,>SW1
sstl: .byte <SW0+8,<SW1+8
ssth: .byte >SW0+8,>SW1+8
SW2 = ${N - 1 - SINGLES}
SW0 = ${N - 1 - SLOT}
SW1 = ${N - 1 - SLOT - GAP}
dperl: .byte ${lo(PERIODS)}
dperh: .byte ${hi(PERIODS)}
nl: .byte 0
nh: .byte 0
pwtl: .byte ${lo(fx.pw)}
pwth: .byte ${hi(fx.pw)}
swp1: .byte ${(fx.sweep[0] || new Array(64).fill(0)).join(',')}
swp2: .byte ${(fx.sweep[1] || new Array(64).fill(0)).join(',')}
; ---- variabler (nollställs av init, högst 255 byte)
vars:
${[['nlv', 5], ['nau', 5], ['non', 5], ['nfl', 5], ['nfh', 5], ['clv', 5], ['cau', 5], ['con', 5], ['cfl', 5], ['cfh', 5],
   ['dur', 5], ['left', 5], ['tokl', 5], ['tokh', 5], ['loopl', 5], ['looph', 5], ['evl', 5], ['evh', 5], ['level', 5], ['swave', 5],
   ['mode', 2], ['vn', 2], ['prep', 2], ['act', 2], ['fl', 2], ['fh', 2], ['acc0', 2], ['acc1', 2], ['acc2', 2], ['dtl', 2], ['dth', 2],
   ['lfl', 2], ['lfh', 2], ['offl', 2], ['offh', 2], ['ppl', 2], ['pph', 2], ['env', 2], ['fhk', 2], ['cut', 2], ['digion', 1], ['route2', 1], ['vol2', 1]].map(([n, k]) => `${n}: .byte ${new Array(k).fill(0)}`).join('\n')}
varend:
next = nlv
cur = clv
${['d0', 'd1', 'r0', 'r1', 'm0', 'm1', 'm2', 'wl', 'wh', 'wave', 'spl', 'sph', 'tmp'].map(n => n + ': .byte 0').join('\n')}
songtab:
`;
  const r = assemble(src, ORG);
  if (r.sym.varend - r.sym.vars > 255) throw new Error('För många variabler');
  return r;
}
