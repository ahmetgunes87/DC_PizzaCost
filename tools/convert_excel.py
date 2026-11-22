"""
12 EYLÜL 2026 COST.xlsx  ->  src/data/seed.json

Excel'deki formülleri çözerek hammadde, ara reçete, ürün, menü, topping ve
tedarikçi verilerini web uygulamasının veri modeline dönüştürür.

Kullanım:  python tools/convert_excel.py "12 EYLÜL 2026 COST.xlsx" src/data/seed.json
"""
import json
import re
import sys
from collections import Counter, defaultdict

import openpyxl
from openpyxl.utils import column_index_from_string as CI, get_column_letter as CL

SRC = sys.argv[1] if len(sys.argv) > 1 else "12 EYLÜL 2026 COST.xlsx"
OUT = sys.argv[2] if len(sys.argv) > 2 else "src/data/seed.json"
CORRECT = "--exact" not in sys.argv  # --exact: Excel'i birebir taklit et (doğrulama için)

MAIN = "COST-HESAP-CETVELİ"
MEST = "MEST - MENÜ COST"
MEST_NEW = " Mest Menü Yeni Fiyat"
DATE = "2026-09-12"

wf = openpyxl.load_workbook(SRC)
wv = openpyxl.load_workbook(SRC, data_only=True)

REF_RE = re.compile(r"(?:'([^']+)'!)?\$?([A-Z]{1,3})\$?(\d+)")
issues = []  # veri kontrol bulguları

# Excel'de yanlış hücreye bağlanmış formüllerin düzeltmeleri: (sayfa, hücre, yeni formül, açıklama)
FIXES = [
    (MAIN, "AW106", "=(D14/900)*AU106", "Kabaklı Spagetti: 'Parmesan' satırı Kasap Sucuk fiyatına bağlıydı"),
    (MAIN, "AW115", "=(D14/900)*AU115", "Somonlu Linguini: 'Parmesan' satırı Kasap Sucuk fiyatına bağlıydı"),
    (MEST, "L55", "=(C14/900)*J55", "Safranlı Karides: 'Parmesan' satırı Kasap Sucuk fiyatına bağlıydı"),
    (MEST, "S14", "=(C14/900)*Q14", "Izgara Karnabahar: 'Parmesan' satırı Kasap Sucuk fiyatına bağlıydı"),
    (MEST, "Z74", "=(C14/900)*X74", "Karidesli Linguine (Mest): 'Parmesan' satırı Kasap Sucuk fiyatına bağlıydı"),
    (MAIN, "AW80", "=(D46/5000)*AU80", "Kuşkonmazlı Rizotto: 'Zeytin Yağı' satırı Siyah Zeytin fiyatına bağlıydı"),
    (MAIN, "AK132", "=H5*AI132", "Tulum Peynirli Salata: 'Roka' satırı Dere Otu fiyatına bağlıydı"),
    (MEST, "L72", "=(C94/5000)*J72", "Etli Pazı Dolması: 'Yoğurt' satırı Lazanya fiyatına bağlıydı"),
    (MEST, "Z49", "=(F22/900)*X49", "Beef Stroganoff (Mest): 'Kuru Soğan' satırı Domates fiyatına bağlıydı"),
    (MEST, "S23", "=F61*Q23", "Kabak Salatası (Mest): 'Pesto Sos' satırı Limon Sos'a bağlıydı"),
    (MAIN, "AE157", "=(H10/1000)*AC157", "Patlıcan Kızartma: 'Patlıcan' satırı Kabak fiyatına bağlıydı"),
    (MAIN, "DR34", "=(D69/500)*DQ34", "Fettuçini topping: maliyet bir Tavuklu Fettuccine porsiyonunun yüzdesi olarak hesaplanıyordu"),
    (MAIN, "DR35", "=(D70/500)*DQ35", "Makarna topping: maliyet bir Tavuklu Fettuccine porsiyonunun yüzdesi olarak hesaplanıyordu"),
    (MAIN, "L87", "=(D44/750)*K87", "Profitrol Ekmeği: 'Tuz' satırı Toz Şeker fiyatına bağlıydı"),
    (MAIN, "L274", "=(D158/400)*K274", "Yoğurt Sos: 'Nane' satırı Karabiber fiyatına bağlıydı"),
    (MAIN, "L229", "=(D51/1000)*K229", "Mac & Cheese: Süt 1000 yerine 100'e bölünüyordu (10 kat fazla maliyet)"),
    (MAIN, "L285", "=(D46/5000)*K285", "Balzemix Sos: 'Zeytin Yağı' satırı Pudra Şekeri fiyatına bağlıydı"),
]
if CORRECT:
    for sh, cell, newf, why in FIXES:
        old = wf[sh][cell].value
        wf[sh][cell].value = newf
        issues.append({"level": "fixed", "area": "Formül düzeltmesi", "item": f"{sh}!{cell}",
                       "message": f"{why}. Eski: {old}  →  Yeni: {newf}"})


def F(sheet, coord):
    return wf[sheet][coord].value


def V(sheet, coord):
    return wv[sheet][coord].value


def num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)


# ---------------------------------------------------------------- yardımcılar
TR_LOWER = str.maketrans("İIŞĞÜÖÇ", "iışğüöç")
TR_UPPER = str.maketrans("iışğüöç", "İIŞĞÜÖÇ")


def tr_lower(s):
    return s.translate(TR_LOWER).lower()


def tr_title(s):
    s = re.sub(r"\s+", " ", s.strip())
    out = []
    for w in s.split(" "):
        lw = tr_lower(w)
        if not lw:
            continue
        if lw in ("and", "&", "ve", "de", "x"):
            out.append(lw)
        else:
            out.append(lw[0].translate(TR_UPPER).upper() + lw[1:])
    return " ".join(out)


