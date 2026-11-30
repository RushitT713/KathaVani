import numpy as np, cv2, math, random
from PIL import Image, ImageDraw, ImageFont
from engine import *
U='/mnt/user-data/uploads'
FONT=U+'/kathavani-fyp/assets/fonts/NotoSerifGujarati-SemiBold.ttf'
def sprite(name,h):
    im=Image.open(f'{U}/kathavani-fyp/assets/sky/{name}.png').convert('RGBA'); bb=im.getbbox(); im=im.crop(bb)
    w=int(im.width*h/im.height); im=im.resize((w,h),Image.LANCZOS)
    a=np.asarray(im).astype(np.float32); return np.dstack([np.broadcast_to(PAINT,a[...,:3].shape),a[...,3:]/255])
BIRD=[None,None]
def birds(canvas,t,flock,h=34):
    if BIRD[0] is None or BIRD[0].shape[0]!=h: BIRD[0]=sprite('bird_a',h);BIRD[1]=sprite('bird_b',h)
    for (x0,y0,vx,ph) in flock:
        x=x0+vx*t; y=y0+6*math.sin(t*1.3+ph)
        fr=BIRD[int((t*4+ph))%2]
        comp(canvas,fr,int(x),int(y))
def glow(canvas,cx,cy,r,strength,color=(255,214,150)):
    if strength<=0: return
    H,W=canvas.shape[:2]; y0,y1=int(max(0,cy-r)),int(min(H,cy+r)); x0,x1=int(max(0,cx-r)),int(min(W,cx+r))
    yy,xx=np.mgrid[y0:y1,x0:x1]; d=np.sqrt((xx-cx)**2+(yy-cy)**2)/r
    g=np.clip(1-d,0,1)**2*strength
    canvas[y0:y1,x0:x1]=canvas[y0:y1,x0:x1]+g[...,None]*(np.array(color,np.float32)-canvas[y0:y1,x0:x1])*0.85
def rain(canvas,t,strength,seed=3):
    if strength<=0: return
    H,W=canvas.shape[:2]; rng=np.random.default_rng(seed); n=220
    xs=rng.uniform(0,W+300,n); ys=rng.uniform(0,H,n); sp=rng.uniform(900,1300,n); ln=rng.uniform(18,34,n)
    ov=np.zeros((H,W),np.float32)
    for i in range(n):
        y=(ys[i]+sp[i]*t)%(H+60)-30; x=(xs[i]-0.25*sp[i]*t)%(W+300)-150
        cv2.line(ov,(int(x),int(y)),(int(x-ln[i]*0.25),int(y-ln[i])),1.0,2,cv2.LINE_AA)
    a=ov*0.55*strength; canvas[:]=canvas*(1-a[...,None])+PAINT*a[...,None]
    canvas*= (1-0.12*strength)
class Leaves:
    def __init__(s,n,region,seed=1):
        rng=np.random.default_rng(seed); s.p=[]
        x0,y0,x1,y1=region
        for i in range(n): s.p.append(dict(x=rng.uniform(x0,x1),y=rng.uniform(y0,y1),t0=rng.uniform(0,6),vy=rng.uniform(35,60),amp=rng.uniform(15,40),f=rng.uniform(.5,1),sz=rng.uniform(7,11),rot=rng.uniform(0,6)))
        s.H=None
    def draw(s,canvas,t,wind=0):
        H,W=canvas.shape[:2]
        for p in s.p:
            tt=(t+p['t0'])%9
            y=p['y']+p['vy']*tt; x=p['x']+p['amp']*math.sin(tt*p['f']*2*math.pi)+wind*tt
            if y>H-40: continue
            fade=min(1,tt/0.8)*min(1,(H-40-y)/80)
            ang=math.degrees(p['rot']+math.sin(tt*2)*0.8)
            r=int(p['sz'])+3; xi,yi=int(x),int(y)
            if xi-r<0 or yi-r<0 or xi+r>=W or yi+r>=H: continue
            m=np.zeros((2*r,2*r),np.float32); cv2.ellipse(m,(r,r),(int(p['sz']),max(2,int(p['sz']*0.42))),ang,0,360,1.0,-1,cv2.LINE_AA)
            m=(m*0.9*fade)[...,None]; roi=canvas[yi-r:yi+r,xi-r:xi+r]; roi[:]=roi*(1-m)+PAINT*m
