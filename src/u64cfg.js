// Inställningsfil för C64 Ultimate / Ultimate 64. Ligger den bredvid .prg-filen med samma namn
// (låt.prg + låt.cfg) läser maskinen in den automatiskt när programmet startas.
// Sektioner, namn och värden är tagna ur firmwarens källkod (u64_config.cc) och måste stämma
// tecken för tecken, även mellanslaget i " 1" och " 0 dB".
export const U64_CFG = `# NSF2SID: two 6581 at $D400 and $D420, mono, PAL, 1 MHz
[U64 Specific Settings]
System Mode=PAL
Turbo Control=Off
CPU Speed= 1

[SID Addressing]
SID Socket 1 Address=Unmapped
SID Socket 2 Address=Unmapped
UltiSID 1 Address=$D400
UltiSID 2 Address=$D420
UltiSID Range Split=Off

[UltiSID Configuration]
UltiSID 1 Filter Curve=6581
UltiSID 2 Filter Curve=6581
UltiSID 1 Filter Resonance=Low
UltiSID 2 Filter Resonance=Low
UltiSID 1 Combined Waveforms=6581
UltiSID 2 Combined Waveforms=6581
UltiSID 1 Digis Level=High
UltiSID 2 Digis Level=High

[Audio Mixer]
Vol UltiSid 1= 0 dB
Vol UltiSid 2= 0 dB
Pan UltiSID 1=Center
Pan UltiSID 2=Center
`;