def norm(s):
    s = tr_lower(str(s))
    s = s.translate(str.maketrans("çğıöşüâ", "cgiosua"))
    return re.sub(r"[^a-z]", "", s)


def safe_eval(expr):
    expr = expr.replace("^", "**")
    if not re.fullmatch(r"[0-9.+\-*/() ]+", expr):
        raise ValueError(expr)
    return eval(expr)


def refs_of(formula, default_sheet):
    out = []
    for m in REF_RE.finditer(formula):
        out.append(((m.group(1) or default_sheet), m.group(2) + m.group(3), m.span()))
    return out


def substitute(formula, default_sheet, mapping):
    """formula içindeki ref'leri mapping[(sheet,coord)] değerleriyle değiştirir."""
    body = formula.lstrip("=")
    res, last = "", 0
    for m in REF_RE.finditer(body):
        key = ((m.group(1) or default_sheet), m.group(2) + m.group(3))
        res += body[last:m.start()] + "(" + repr(float(mapping[key])) + ")"
        last = m.end()
    return res + body[last:]


# ------------------------------------------------------------- hammaddeler
GROUP_RULES = [
    ("Yağlar", ["yağı", "yagı", "zeytinyağı", "kızartma yağı"]),
    ("Peynir, Süt & Yumurta", ["yumurta", "peynir", "mozz", "mozer", "cheddar", "chedar", "rokfor", "parmesan", "emmantel",
                               "gravyer", "kaşar", "tulum", "labne", "mascarpone", "krema", "süt", "tereyağ",
                               "yoğurt", "buratta", "ricotta", "lor"]),
    ("Et & Şarküteri", ["jambon", "pepperoni", "prosciutto", "sucuk", "bonfile", "tavuk", "ördek", "bresaola",
                        "pastırma", "kokoreç", "kıyma", "kuzu", "salam", "bacon", "pirzola"]),
    ("Deniz Ürünleri", ["somon", "levrek", "kalamar", "karides", "midye", "ton balığı", "ançüez"]),
    ("Makarna, Tahıl & Unlu", ["un", "makarna", "penne", "spagetti", "fettuçini", "linguine", "rizotto",
                               "kinoa", "prinç", "pirinç", "bulgur", "buğday", "kuskus", "lazanya", "rigottoni",
                               "ravyoli", "mantı", "yufka", "tortilla", "ekmek", "panko", "semolina", "fasulye",
                               "mercimek", "noğut", "canoli", "maya", "biskivi", "patates"]),
    ("İçecek & Alkol", ["damacana", "amarot", "baylis", "nescafe", "expresso", "şarap", "votka"]),
    ("Sos & Konserve", ["sos", "demko", "ketçap", "mayonez", "hardal", "kapari", "turşu", "salça", "balzemik",
                        "nar ekşisi", "tahin", "tabasco", "sirke", "bal ", "bal (", "mısır", "zeytin", "domates",
                        "soya", "patlıcan", "demiglass", "filizi", "nutella"]),
    ("Baharat & Kuru Gıda", ["kekik", "karabiber", "tuz", "biber", "kimyon", "anason", "toz", "maydanoz", "safran",
                             "vanilya", "nişasta", "jelatin", "şeker", "kayısı", "incir", "ceviz", "badem", "fıstık",
                             "erik", "eriğ", "fıstığ", "kakao", "çikolata", "kedi dili", "baharat", "çeşni", "nane"]),
]
HERBS = ["roka", "dere otu", "maydanoz", "taze kekik", "nane", "tarhun", "rozmeri", "frenk", "yeşil soğan"]
LIQUID = [r"yağı", r"zeytinyağı", r"şarap", r"sirkesi", r"\blt\b", r"\bml\b", r"limon suyu", r"\bsos 1 lt"]


def group_of(name, produce):
    if produce:
        return "Sebze & Meyve"
    n = " " + tr_lower(name) + " "
    for g, kws in GROUP_RULES:
        if any((re.search(r"\b" + k.strip() + r"\b", n) if k.strip() == "un" else k in n) for k in kws):
            return g
    return "Diğer"


ingredients = {}  # key -> dict ; key = ('D'|'H', row)
ING_CELLS = {}  # (sheet, coord) -> (key, rawMult, net?)
for row in range(4, 200):
    for ncol, pcol, gcol, produce in (("B", "C", "D", False), ("F", "G", "H", True)):
        name = V(MAIN, f"{ncol}{row}")
        if not isinstance(name, str) or not name.strip() or name.strip() in ("ÜRÜN ADI",):
            continue
        price = V(MAIN, f"{pcol}{row}")
        gf = F(MAIN, f"{gcol}{row}")
        vat, waste = 0.0, 0.0
        if isinstance(gf, str):
            mults = [float(x) for x in re.findall(r"\*\s*(\d+(?:\.\d+)?)", gf)]
            for mlt in mults:
                if abs(mlt - 1.08) < 1e-9 or abs(mlt - 1.2) < 1e-9 or abs(mlt - 1.1) < 1e-9 and False:
                    pass
            # KDV her zaman 1.08 çarpanı; diğer çarpanlar fire/ek pay
            rest = 1.0
            for mlt in mults:
                if abs(mlt - 1.08) < 1e-9 and vat == 0:
                    vat = 8.0
                else:
                    rest *= mlt
            waste = round((rest - 1) * 100, 6)
        if not num(price):
            issues.append({"level": "warning", "area": "Hammadde", "item": name.strip(),
                           "message": "Excel'de alış fiyatı boş; 0 olarak aktarıldı."})
            price = 0
        key = (gcol, row)
        ingredients[key] = {
            "key": key, "name": name.strip(), "produce": produce,
            "packagePrice": float(price), "vatPct": vat, "wastePct": waste,
            "grossMult": (1 + vat / 100) * (1 + waste / 100), "denoms": [],
        }
        ING_CELLS[(MAIN, f"{gcol}{row}")] = (key, 1.0, False)
        ING_CELLS[(MAIN, f"{pcol}{row}")] = (key, None, True)  # net (KDV hariç) referans

