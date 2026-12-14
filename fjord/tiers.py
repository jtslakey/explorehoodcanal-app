import sys, glob, os
from PIL import Image
from concurrent.futures import ProcessPoolExecutor
src, out = sys.argv[1], sys.argv[2]
def job(f):
    n = int(os.path.basename(f)[2:4])
    im = Image.open(f).convert('RGB')
    for d, w, q in (('z', 2000, 72), ('p', 1100, 74), ('t', 220, 70)):
        h = round(im.height * w / im.width)
        im.resize((w, h), Image.LANCZOS).save(f'{out}/{d}/{n:03d}.webp', 'WEBP', quality=q, method=4)
    return n
with ProcessPoolExecutor(2) as ex:
    list(ex.map(job, sorted(glob.glob(src + '/p-*.jpg'))))
