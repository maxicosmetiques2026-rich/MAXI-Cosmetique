# Génère les icônes de l'app à partir du logo officiel :
#   docs/marque/Maxi Cosmétique.png  (doré, fond transparent)
# Les logos d'origine restent dans docs/marque/ et non dans public/ :
# tout ce qui est dans public/ est embarqué dans l'app sur chaque téléphone.
# Le logo est large : il est centré sur un carré blanc, sur lequel le relief
# doré garde tout son éclat.
#   python scripts/icones-depuis-logo.py
# Remplace scripts/generer-icones.mjs (l'ancien « M » framboise) : ne plus
# lancer ce dernier, il écraserait ces fichiers.
from pathlib import Path
from PIL import Image

RACINE = Path(__file__).resolve().parent.parent
DOSSIER = RACINE / 'apps' / 'app' / 'public' / 'icones'
SOURCE = RACINE / 'docs' / 'marque' / 'Maxi Cosmétique.png'
FOND = (255, 255, 255, 255)  # blanc : le logo doré sur fond blanc

logo = Image.open(SOURCE).convert('RGBA')
# Recadrage sur le dessin réel (on ignore le halo très transparent).
masque = logo.getchannel('A').point(lambda a: 255 if a > 40 else 0)
logo = logo.crop(masque.getbbox())


def poser(taille, largeur_utile, fond=FOND, dessin=None):
    dessin = dessin or logo
    l = round(taille * largeur_utile)
    h = round(l * dessin.height / dessin.width)
    petit = dessin.resize((l, h), Image.LANCZOS)
    carre = Image.new('RGBA', (taille, taille), fond)
    carre.alpha_composite(petit, ((taille - l) // 2, (taille - h) // 2))
    return carre


poser(192, 0.84).save(DOSSIER / 'icone-192.png')
poser(512, 0.84).save(DOSSIER / 'icone-512.png')
# Android découpe l'icône (rond, goutte) : le logo reste dans la zone sûre centrale.
poser(512, 0.66).save(DOSSIER / 'icone-512-masquable.png')
# iPhone : fond plein, sans transparence.
poser(180, 0.82).convert('RGB').save(DOSSIER / 'apple-touch-icon.png')

# Badge de notification Android : silhouette blanche sur fond transparent.
blanc = Image.new('RGBA', logo.size, (255, 255, 255, 255))
blanc.putalpha(logo.getchannel('A').point(lambda a: 255 if a > 90 else 0))
poser(96, 0.92, fond=(0, 0, 0, 0), dessin=blanc).save(DOSSIER / 'badge-96.png')

print('Icônes générées dans', DOSSIER)