# Excel'de sabit değer olarak girilmiş "Hamburger Ekmeği" (M243 = 25)
HB_KEY = ("X", 243)
ingredients[HB_KEY] = {"key": HB_KEY, "name": "Hamburger Ekmeği", "produce": False, "packagePrice": 25.0,
                       "vatPct": 0.0, "wastePct": 0.0, "grossMult": 1.0, "denoms": [1]}
ING_CELLS[(MAIN, "M243")] = (HB_KEY, 1.0, False)

# --------------------------------------------------------------- ara reçeteler
subs = {}  # key=row -> dict
SUB_CELLS = {}
for row in range(1, 300):
    mf = F(MAIN, f"M{row}")
    if not isinstance(mf, str):
        continue
    m = re.fullmatch(r"=\(?L(\d+)/(\d+(?:\.\d+)?)\)?(?:\*(\d+(?:\.\d+)?))?", mf.replace(" ", ""))
    if not m or int(m.group(1)) != row:
        continue
    yield_qty = float(m.group(2))
    cost_factor = float(m.group(3)) if m.group(3) else 1.0
    lf = F(MAIN, f"L{row}")
    if isinstance(lf, str) and lf.startswith("=SUM"):
        a, b = map(int, re.findall(r"L(\d+)", lf))
    else:
        # sabit toplam: başlık satırından itibaren satırlar
        b = row - 1
        a = b
        while a > 1 and F(MAIN, f"J{a - 1}") not in ("ÜRÜN ADI",) and F(MAIN, f"K{a - 1}") is not None:
            a -= 1
        issues.append({"level": "error", "area": "Ara Reçete", "item": str(F(MAIN, f"J{a - 2}")),
                       "message": f"Toplam maliyet formül yerine elle yazılmış ({lf}). Satırlardan yeniden hesaplandı."})
    # başlık
    t = a
    title = None
    while t > 0:
        jv = F(MAIN, f"J{t}")
        if isinstance(jv, str) and jv.strip() and jv.strip() != "ÜRÜN ADI" and F(MAIN, f"K{t}") is None:
            if "TOPLAM" in jv.upper():
                break
            title = jv.strip()
            break
        t -= 1
    unit = "g"
    for rr in range(a, row + 1):
        lab = F(MAIN, f"M{rr}")
        if isinstance(lab, str) and "Maliyeti" in lab:
            l = tr_lower(lab)
            unit = "adet" if ("top" in l or "adet" in l) else ("porsiyon" if "pax" in l else "g")
    raw_title = title or f"Ara Reçete {row}"
    clean = re.sub(r"\s+\d[\d.,]*\s*(kg|gr|g|adet|porsiyon|baton|top.*)\s*$", "", raw_title, flags=re.I)
    clean = re.sub(r"REÇETESİ.*$", "", clean).strip()
    clean = re.sub(r"\s+\d+\s*$", "", clean).strip()
    nice = {"Karalezime Soğan": "Karamelize Soğan", "Mac & Chase": "Mac & Cheese", "M-domates Sos": "Domates Sos (Mest)"}
    subs[row] = {"row": row, "title": raw_title, "name": nice.get(tr_title(clean), tr_title(clean)), "yieldQty": yield_qty,
                 "costFactor": cost_factor, "unit": unit, "range": (a, b), "lines": []}
    SUB_CELLS[(MAIN, f"M{row}")] = row

# -------------------------------------------------------------- ürünler
products = {}  # pid -> dict
PROD_CELLS = {}  # (sheet, totalcoord) -> pid


def product_from_total(sheet, total_coord, name):
    if (sheet, total_coord) in PROD_CELLS:
        return PROD_CELLS[(sheet, total_coord)]
    pid = f"p{len(products) + 1}"
    PROD_CELLS[(sheet, total_coord)] = pid
    products[pid] = {"id": pid, "name": name, "sheet": sheet, "total": total_coord, "lines": [], "portions": 1,
                     "excelCost": V(sheet, total_coord), "notes": ""}
    return pid


# ------------------------------------------------------------ çözümleyici
def classify_source(sheet, coord):
    k = (sheet, coord)
    if k in ING_CELLS:
        return "ing"
    if k in SUB_CELLS:
        return "sub"
    if k in PROD_CELLS:
        return "prod"
    return None


