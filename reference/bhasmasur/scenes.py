from movie import *
import random
SCENES={}
def scene(f): SCENES[f.__name__]=f; return f

@scene
def tapovan():
    bg=load_bg(BG+'s3_empty.png')
    s2=cutl('s2_full','s3_empty','s2')[0]; s3=cutl('s3_full','s3_empty','s3'); s4=cutl('s4_threat','s3_empty','s4')
    asura_k,shiva,parv=s3; asura_t=s4[0]
    ids=['L02','L03','L04','L05','L06','L07','L08','L09','L10']
    T,D=timeline(1.4,ids,extra={'L04':0.4,'L08':0.3,'L10':0.2})
    a=Actor(s2['L'],s2['x'],s2['y'],t_in=0.6,phase=0.4)
    a.swap(T['L04'][0]+0.5,asura_k['L'],asura_k['x'],asura_k['y'])
    a.swap(T['L10'][0]-0.1,asura_t['L'],asura_t['x'],asura_t['y'])
    tS=T['L04'][0]+1.6
    sh=Actor(shiva['L'],shiva['x'],shiva['y'],t_in=tS,phase=1.1,pop=0.9)
    pa=Actor(parv['L'],parv['x'],parv['y'],t_in=tS+0.45,phase=2.6)
    flock=[(-120,120,70,0),(-200,160,74,1.3),(-60,90,66,2.1)]
    r_end=T['L02'][0]+DUR['L02']['dur']*0.55
    def draw(c,t):
        rs=1 if t<r_end-1.5 else max(0,(r_end-t)/1.5)
        sun=0 if t<r_end-1 else min(1,(t-r_end+1)/2)
        glow(c,768,120,260,0.35*sun)
        if t>r_end: birds(c,t-r_end,flock)
        # divine glow when Shiva appears + on Tathastu
        g=0
        if t>tS-0.6: g=max(0,1-abs(t-tS-0.2)/1.4)*0.9
        a8=T['L08'][0]
        g=max(g,max(0,1-abs(t-a8-0.4)/0.9)*0.8)
        glow(c,shiva['x']+shiva['L'].shape[1]/2,shiva['y']+shiva['L'].shape[0]*0.45,330,g)
        for act in (sh,pa,a): act.draw(c,t)
        rain(c,t,rs*(1 if t>0.2 else 0))
    sx=shiva['x']+140; sy=shiva['y']+230; ax=a.poses[0][2]+100
    k=[(0,768,600,1.0),(T['L02'][1]-1,720,600,1.06),
       (T['L03'][0]+0.2,450,560,1.35),(T['L03'][1],450,560,1.38),
       (T['L04'][0]+0.8,768,600,1.0),(T['L04'][1],768,600,1.0),
       (T['L05'][0]+0.6,sx,sy,1.32),(T['L05'][1],sx,sy,1.34),
       (T['L06'][0]+0.6,420,620,1.3),(T['L06'][1],420,620,1.33),
       (T['L07'][0]+0.8,768,600,1.04),
       (T['L08'][0]+0.1,sx,sy-20,1.5),(T['L08'][1]+0.4,sx,sy-20,1.5),
       (T['L09'][0]+0.6,430,620,1.35),(T['L09'][1],430,620,1.38),
       (T['L10'][0]+0.4,640,600,1.06),(D,660,600,1.1)]
    t10=T['L10'][0]
    shake=lambda t: ((math.sin(t*41)*6,math.cos(t*37)*5) if t10<t<t10+0.6 else (0,0))
    cues=[('rain',0,r_end+1),('birds',r_end,D),('whoosh',tS-0.2),('thud',t10)]
    return dict(bg=bg,D=D,draw=draw,cam=Cam(k),T=T,shake=shake,cues=cues)

@scene
def chase():
    bg=load_bg(BG+'s5_empty.png')
    asr,shv=cutl('s5_full','s5_empty','s5')
    T,D=timeline(1.8,['L11','L12'],tail=1.4)
    ts=0.6; ta=T['L11'][0]+DUR['L11']['dur']*0.55
    s=Actor(shv['L'],shv['x'],shv['y'],t_in=ts,phase=1.0)
    a=Actor(asr['L'],asr['x'],asr['y'],t_in=ta,phase=0.2)
    lv=Leaves(14,(1000,120,1536,380),seed=7)
    flock=[(1600,140,-70,0),(1700,180,-76,1.0)]
    def draw(c,t):
        birds(c,t,flock); lv.draw(c,t,wind=-18); s.draw(c,t); a.draw(c,t)
    sx=shv['x']+220; ax=asr['x']+220; tl=T['L12'][0]
    k=[(0,980,600,1.08),(ta-0.6,1000,600,1.1),(ta+0.8,768,600,1.0),(tl-0.2,768,600,1.02),(tl+0.6,ax+60,600,1.28),(D,ax+60,600,1.3)]
    return dict(bg=bg,D=D,draw=draw,cam=Cam(k),T=T,cues=[('wind',0,D),('whoosh',ts-0.2),('whoosh',ta-0.2)])

