import json, subprocess, sys
A='/mnt/user-data/uploads/kathavani-fyp/assets/audio/'
AMB={'rain':A+'ambience/rain.mp3','wind':A+'ambience/wind.mp3','birds':A+'ambience/birds-day-2.mp3','village':A+'ambience/village.mp3'}
SFX={'whoosh':A+'sfx/whoosh-2.mp3','thud':A+'sfx/thud.mp3','cloth':A+'sfx/cloth.mp3','whoosh1':A+'sfx/whoosh.mp3'}
MUSIC=A+'music/indian-music-with-sitar-tanpura-and-sarangi.mp3'
DUR=json.load(open('voice/durs.json'))
order=sys.argv[1].split(','); out=sys.argv[2] if len(sys.argv)>2 else 'work/final.mp4'
XF=0.7
sc=[json.load(open(f'work/{n}.json')) for n in order]
offs=[];o=0
for i,s in enumerate(sc):
    offs.append(o); o+=s['D']-(XF if i<len(sc)-1 else 0)
total=o
# video: xfade chain
cmd=['ffmpeg','-v','error','-y']
for n in order: cmd+=['-i',f'work/{n}.mp4']
vf=[];prev='0:v'
for i in range(1,len(order)):
    lab=f'v{i}'; vf.append(f'[{prev}][{i}:v]xfade=transition=fade:duration={XF}:offset={offs[i]:.3f}[{lab}]'); prev=lab
n=len(order); inputs=[];af=[];mix=[]
def add(path,start,vol,loop_dur=None,fade=0.6):
    k=n+len(inputs); inputs.append(path)
    f=f'[{k}:a]aresample=48000,aformat=channel_layouts=stereo'
    if loop_dur: f=f'[{k}:a]aresample=48000,aformat=channel_layouts=stereo,aloop=loop=-1:size=2e9,atrim=0:{loop_dur:.3f},afade=t=in:d={fade},afade=t=out:st={max(0,loop_dur-fade):.3f}:d={fade}'
    f+=f',volume={vol}dB,adelay={int(start*1000)}|{int(start*1000)}[a{k}]'; af.append(f); mix.append(f'[a{k}]')
for i,s in enumerate(sc):
    for lid,(a,b) in s['T'].items(): add(DUR[lid]['file'],offs[i]+a,0)
    for c in s['cues']:
        if c[0] in AMB: add(AMB[c[0]],offs[i]+c[1],-17,loop_dur=c[2]-c[1],fade=1.0)
        else: add(SFX[c[0]],offs[i]+c[1],-8)
add(MUSIC,0,-21,loop_dur=total,fade=2.5)
for p in inputs: cmd+=(['-stream_loop','-1'] if False else [])+['-i',p]
fc=';'.join(vf+af+[''.join(mix)+f'amix=inputs={len(mix)}:normalize=0,alimiter=limit=0.9,loudnorm=I=-14:TP=-1.5[aout]'])
cmd+=['-filter_complex',fc,'-map',f'[{prev}]' if n>1 else '0:v','-map','[aout]','-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-t',f'{total:.3f}',out]
subprocess.run(cmd,check=True); print(out,round(total,1))