def resolve(sheet, coord, depth=0):
    """Hücre değerini (tür, anahtar, çarpan) olarak çözer:
    hücre değeri = kaynakBirimDeğeri * çarpan
      ing : kaynakBirimDeğeri = KDV+fire dahil paket fiyatı
      sub : ara reçete birim maliyeti
      prod: ürün porsiyon maliyeti
    """
    k = (sheet, coord)
    if k in ING_CELLS:
        key, mult, net = ING_CELLS[k]
        if net:
            ing = ingredients[key]
            return ("ing", key, (1.0 if CORRECT else 1.0 / ing["grossMult"]), "net")
        return ("ing", key, mult, None)
    if k in SUB_CELLS:
        return ("sub", SUB_CELLS[k], 1.0, None)
    if k in PROD_CELLS:
        return ("prod", PROD_CELLS[k], 1.0, None)
    f = F(sheet, coord)
    if num(f):
        return ("const", None, float(f), None)
    if not isinstance(f, str) or depth > 10:
        raise ValueError(f"çözülemedi {sheet}!{coord}: {f}")
    rs = refs_of(f.lstrip("="), sheet)
    srcs = [r for r in rs if not _is_qty_ref(sheet, coord, r)]
    qtys = [r for r in rs if _is_qty_ref(sheet, coord, r)]
    if len(srcs) != 1:
        raise ValueError(f"kaynak belirsiz {sheet}!{coord}: {f}")
    s_sheet, s_coord, _ = srcs[0]
    kind, key, m, flag = resolve(s_sheet, s_coord, depth + 1)
    mapping = {(s_sheet, s_coord): 1.0}
    for q in qtys:
        qv = V(q[0], q[1])
        mapping[(q[0], q[1])] = float(qv) if num(qv) else 0.0
    fac = safe_eval(substitute(f, sheet, mapping))
    return (kind, key, m * fac, flag)


def _is_qty_ref(sheet, coord, r):
    """Aynı satırda, hücrenin solunda ve kaynak olmayan sayısal hücre → miktar."""
    r_sheet, r_coord, _ = r
    if r_sheet != sheet:
        return False
    m1 = re.fullmatch(r"([A-Z]+)(\d+)", coord)
    m2 = re.fullmatch(r"([A-Z]+)(\d+)", r_coord)
    if m1.group(2) != m2.group(2):
        return False
    if classify_source(r_sheet, r_coord):
        return False
    raw = F(r_sheet, r_coord)
    if isinstance(raw, str) and raw.startswith("="):
        return False  # formüllü hücre miktar değil, kaynaktır
    return CI(m2.group(1)) < CI(m1.group(1))


def denominator_for(formula, src_coord):
    m = re.search(re.escape(src_coord) + r"\s*\)?\s*/\s*(\d+(?:\.\d+)?)", formula)
    return float(m.group(1)) if m else 1.0


line_seq = [0]


def parse_line(sheet, cost_coord, name, qty_coord, context):
    """Bir reçete satırını çözer."""
    f = F(sheet, cost_coord)
    qv = V(sheet, qty_coord) if qty_coord else None
    qty = float(qv) if num(qv) else 0.0
    line_seq[0] += 1
    lid = f"l{line_seq[0]}"
    label = tr_title(str(name)) if name else ""
    if f is None:
        return None
    if num(f):
        issues.append({"level": "warning", "area": context, "item": label,
                       "message": f"Maliyet formül yerine sabit sayı ({f}) girilmiş; sabit maliyet satırı olarak aktarıldı."})
        return {"id": lid, "type": "fixed", "label": label, "amount": float(f), "qty": 1, "yieldPct": 100}
    rs = refs_of(f.lstrip("="), sheet)
    srcs = [r for r in rs if not _is_qty_ref(sheet, cost_coord, r)]
    qrefs = [r for r in rs if _is_qty_ref(sheet, cost_coord, r)]
    if len(srcs) != 1:
        raise ValueError(f"{context}: kaynak belirsiz {sheet}!{cost_coord} {f}")
    s_sheet, s_coord, _ = srcs[0]
    kind, key, m, flag = resolve(s_sheet, s_coord)
    mapping = {(s_sheet, s_coord): 1.0}
    if qrefs:
        for q in qrefs:
            mapping[(q[0], q[1])] = 1.0
        fac = safe_eval(substitute(f, sheet, mapping))
    else:
        tot = safe_eval(substitute(f, sheet, mapping))
        if qty:
            fac = tot / qty
        else:
            qty, fac = 1.0, tot
    raw = m * fac  # maliyet = kaynakBirimDeğeri * qty * raw
    line = {"id": lid, "label": label, "qty": qty, "_kind": kind, "_key": key, "_raw": raw,
            "_excel": V(sheet, cost_coord), "_cell": f"{sheet}!{cost_coord}", "_formula": f}
    if kind == "const":
        line.update({"type": "fixed", "amount": raw * qty, "qty": 1, "yieldPct": 100})
        return line
    if kind == "ing":
        d = denominator_for(f, s_coord)
        # dolaylı referanslarda paydayı çarpandan türet
        if s_coord not in ING_CELLS and (s_sheet, s_coord) not in ING_CELLS:
            d = round(1 / raw) if raw else 1
        ingredients[key]["denoms"].append(d)
        if flag == "net":
            issues.append({"level": "error", "area": context, "item": label,
                           "message": f"KDV hariç fiyat hücresi kullanılmış ({_short(f)}). "
                                      + ("Uygulamada KDV dahil fiyata düzeltildi." if CORRECT else "")})
    return line


def _short(f):
    return f.replace("'COST-HESAP-CETVELİ'!", "")


# ara reçete satırları
for row, s in subs.items():
    a, b = s["range"]
    for r in range(a, b + 1):
        name = F(MAIN, f"J{r}")
        if not isinstance(name, str) or name.strip() in ("ÜRÜN ADI", "TOPLAM MALİYET"):
            continue
        ln = parse_line(MAIN, f"L{r}", name, f"K{r}", f"Ara Reçete: {s['name']}")
        if ln:
            s["lines"].append(ln)

# --------------------------------------------------- Ana menü ürün listeleri
SUMMARY_BLOCKS = ["BE", "BO", "BY", "CI", "CS", "DC"]
main_categories = []  # [(catname, [(pid, price, old)])]