class Ash:
    """Dissolve an actor top-down into rising ash particles."""
    def __init__(s,L,x,y,seed=5):
        a=L[...,3]; ys,xs=np.nonzero(a>0.5); rng=np.random.default_rng(seed)
        k=rng.choice(len(ys),min(1400,len(ys)),replace=False)
        s.px=xs[k]+x; s.py=ys[k]+y; s.h=L.shape[0]; s.y0=y; s.rng=rng
        s.vx=rng.normal(0,40,len(k)); s.vy=rng.uniform(-140,-40,len(k)); s.life=rng.uniform(1.2,2.4,len(k))
        s.noise=cv2.resize(rng.random((16,16)).astype(np.float32),(L.shape[1],L.shape[0]))
    def front(s,p): return p*1.25*s.h   # dissolve line from top, rows
    def mask(s,L,p):
        nz=cv2.resize(s.noise,(L.shape[1],L.shape[0])) if s.noise.shape!=L.shape[:2] else s.noise
        rows=np.arange(L.shape[0])[:,None]+nz*60
        keep=(rows>s.front(p)).astype(np.float32)
        M=L.copy(); M[...,3]*=keep; return M
    def particles(s,canvas,p,t_since):
        rel=(s.py-s.y0)
        start=rel/(1.25*s.h)   # progress when each pixel dissolves
        for i in np.nonzero(p>start)[0]:
            age=(p-start[i])*2.2
            if age>s.life[i]: continue
            x=s.px[i]+s.vx[i]*age; y=s.py[i]+s.vy[i]*age-20*age*age
            f=1-age/s.life[i]; c=(PAINT*0.75+np.array([60,55,50],np.float32)*0.25)
            r=2 if i%3 else 3
            x,y=int(x),int(y)
            if 0<=x<canvas.shape[1]-r and 0<=y<canvas.shape[0]-r:
                canvas[y-r:y+r,x-r:x+r]=canvas[y-r:y+r,x-r:x+r]*(1-f)+c*f
_fonts={}
def font(sz):
    if sz not in _fonts: _fonts[sz]=ImageFont.truetype(FONT,sz,layout_engine=ImageFont.Layout.RAQM)
    return _fonts[sz]
def wrap(text,f,maxw):
    words=text.split(); lines=[];cur=''
    for w in words:
        c=(cur+' '+w).strip()
        if f.getlength(c)<=maxw: cur=c
        else: lines.append(cur);cur=w
    lines.append(cur); return lines
_subcache={}
def subtitle(frame,text,alpha=1.0):
    if not text or alpha<=0: return frame
    key=text
    if key not in _subcache:
        f=font(46); lines=wrap(text,f,1500); lh=66; h=lh*len(lines)+30
        im=Image.new('RGBA',(OW,h),(0,0,0,0)); d=ImageDraw.Draw(im)
        for i,l in enumerate(lines):
            w=f.getlength(l); x=(OW-w)/2; y=12+i*lh
            d.text((x,y),l,font=f,fill=(250,240,226,255),stroke_width=5,stroke_fill=(45,12,6,255))
        _subcache[key]=np.asarray(im).astype(np.float32)
    s=_subcache[key]; h=s.shape[0]; y0=OH-h-26
    band=frame[y0-10:OH].astype(np.float32)
    # soft dark gradient behind text
    g=np.linspace(0,1,band.shape[0])[:,None,None]*0.55*alpha
    frame[y0-10:OH]=band*(1-g)+np.array([30,8,4],np.float32)*g
    a=s[...,3:]/255*alpha; frame[y0:y0+h]=frame[y0:y0+h]*(1-a)+s[...,:3]*a
    return frame
def vignette_mask():
    yy,xx=np.mgrid[0:OH,0:OW]; d=np.sqrt(((xx-OW/2)/(OW/2))**2+((yy-OH/2)/(OH/2))**2)
    return (1-np.clip(d-0.75,0,1)*0.45).astype(np.float32)[...,None]
VIG=vignette_mask()
