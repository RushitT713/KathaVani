import sys, numpy as np, cv2
from PIL import Image
from scipy import ndimage as nd
def cut(full, empty, outdir, prefix, min_area=4000):
    A=np.asarray(Image.open(full).convert('RGB')).astype(np.int16)
    B=np.asarray(Image.open(empty).convert('RGB').resize((A.shape[1],A.shape[0]))).astype(np.int16)
    lumA=A.mean(2); d=np.abs(A-B).sum(2)
    paint=(lumA>150)                       # white paint in full image
    m=(d>110)&paint
    m=nd.binary_opening(m,iterations=1)
    blob=nd.binary_closing(m,iterations=6)  # group figure strokes
    blob=nd.binary_fill_holes(blob)
    blob=nd.binary_dilation(blob,iterations=4)
    lab,n=nd.label(blob); objs=nd.find_objects(lab); out=[]
    for i,sl in enumerate(objs,1):
        area=(lab[sl]==i).sum()
        if area<min_area: continue
        region=(lab==i)
        # alpha = white paint inside region (soft from luminance), plus slight halo
        alpha=np.clip((lumA-110)/90,0,1)*region
        alpha=cv2.GaussianBlur(alpha.astype(np.float32),(0,0),0.6)
        y0,y1,x0,x1=sl[0].start,sl[0].stop,sl[1].start,sl[1].stop
        rgba=np.dstack([A[y0:y1,x0:x1].clip(0,255),(alpha[y0:y1,x0:x1]*255)]).astype(np.uint8)
        out.append((x0,y0,x1,y1,area,rgba))
    out.sort(key=lambda o:o[0])
    meta=[]
    for k,(x0,y0,x1,y1,area,rgba) in enumerate(out):
        p=f"{outdir}/{prefix}_obj{k}.png"; Image.fromarray(rgba,'RGBA').save(p)
        meta.append(dict(file=p,x=x0,y=y0,w=x1-x0,h=y1-y0,area=int(area)))
    return meta
if __name__=="__main__":
    import json; print(json.dumps(cut(*sys.argv[1:5]),indent=1))