def total_to_lines(sheet, total_coord, pid):
    p = products[pid]
    f = F(sheet, total_coord)
    if num(f):
        p["lines"].append({"id": f"l{line_seq[0] + 1}", "type": "fixed", "label": "Sabit maliyet",
                           "amount": float(f), "qty": 1, "yieldPct": 100})
        line_seq[0] += 1
        issues.append({"level": "warning", "area": "Ürün", "item": p["name"],
                       "message": f"Maliyet reçete yerine sabit {f} ₺ olarak girilmiş."})
        return
    fs = f.replace(" ", "")
    m1 = re.fullmatch(r"=AVERAGE\(([A-Z]+)(\d+)\)", fs)
    if m1:
        fs = f"=SUM({m1.group(1)}{m1.group(2)}:{m1.group(1)}{m1.group(2)})"
    m = re.fullmatch(r"=SUM\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)(?:([*/+])(\d+(?:\.\d+)?))?", fs)
    if not m:
        raise ValueError(f"toplam formülü anlaşılamadı {sheet}!{total_coord}: {f}")
    col, a, b = m.group(1), int(m.group(2)), int(m.group(4))
    op, val = m.group(5), (float(m.group(6)) if m.group(6) else None)
    ci = CI(col)
    ncol, qcol = CL(ci - 3), CL(ci - 2)
    lines = []
    for r in range(a, b + 1):
        name = F(sheet, f"{ncol}{r}")
        cf = F(sheet, f"{col}{r}")
        if cf is None:
            continue
        if isinstance(name, str) and "toplam" in tr_lower(name):
            issues.append({"level": "error", "area": "Ürün", "item": p["name"],
                           "message": "Toplam formülünün aralığı başka bir ürünün toplamını da kapsıyor."})
        ln = parse_line(sheet, f"{col}{r}", name, f"{qcol}{r}", f"Ürün: {p['name']}")
        if ln:
            lines.append(ln)
    if op == "/":
        p["portions"] = val
    elif op == "*":
        for ln in lines:
            ln["qty"] = ln["qty"] * val
        p["notes"] = f"Excel'de toplam ×{int(val)} ile çarpılıyordu; miktarlar {int(val)} adet için güncellendi."
    elif op == "+":
        line_seq[0] += 1
        lines.append({"id": f"l{line_seq[0]}", "type": "fixed", "label": "Ek maliyet", "amount": val,
                      "qty": 1, "yieldPct": 100})
    p["lines"].extend(lines)


pending_totals = []
for c0 in SUMMARY_BLOCKS:
    ci = CI(c0)
    cat = None
    items = []
    for r in range(4, 60):
        name = V(MAIN, f"{c0}{r}")
        costf = F(MAIN, f"{CL(ci + 2)}{r}")
        price = V(MAIN, f"{CL(ci + 5)}{r}")
        old = V(MAIN, f"{CL(ci + 4)}{r}")
        if not isinstance(name, str) or not name.strip():
            continue
        if name.strip() == "ÜRÜN ADI":
            continue
        if costf is None and price is None:
            if items or cat:
                main_categories.append((cat, items))
            cat, items = tr_title(name), []
            continue
        pname = tr_title(name)
        if isinstance(costf, str) and re.fullmatch(r"=[A-Z]+\d+", costf):
            total_coord = costf[1:]
            pid = product_from_total(MAIN, total_coord, pname)
            pending_totals.append((MAIN, total_coord, pid))
        else:
            pid = f"p{len(products) + 1}"
            products[pid] = {"id": pid, "name": pname, "sheet": MAIN, "total": None, "lines": [], "portions": 1,
                             "excelCost": None, "notes": ""}
            issues.append({"level": "error", "area": "Ürün", "item": pname,
                           "message": "Excel'de reçetesi/maliyeti yok."})
        items.append({"productId": pid, "price": float(price) if num(price) else None,
                      "oldPrice": float(old) if num(old) and old else None})
    if items:
        main_categories.append((cat, items))

# Mest ürünleri (eski sayfa)
mest_old = {}  # name_norm -> (pid, price, catname)
mest_cat = None
for r in range(2, 60):
    name = V(MEST, f"AC{r}")
    costf = F(MEST, f"AE{r}")
    price = V(MEST, f"AH{r}")
    if not isinstance(name, str) or name.strip() == "ÜRÜN ADI":
        continue
    if costf is None:
        mest_cat = tr_title(name)
        continue
    total_coord = costf[1:]
    pname = tr_title(name)
    pid = product_from_total(MEST, total_coord, pname)
    pending_totals.append((MEST, total_coord, pid))
    mest_old[(MEST, total_coord)] = (pid, float(price) if num(price) else None, mest_cat)

# Mest yeni fiyat listesi
mest_categories = defaultdict(list)
mest_order = []
seen_mest = set()
for bc in (("B", "E", "G"), ("K", "N", "P")):
    ncol, ccol, pcol = bc
    cat = None
    for r in range(4, 40):
        name = V(MEST_NEW, f"{ncol}{r}")
        cf = F(MEST_NEW, f"{ccol}{r}")
        price = V(MEST_NEW, f"{pcol}{r}")
        if not isinstance(name, str) or name.strip() == "ÜRÜN ADI":
            continue
        if cf is None:
            cat = tr_title(name)
            if cat not in mest_order:
                mest_order.append(cat)
            continue
        m = re.fullmatch(r"='([^']+)'!([A-Z]+\d+)", cf)
        sh, coord = m.group(1), m.group(2)
        pname = tr_title(name)
        if (sh, coord) in PROD_CELLS:
            pid = PROD_CELLS[(sh, coord)]
        elif sh == MAIN:
            # Ana menü özet hücresi (ör. Günün Çorbası) ya da toplam hücresi
            src = F(sh, coord)
            if isinstance(src, str) and re.fullmatch(r"=[A-Z]+\d+", src) and (sh, src[1:]) in PROD_CELLS:
                pid = PROD_CELLS[(sh, src[1:])]
            else:
                found = [pp for pp in products.values() if norm(pp["name"]) == norm(pname)]
                if found:
                    pid = found[0]["id"]
                else:
                    pid = product_from_total(sh, coord, pname)
                    pending_totals.append((sh, coord, pid))
        else:
            pid = product_from_total(sh, coord, pname)
            pending_totals.append((sh, coord, pid))
        old = mest_old.get((sh, coord), (None, None, None))[1]
        mest_categories[cat].append({"productId": pid, "price": float(price) if num(price) else None,
                                     "oldPrice": old})
        seen_mest.add(pid)
