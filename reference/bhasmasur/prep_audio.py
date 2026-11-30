import numpy as np, wave, subprocess, glob, os, json
A='/mnt/user-data/uploads/bhasmasur/audio'
def rd(p):
    w=wave.open(p);x=np.frombuffer(w.readframes(w.getnframes()),np.int16).astype(np.float32);return x,w.getframerate()
def squeeze(x,R,maxgap=0.45):
    f=int(.02*R);n=len(x)//f;rms=np.sqrt((x[:n*f].reshape(n,f)**2).mean(1)+1e-9);q=20*np.log10(rms/32768)<-42
    keep=np.ones(n,bool);i=0
    while i<n:
        if q[i]:
            j=i
            while j<n and q[j]: j+=1
            L=j-i;mx=int(maxgap/.02)
            if L>mx: keep[i+mx//2:j-mx//2]=False
            i=j
        else:i+=1
    idx=np.repeat(keep,f); return np.concatenate([x[:n*f][idx],x[n*f:]])
out={}
for p in sorted(glob.glob(A+'/L*.wav')):
    b=os.path.basename(p)[:-4]; spk=b.split('_')[1]
    x,R=rd(p); x=squeeze(x,R)
    tmp='/tmp/sq.wav'
    with wave.open(tmp,'wb') as w: w.setnchannels(1);w.setsampwidth(2);w.setframerate(R);w.writeframes(x.astype(np.int16).tobytes())
    tempo=1.12 if spk=='narrator' else 1.06
    subprocess.run(['ffmpeg','-v','error','-y','-i',tmp,'-af',f'atempo={tempo},loudnorm=I=-16:TP=-1.5:LRA=7','-ar','48000','-ac','1',f'voice/{b}.wav'],check=True)
    d=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',f'voice/{b}.wav']))
    out[b.split('_')[0]]=dict(file=f'voice/{b}.wav',dur=d,spk=spk)
json.dump(out,open('voice/durs.json','w'),indent=1)
print(round(sum(v['dur'] for v in out.values()),1)); [print(k,v['spk'],round(v['dur'],2)) for k,v in out.items()]
