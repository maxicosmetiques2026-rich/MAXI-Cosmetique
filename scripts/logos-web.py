# Prépare les logos pour l'app (apps/app/public/marque/) depuis docs/marque/.
#   relief : or en relief, fond transparent, pour le mode sombre
#   plat   : version à plat ; le fond blanc devient transparent (alpha déduit
#            du blanc, ce qui garde les bords lisses), pour le mode clair
#   python scripts/logos-web.py
from pathlib import Path
from PIL import Image

RACINE = Path(__file__).resolve().parent.parent
SRC, DST = RACINE / 'docs' / 'marque', RACINE / 'apps' / 'app' / 'public' / 'marque'
DST.mkdir(parents=True, exist_ok=True)

def recadrer(im):
    boite = im.getchannel('A').point(lambda a: 255 if a > 24 else 0).getbbox()
    return im.crop(boite) if boite else im

def sans_blanc(im):
    im = im.convert('RGB')
    px = im.load(); w, h = im.size
    out = Image.new('RGBA', (w, h)); po = out.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            a = 255 - min(r, g, b)               # part de couleur au-dessus du blanc
            if a < 12: po[x, y] = (0, 0, 0, 0); continue
            k = 255 / a                          # « dé-mélange » avec le blanc
            po[x, y] = (max(0, min(255, round(255 - (255 - r) * k))),
                        max(0, min(255, round(255 - (255 - g) * k))),
                        max(0, min(255, round(255 - (255 - b) * k))), a)
    return out

def sortir(im, nom, largeur):
    im = recadrer(im)
    if im.width > largeur:
        im = im.resize((largeur, round(im.height * largeur / im.width)), Image.LANCZOS)
    im.save(DST / nom, optimize=True)
    print(nom, im.size, (DST / nom).stat().st_size // 1024, 'Ko')

sortir(Image.open(SRC / 'Maxi Cosmétique.png').convert('RGBA'), 'maxi-relief.png', 720)
sortir(sans_blanc(Image.open(SRC / 'maxiè_logo.PNG')), 'maxi-plat.png', 720)
sortir(Image.open(SRC / 'Bazar.png').convert('RGBA'), 'bazar-relief.png', 420)
sortir(sans_blanc(Image.open(SRC / 'bazar_logo.jpeg')), 'bazar-plat.png', 420)