# eski Mest listesinde olup yeni listede olmayanlar
for (sh, coord), (pid, price, cat) in mest_old.items():
    if pid in seen_mest:
        continue
    c = cat or "Diğer"
    if c not in mest_order:
        mest_order.append(c)
    mest_categories[c].append({"productId": pid, "price": price, "oldPrice": None})
    issues.append({"level": "info", "area": "Mest Menü", "item": products[pid]["name"],
                   "message": "Yeni fiyat listesinde yok; eski Mest fiyatı aktarıldı."})

# toplamları çöz (ürün içinde ürün referansı olabileceği için PROD_CELLS önce dolduruldu)
for sh, coord, pid in pending_totals:
    if products[pid]["lines"]:
        continue
    f = F(sh, coord)
    if isinstance(f, str) and re.fullmatch(r"=[A-Z]+\d+", f):
        # özet hücresi -> asıl toplam
        coord2 = f[1:]
        products[pid]["total"] = coord2
        total_to_lines(sh, coord2, pid)
    else:
        total_to_lines(sh, coord, pid)

# ------------------------------------------------------------- toppingler
toppings = []
for r in range(5, 60):
    name = V(MAIN, f"DP{r}")
    if not isinstance(name, str) or not name.strip():
        continue
    ln = parse_line(MAIN, f"DR{r}", name, f"DQ{r}", f"Topping: {name.strip()}")
    price = V(MAIN, f"DT{r}")
    toppings.append({"name": tr_title(name), "line": ln, "price": float(price) if num(price) else None,
                     "excel": V(MAIN, f"DR{r}")})

# ---------------------------------------------- paket büyüklüğü & birimler


def name_hint(name):
    """İsimdeki paket bilgisini (ör. '750 gr', '5kg', '18 Lt', '12 adet') çözer."""
    n = tr_lower(name)
    mult = 1
    mx = re.search(r"x\s*(\d)\b", n)
    if mx and re.search(r"\d\s*(gr|g|kg)\s*x", n):
        mult = int(mx.group(1))
    ma = re.search(r"(\d+)\s*adet", n)
    if ma:
        return ("adet", float(ma.group(1)))
    mm = re.search(r"(\d+(?:[.,]\d+)?)\s*(kg|kilo|gr|g|lt|l|ml)\b", n)
    if mm:
        v = float(mm.group(1).replace(",", "."))
        u = mm.group(2)
        return ("w", (v * 1000 if u in ("kg", "kilo", "lt", "l") else v) * mult)
    return None


def choose_package(ing):
    ds = [d for d in ing["denoms"] if d]
    hint = name_hint(ing["name"])
    name = tr_lower(ing["name"])
    if not ds:
        if "(tane)" in name or "fiyatı" in name:
            return 1.0
        if hint:
            return hint[1]
        return 1000.0
    if hint and hint[0] == "adet" and hint[1] in ds:
        return hint[1]
    if hint and hint[0] == "w":
        h = hint[1]
        close = [d for d in ds if abs(d - h) / h <= 0.05]
        if close:
            return max(close)
        if all(0.6 <= d / h < 1.0 for d in ds if d > 1):
            return h  # Excel paydası net/süzme ağırlık → verim olarak yansır
    mapped = [1000.0 if d in (900.0, 950.0) else d for d in ds]
    c = Counter(mapped)
    best = max(c.items(), key=lambda kv: (kv[1], kv[0]))[0]
    return float(best)


def unit_of(ing, pkg):
    n = tr_lower(ing["name"])
    if pkg == 1:
        if re.search(r"\bcl\b", n):
            return "cl"
        if "1gr" in n.replace(" ", ""):
            return "g"
        if any(h in n for h in HERBS):
            return "bağ"
        return "adet"
    if "votka" in n:
        return "cl"
    hint = name_hint(ing["name"])
    if 1 < pkg < 100 and not (hint and hint[0] == "w" and abs(hint[1] - pkg) < 1):
        return "adet"
    if any(re.search(l, n) for l in LIQUID) and "tereyağ" not in n:
        return "ml"
    return "g"


ing_list = []
ING_ID = {}
for i, (key, ing) in enumerate(sorted(ingredients.items(), key=lambda kv: (kv[1]["produce"], kv[0][1]))):
    pkg = choose_package(ing)
    ing["packageSize"] = pkg
    iid = f"i{i + 1}"
    ING_ID[key] = iid
    ing_list.append({
        "id": iid, "name": ing["name"], "group": group_of(ing["name"], ing["produce"]),
        "unit": unit_of(ing, pkg), "packageSize": pkg, "packagePrice": ing["packagePrice"],
        "vatPct": ing["vatPct"], "wastePct": ing["wastePct"], "supplier": "",
        "notes": "", "updatedAt": DATE,
        "priceHistory": [{"date": DATE, "price": ing["packagePrice"]}],
    })
    if len(set(1000.0 if d in (900.0, 950.0) else d for d in ing["denoms"])) > 1:
        issues.append({"level": "info", "area": "Hammadde", "item": ing["name"],
                       "message": "Reçetelerde farklı paket bölenleri kullanılmış: "
                                  + ", ".join(str(int(d)) for d in sorted(set(ing["denoms"])))
                                  + f". Paket {int(pkg)} kabul edildi, farklar satır verimine (%) yansıtıldı."})

