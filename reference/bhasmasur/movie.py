import json, math, sys, numpy as np, cv2
from engine import *
from fx import *
from cutout import cut
BG='/mnt/user-data/uploads/bhasmasur/bg/'
DUR=json.load(open('voice/durs.json'))
def L(p): return load_layer(p)
def cutl(full,empty,prefix):
    return [dict(L=load_layer(o['file']),x=o['x'],y=o['y']) for o in cut(BG+full+'.png',BG+empty+'.png','work',prefix)]
class Actor:
    def __init__(s,L,x,y,t_in=None,phase=0.0,pop=0.75):
        s.poses=[(None,L,x,y)]; s.t_in=t_in; s.phase=phase; s.pop=pop; s.move=None; s.out=None; s.ash=None; s.xf=0.3
    def swap(s,t,L,x,y): s.poses.append((t,L,x,y)); return s
    def draw(s,c,t):
        if s.t_in is not None and t<s.t_in: return
        if s.out and t>=s.out[0]+s.out[1]: return
        # active pose and crossfade
        cur=[p for p in s.poses if p[0] is None or p[0]<=t]
        items=[(cur[-1],1.0)]
        if len(cur)>1 and t-cur[-1][0]<s.xf:
            k=(t-cur[-1][0])/s.xf; items=[(cur[-2],1-k),(cur[-1],k)]
        for (pt,Lp,x,y),w in items: s._draw1(c,t,Lp,x,y,w)
    def _draw1(s,c,t,Lp,x,y,w):
        h,wd=Lp.shape[:2]; p=99 if s.t_in is None else (t-s.t_in)/s.pop
        if p<1: sy=ease_out_back(p); topw=0.55+0.45*min(1,p*1.3); al=min(1,p*4)
        else: sy,topw,al=1,1,1
        if s.out:  # fade/fold out
            q=(t-s.out[0])/s.out[1]
            if q>0: al*=max(0,1-q)
        dx=dy=0; lean=0
        if s.move: dx,dy,lean=s.move(t)
        sy*=1+0.012*math.sin(2*math.pi*t/3.5+s.phase)
        sway=0.4*math.sin(2*math.pi*t/5+s.phase*1.7)+lean
        Lw=warp_layer(Lp,max(sy,0.01),topw)
        if s.ash and t>=s.ash[0]:
            prog=(t-s.ash[0])/s.ash[1]; Lw=s.ash[2].mask(Lw,prog); s.ash[2].particles(c,prog,t-s.ash[0])
        if abs(sway)>0.01:
            hh,ww=Lw.shape[:2]; M=cv2.getRotationMatrix2D((ww/2,hh),sway,1); Lw=cv2.warpAffine(Lw,M,(ww,hh),borderValue=0)
        Lw=Lw.copy(); Lw[...,3]*=al*w
        bx=x+dx+wd/2; by=y+dy+h
        if w>0.5 and not s.ash: shadow(c,bx,y+h,wd,min(1,max(0,p))*al)
        comp(c,Lw,int(bx-Lw.shape[1]/2),int(by-Lw.shape[0]))
def timeline(lead,ids,gap=0.45,tail=1.2,extra=None):
    T={};t=lead;extra=extra or {}
    for i in ids:
        t+=extra.get(i,0); T[i]=(t,t+DUR[i]['dur']); t=T[i][1]+gap
    return T,t-gap+tail
class Cam:
    def __init__(s,keys): s.k=sorted(keys)
    def at(s,t):
        k=s.k
        if t<=k[0][0]: return k[0][1:]
        for a,b in zip(k,k[1:]):
            if t<=b[0]:
                u=ease_io((t-a[0])/max(1e-6,b[0]-a[0])); return tuple(a[i]+(b[i]-a[i])*u for i in (1,2,3))
        return k[-1][1:]
def shoot(name,bg,dur,draw,cam,T,shake=None,fps=FPS,post=None):
    W=Writer(f'work/{name}.mp4')
    for f in range(int(round(dur*fps))):
        t=f/fps; c=bg.copy(); draw(c,t)
        cx,cy,z=cam.at(t)
        if shake: sx,sy=shake(t); cx+=sx; cy+=sy
        fr=camera(c,cx,cy,z)*VIG
        txt=None;al=0
        for i,(a,b) in T.items():
            if a-0.15<=t<=b+0.35 and i!='L22': txt=json_text[i]; al=min(1,(t-a+0.15)/0.25,(b+0.35-t)/0.25)
        if post: fr=post(fr,t)
        fr=subtitle(fr,txt,al); W.put(fr)
    W.close()
import importlib.util as _u
_sp=_u.spec_from_file_location('mv','make_voices.py');_mv=_u.module_from_spec(_sp);_sp.loader.exec_module(_mv)
json_text={i:t for i,_,t in _mv.LINES}