def render(name):
    S=SCENES[name](); shoot(name,S['bg'],S['D'],S['draw'],S['cam'],S['T'],S.get('shake'),post=S.get('post'))
    json.dump(dict(D=S['D'],T=S['T'],cues=S['cues']),open(f'work/{name}.json','w'))
    print(name,'done',round(S['D'],1))

def title_text(frame,text,size,y,alpha,color=(250,238,220)):
    if alpha<=0: return frame
    from PIL import Image as I, ImageDraw as D
    f=font(size); w=f.getlength(text); im=I.new('RGBA',(OW,size*2),(0,0,0,0)); d=D.Draw(im)
    d.text(((OW-w)/2,size*0.3),text,font=f,fill=color+(255,),stroke_width=max(3,size//14),stroke_fill=(50,12,6,255))
    a=np.asarray(im).astype(np.float32); al=a[...,3:]/255*alpha; h=a.shape[0]; y=int(y)
    frame[y:y+h]=frame[y:y+h]*(1-al)+a[...,:3]*al; return frame

@scene
def kailash_open():
    bg=load_bg(BG+'s1_empty.png'); sv,pv=cutl('s1_full','s1_empty','s1')
    T,D=timeline(4.2,['L01'],tail=1.0)
    tp=T['L01'][0]+DUR['L01']['dur']*0.45
    sh=Actor(sv['L'],sv['x'],sv['y'],t_in=tp,phase=0.5); pa=Actor(pv['L'],pv['x'],pv['y'],t_in=tp+0.4,phase=2.0)
    flock=[(-100,170,60,0),(-180,210,64,1.1),(-40,140,58,2.0)]
    def draw(c,t):
        birds(c,t,flock,h=30); glow(c,768,120,220,0.25+0.1*math.sin(t*0.8))
        glow(c,sv['x']+170,sv['y']+150,240,max(0,1-abs(t-tp-0.3)/1.5)*0.7)
        sh.draw(c,t); pa.draw(c,t)
    cx=sv['x']+170; cy=sv['y']+120
    k=[(0,768,430,1.0),(3.6,768,520,1.0),(tp-0.8,768,600,1.0),(tp+1.2,cx,cy+40,1.6),(D,cx,cy+40,1.68)]
    S=dict(bg=bg,D=D,draw=draw,cam=Cam(k),T=T,cues=[('birds',0,D),('whoosh',tp-0.2)])
    S['post']=lambda fr,t: title_text(title_text(fr,'ભસ્માસુર',150,300,min(1,max(0,(t-0.5)/1.0))*min(1,max(0,(3.9-t)/0.7))),'કથાવાણી',46,520,min(1,max(0,(t-1.2)/1.0))*min(1,max(0,(3.9-t)/0.7)))
    return S

@scene
def vaikuntha():
    bg=load_bg(BG+'s6_empty.png'); v=cutl('s6_full','s6_empty','s6v')[0]; m=cutl('s6_mohini','s6_empty','s6m')[0]
    T,D=timeline(1.6,['L13'],tail=2.2)
    tm=T['L13'][1]-1.2
    a=Actor(v['L'],v['x'],v['y'],t_in=0.7,phase=0.8,pop=0.9); a.xf=0.6
    a.swap(tm,m['L'],m['x'],m['y'])
    rng=np.random.default_rng(3); stars=[(rng.uniform(0,1536),rng.uniform(0,600),rng.uniform(0,6)) for _ in range(22)]
    def draw(c,t):
        for x,y,ph in stars:
            k=0.5+0.5*math.sin(t*2.2+ph); glow(c,x,y,14,0.6*k)
        glow(c,746,420,420,0.35+0.1*math.sin(t*1.4))
        a.draw(c,t)
        f=max(0,1-abs(t-tm-0.3)/0.7)
        if f>0: glow(c,746,430,700,f*1.0,(255,246,230))
    k=[(0,746,470,1.0),(tm-0.5,746,450,1.12),(tm+0.6,746,450,1.12),(D,746,470,1.04)]
    return dict(bg=bg,D=D,draw=draw,cam=Cam(k),T=T,cues=[('whoosh',0.5),('whoosh',tm)])

@scene
def forest():
    bg=load_bg(BG+'s7_empty.png')
    a7,m7=cutl('s7_full','s7_empty','s7'); ad,md=cutl('s8_dance','s7_empty','s8d'); ah,mh=cutl('s8_handhead','s7_empty','s8h'); s9,v9=cutl('s9_full','s7_empty','s9')
    ids=['L14','L15','L16','L17','L18','L19','L20','L21']
    T,D=timeline(1.4,ids,extra={'L17':0.6,'L18':0.2,'L19':1.0},tail=1.6)
    mo=Actor(m7['L'],m7['x'],m7['y'],t_in=0.5,phase=1.5); asr=Actor(a7['L'],a7['x'],a7['y'],t_in=1.3,phase=0.3)
    for x in (mo,asr): x.xf=0.45
    t17=T['L17'][0]; d17=DUR['L17']['dur']
    mo.swap(t17+0.2,md['L'],md['x'],md['y']); asr.swap(t17+0.8,ad['L'],ad['x'],ad['y'])
    tmh=t17+d17*0.55; tah=t17+d17*0.80
    mo.swap(tmh,mh['L'],mh['x'],mh['y']); asr.swap(tah,ah['L'],ah['x'],ah['y'])
    t18=T['L18'][0]+0.25; asr.ash=(t18,2.4,Ash(ah['L'],ah['x'],ah['y']))
    tv=T['L19'][0]+0.6; mo.xf=0.7; mo.swap(tv,v9['L'],v9['x'],v9['y'])
    ts=T['L19'][0]+DUR['L19']['dur']*0.55
    sh=Actor(s9['L'],s9['x'],s9['y'],t_in=ts,phase=2.2,pop=0.85)
    lv=Leaves(16,(0,80,1536,420),seed=11)
    def draw(c,t):
        lv.draw(c,t,wind=6)
        if t18-0.3<t<t18+2.8: glow(c,ah['x']+180,ah['y']+250,380,0.55*max(0,1-abs(t-t18-0.8)/1.6),(255,170,90))
        f=max(0,1-abs(t-tv-0.3)/0.8)
        if f>0: glow(c,v9['x']+170,v9['y']+330,600,f,(255,246,230))
        for a in (mo,asr,sh): a.draw(c,t)
        glow(c,s9['x']+120,s9['y']+300,260,max(0,1-abs(t-ts-0.2)/1.2)*0.6)
    ax=a7['x']+170; mx=m7['x']+150
    k=[(0,768,600,1.0),(T['L14'][1]-0.6,768,600,1.04),
       (T['L15'][0]+0.4,ax+40,540,1.32),(T['L15'][1],ax+40,540,1.34),
       (T['L16'][0]+0.4,mx,540,1.32),(T['L16'][1],mx,540,1.34),
       (t17+0.5,768,600,1.0),(tmh-0.6,768,600,1.04),(tmh+0.3,mx-30,520,1.25),(tah-0.4,mx-60,520,1.25),(tah+0.3,ax+80,520,1.3),
       (t18,ax+80,520,1.34),(t18+2.6,640,580,1.12),
       (tv-0.4,768,600,1.04),(tv+1.0,900,560,1.15),(ts+0.6,768,600,1.04),
       (T['L20'][0]+0.3,s9['x']+130,520,1.3),(T['L20'][1]+0.2,s9['x']+130,520,1.3),
       (T['L21'][0]+0.5,v9['x']+170,520,1.28),(T['L21'][1],v9['x']+170,520,1.3),(D,768,600,1.04)]
    shake=lambda t: ((math.sin(t*43)*7,math.cos(t*39)*6) if t18<t<t18+0.9 else (0,0))
    cues=[('birds',0,D),('cloth',t17+0.2),('whoosh',t18),('thud',t18+0.1),('whoosh',tv)]
    return dict(bg=bg,D=D,draw=draw,cam=Cam(k),T=T,shake=shake,cues=cues)

@scene
def kailash_end():
    bg=load_bg(BG+'s1_empty.png'); sv,pv=cutl('s1_full','s1_empty','s1')
    T,D=timeline(1.0,['L22'],tail=5.5)
    sh=Actor(sv['L'],sv['x'],sv['y'],phase=0.5); pa=Actor(pv['L'],pv['x'],pv['y'],phase=2.0)
    flock=[(1600,170,-60,0),(1680,210,-64,1.1)]
    def draw(c,t): birds(c,t,flock,h=30); glow(c,768,120,220,0.3); sh.draw(c,t); pa.draw(c,t)
    cx=sv['x']+170; cy=sv['y']+160
    k=[(0,cx,cy,1.5),(D-2.5,768,560,1.0),(D,768,560,1.0)]
    te=T['L22'][1]+0.6
    S=dict(bg=bg,D=D,draw=draw,cam=Cam(k),T=T,cues=[('birds',0,D)])
    S['post']=lambda fr,t: title_text(title_text(fr,'શક્તિ સાથે સમજ પણ જોઈએ.',78,250,min(1,max(0,(t-te)/1.0))),'— કથાવાણી —',44,420,min(1,max(0,(t-te-0.8)/1.0)))
    return S

if __name__=='__main__':
    for n in sys.argv[1:]: render(n)