SUB_ID = {row: f"s{i + 1}" for i, row in enumerate(sorted(subs))}


def finalize(line):
    if line is None:
        return None
    t = line.get("type")
    if t == "fixed":
        return {"id": line["id"], "type": "fixed", "label": line.get("label", ""), "amount": round(line["amount"], 6),
                "qty": 1, "yieldPct": 100}
    kind, key, raw = line["_kind"], line["_key"], line["_raw"]
    out = {"id": line["id"], "label": line["label"], "qty": line["qty"]}
    if kind == "ing":
        ing = ingredients[key]
        factor = raw * ing["packageSize"]
        out.update({"type": "ingredient", "refId": ING_ID[key]})
    elif kind == "sub":
        factor = raw
        out.update({"type": "sub", "refId": SUB_ID[key]})
    else:  # prod
        out.update({"type": "product", "refId": key})
        out["qty"] = round(line["qty"] * raw, 6)
        factor = 1.0
    y = 100.0 / factor if factor else 100.0
    if not (30.0 <= y <= 200.0):
        # verim değil birim çevrimi (ör. bağ ↔ g): katsayıyı miktara yansıt
        out["qty"] = round(out["qty"] * factor, 6)
        y = 100.0
    out["yieldPct"] = round(y, 6)
    return out


# ------------------------------------------- isim uyuşmazlığı denetimi
def ref_name(line):
    if line.get("_kind") == "ing":
        return ingredients[line["_key"]]["name"]
    if line.get("_kind") == "sub":
        return subs[line["_key"]]["name"]
    if line.get("_kind") == "prod":
        return products[line["_key"]]["name"]
    return ""


SYN = [("yağ", "yag"), ("janbon", "jambon")]


ALIASES = {"kiyisi": "kayisi", "zaytin": "zeytin", "avokado": "avakado", "swechili": "sweet", "switchili": "sweet",
           "svichili": "sweet", "makarna": "linguine spagetti penne fettucini rigottoni lazanya dirsek",
           "rigatoni": "rigottoni", "kapak": "kabak", "kapya": "kirmizi biber", "beybi": "baybi", "ekmek": "baget hamuru",
           "manda": "mozzarella", "yag": "yagi zeytinyagi"}


def _tokens(s):
    stop = {"sos", "sosu", "yagi", "yag", "taze", "kuru", "dilim", "dilimli", "izgara", "normal", "gr", "adet"}
    t = [w for w in re.findall(r"[a-z]{3,}", " ".join(re.sub(r"[^a-z ]", "", norm_space(s)).split())) if w not in stop]
    out = set(t)
    for w in list(t):
        for k, v in ALIASES.items():
            if w.startswith(k):
                out |= set(v.split())
    return out


def norm_space(s):
    s = tr_lower(str(s)).translate(str.maketrans("çğıöşüâ", "cgiosua"))
    return re.sub(r"[^a-z ]", " ", s)


def similar(a, b):
    import difflib
    ta, tb = _tokens(a), _tokens(b)
    if not ta or not tb:
        return True
    for x in ta:
        for y in tb:
            if x[:4] == y[:4] or difflib.SequenceMatcher(None, x, y).ratio() >= 0.75:
                return True
    return False


mismatches = []


def check(ctx, line):
    if line and line.get("_kind") in ("ing", "sub", "prod"):
        rn = ref_name(line)
        if not similar(line["label"], rn):
            mismatches.append((ctx, line["label"], rn, line["_cell"], _short(line["_formula"])))


for s in subs.values():
    for ln in s["lines"]:
        check(f"Ara reçete {s['name']}", ln)
for p in products.values():
    for ln in p["lines"]:
        check(f"Ürün {p['name']}", ln)
for t in toppings:
    check(f"Topping {t['name']}", t["line"])

# ------------------------------------------------------- doğrulama
def ing_unit_gross(key):
    ing = ingredients[key]
    return ing["packagePrice"] * ing["grossMult"]


sub_cost_cache = {}


def line_cost_raw(ln):
    if ln is None:
        return 0
    if ln.get("type") == "fixed":
        return ln["amount"]
    k = ln["_kind"]
    if k == "ing":
        return ing_unit_gross(ln["_key"]) * ln["qty"] * ln["_raw"]
    if k == "sub":
        return sub_unit(ln["_key"]) * ln["qty"] * ln["_raw"]
    if k == "prod":
        return prod_cost(ln["_key"]) * ln["qty"] * ln["_raw"]
    return 0


def sub_unit(row):
    if row in sub_cost_cache:
        return sub_cost_cache[row]
    s = subs[row]
    tot = sum(line_cost_raw(l) for l in s["lines"])
    sub_cost_cache[row] = tot / s["yieldQty"] * s["costFactor"]
    return sub_cost_cache[row]


def prod_cost(pid):
    p = products[pid]
    return sum(line_cost_raw(l) for l in p["lines"]) / p["portions"]


report = []
for pid, p in products.items():
    c = prod_cost(pid)
    e = p["excelCost"]
    if p["total"]:
        e = V(p["sheet"], p["total"])
    report.append((p["name"], p["sheet"][:4], round(c, 2), round(e, 2) if num(e) else e))

