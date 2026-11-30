import numpy as np, cv2, subprocess, math
from PIL import Image
OW,OH,FPS=1920,1080,30
PAINT=np.array([240,228,212],np.float32)
def load_bg(p): return np.asarray(Image.open(p).convert('RGB')).astype(np.float32)
def load_layer(p):
    a=np.asarray(Image.open(p).convert('RGBA')).astype(np.float32)
    rgb=np.broadcast_to(PAINT,a[...,:3].shape).copy()   # repaint: removes red fringe
    return np.dstack([rgb,a[...,3:]/255.0])
def ease_out_back(t,s=1.9):
    t=min(max(t,0),1); t-=1; return 1+t*t*((s+1)*t+s)
def ease_io(t): t=min(max(t,0),1); return 0.5-0.5*math.cos(math.pi*t)
def warp_layer(L,sy,topw,sx=1.0):
    h,w=L.shape[:2]; nh=max(1,int(h*sy)); nw=max(1,int(w*sx))
    src=np.float32([[0,0],[w,0],[w,h],[0,h]])
    c=(nw*(1-topw))/2
    dst=np.float32([[c,0],[nw-c,0],[nw,nh],[0,nh]])
    M=cv2.getPerspectiveTransform(src,dst)
    return cv2.warpPerspective(L,M,(nw,nh),flags=cv2.INTER_LINEAR,borderValue=0)
def comp(canvas,L,x,y):
    h,w=L.shape[:2]; H,W=canvas.shape[:2]
    x0,y0=max(0,x),max(0,y); x1,y1=min(W,x+w),min(H,y+h)
    if x1<=x0 or y1<=y0: return
    l=L[y0-y:y1-y,x0-x:x1-x]; a=l[...,3:4]
    canvas[y0:y1,x0:x1]=canvas[y0:y1,x0:x1]*(1-a)+l[...,:3]*a
def shadow(canvas,cx,by,w,strength):
    if strength<=0: return
    H,W=canvas.shape[:2]; rx,ry=int(w*0.45),int(w*0.07); pad=int(w*0.15)+4
    x0,y0=int(cx-rx-pad),int(by-ry-pad); x1,y1=int(cx+rx+pad),int(by+ry+pad)
    X0,Y0,X1,Y1=max(0,x0),max(0,y0),min(W,x1),min(H,y1)
    if X1<=X0 or Y1<=Y0: return
    m=np.zeros((y1-y0,x1-x0),np.float32)
    cv2.ellipse(m,(int(cx-x0),int(by-y0)),(rx,ry),0,0,360,1,-1)
    m=cv2.GaussianBlur(m,(0,0),w*0.05+1)*0.35*strength
    canvas[Y0:Y1,X0:X1]*=(1-m[Y0-y0:Y1-y0,X0-x0:X1-x0,None])
def actor_frame(canvas,act,t):
    L=act['L']; h,w=L.shape[:2]; t0=act.get('in',0)
    if t<t0: return
    p=(t-t0)/act.get('pop',0.75)
    if p<1:
        sy=ease_out_back(p); topw=0.55+0.45*min(1,p*1.3); alpha=min(1,p*4)
    else:
        sy=1; topw=1; alpha=1
    ph=act.get('phase',0)
    sy*= 1+0.012*math.sin(2*math.pi*(t/3.5)+ph)
    sway=0.4*math.sin(2*math.pi*(t/5.0)+ph*1.7)
    Lw=warp_layer(L,max(sy,0.01),topw)
    if abs(sway)>0.01:
        hh,ww=Lw.shape[:2]; M=cv2.getRotationMatrix2D((ww/2,hh),sway,1)
        Lw=cv2.warpAffine(Lw,M,(ww,hh),borderValue=0)
    Lw[...,3]*=alpha
    bx=act['x']+w/2; by=act['y']+h   # feet anchor
    shadow(canvas,bx,by,w,min(1,max(0,p)))
    comp(canvas,Lw,int(bx-Lw.shape[1]/2),int(by-Lw.shape[0]))
def camera(img,cx,cy,z):
    H,W=img.shape[:2]; cw=W/z; ch=cw*OH/OW
    if ch>H: ch=H; cw=ch*OW/OH
    x0=min(max(cx-cw/2,0),W-cw); y0=min(max(cy-ch/2,0),H-ch)
    M=np.float32([[OW/cw,0,-x0*OW/cw],[0,OH/ch,-y0*OH/ch]])
    return cv2.warpAffine(img,M,(OW,OH),flags=cv2.INTER_LINEAR)
class Writer:
    def __init__(s,path,audio=None):
        cmd=['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{OW}x{OH}','-r',str(FPS),'-i','-']
        if audio: cmd+=['-i',audio,'-c:a','aac','-b:a','192k','-shortest']
        cmd+=['-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p',path]
        s.p=subprocess.Popen(cmd,stdin=subprocess.PIPE)
    def put(s,f): s.p.stdin.write(np.clip(f,0,255).astype(np.uint8).tobytes())
    def close(s): s.p.stdin.close(); s.p.wait()