if "--report" in sys.argv:
    bad = [r for r in report if num(r[3]) and abs(r[2] - r[3]) > 0.01]
    print("ürün sayısı", len(report), "uyuşmayan", len(bad))
    for r in bad:
        print("  FARK", r)
    for r in report:
        if not num(r[3]):
            print("  excel yok", r)
    for row, s in subs.items():
        ev = V(MAIN, f"M{row}")
        if num(ev) and abs(sub_unit(row) - ev) > 1e-6:
            print("  ARA FARK", s["name"], sub_unit(row), ev)
    for t in toppings:
        c = line_cost_raw(t["line"])
        if num(t["excel"]) and abs(c - t["excel"]) > 0.01:
            print("  TOPPING FARK", t["name"], c, t["excel"])
    print("--- isim uyuşmazlıkları")
    for m in mismatches:
        print("  ", m)

# --------------------------------------------------------- çıktı
for (ctx, label, rn, cell, formula) in mismatches:
    issues.append({"level": "warning", "area": ctx, "item": label,
                   "message": f"Satır adı '{label}' ama formül '{rn}' hammaddesine bağlı ({formula})."})

sub_out = []
for row in sorted(subs):
    s = subs[row]
    sub_out.append({"id": SUB_ID[row], "name": s["name"], "yieldQty": s["yieldQty"], "yieldUnit": s["unit"],
                    "costFactor": s["costFactor"], "lines": [finalize(l) for l in s["lines"]],
                    "notes": f"Excel: {s['title']}" + (f" · maliyet ×{s['costFactor']} ek pay" if s["costFactor"] != 1 else "")})

prod_out = []
for pid, p in products.items():
    prod_out.append({"id": pid, "name": p["name"], "lines": [finalize(l) for l in p["lines"]],
                     "portions": p["portions"], "notes": p["notes"]})

# Mest'e özgü ürünlerin adı ana menüyle çakışıyorsa ayırt et
main_pids = {it["productId"] for _, its in main_categories for it in its}
names = Counter(p["name"] for p in prod_out)
for p in prod_out:
    if names[p["name"]] > 1 and p["id"] not in main_pids:
        p["name"] = p["name"] + " (Mest)"

menus = [
    {"id": "m1", "name": "Ana Menü", "categories": [
        {"id": f"c{i + 1}", "name": cat, "items": items} for i, (cat, items) in enumerate(main_categories)]},
    # "Mest" fiyat listesi ayrı menü olarak aktarılmıyor (kullanıcı kararı); Mest'e özgü reçeteler
    # ürün olarak korunur ve gerektiğinde Ana Menü'ye eklenebilir.
]
issues = [i for i in issues if i["area"] != "Mest Menü"]

top_out = [{"id": f"t{i + 1}", "name": t["name"], "line": finalize(t["line"]), "price": t["price"]}
           for i, t in enumerate(toppings)]

# tedarikçi karşılaştırma
suppliers = [{"id": "sup1", "name": "Be-Sa"}, {"id": "sup2", "name": "Metro"}, {"id": "sup3", "name": "Sapori"}]
sitems = []
for r in range(5, 121):
    nm = V("Fiyat Karşılaştırma", f"B{r}")
    if not isinstance(nm, str) or not nm.strip():
        continue
    prices = {}
    for col, sid in (("C", "sup1"), ("D", "sup2"), ("E", "sup3")):
        v = V("Fiyat Karşılaştırma", f"{col}{r}")
        if num(v):
            prices[sid] = float(v)
    # bariz hata: Spagetti Metro 1194
    if "Spagetti" in nm and prices.get("sup2", 0) > 1000:
        issues.append({"level": "warning", "area": "Tedarikçi", "item": nm.strip(),
                       "message": f"Metro fiyatı {prices['sup2']} yazılmış, muhtemelen {prices['sup2'] / 100}. Düzeltildi."})
        prices["sup2"] = prices["sup2"] / 100
    sitems.append({"id": f"si{len(sitems) + 1}", "name": nm.strip(), "ingredientId": None, "prices": prices,
                   "date": "2026-08-01"})

seed = {
    "version": 1,
    "meta": {"source": "12 EYLÜL 2026 COST.xlsx", "importedAt": DATE},
    "settings": {"recommendedMultiplier": 3.3, "toppingMultiplier": 3, "targetFoodCostPct": 30,
                 "warningFoodCostPct": 35, "currency": "₺", "defaultVatPct": 8, "salesVatPct": 10,
                 "priceIncludesVat": False, "roundTo": 10, "businessName": "Restoran"},
    "ingredients": ing_list,
    "subRecipes": sub_out,
    "products": prod_out,
    "menus": menus,
    "toppings": top_out,
    "suppliers": suppliers,
    "supplierItems": sitems,
    "sales": {},
    "importIssues": issues,
}
with open(OUT, "w", encoding="utf-8") as fh:
    json.dump(seed, fh, ensure_ascii=False, indent=1)
print(f"yazıldı: {OUT}  hammadde={len(ing_list)} ara={len(sub_out)} ürün={len(prod_out)} "
      f"topping={len(top_out)} tedarik={len(sitems)} bulgu={len(issues)}")

# Uygulamanın hesap motorunu doğrulamak için beklenen değerler
expected = {
    "products": {pid: prod_cost(pid) for pid in products},
    "subRecipes": {SUB_ID[row]: sub_unit(row) for row in subs},
    "toppings": {f"t{i + 1}": line_cost_raw(t["line"]) for i, t in enumerate(toppings)},
}
with open("tools/expected_costs.json", "w", encoding="utf-8") as fh:
    json.dump(expected, fh, ensure_ascii=False, indent=1)
