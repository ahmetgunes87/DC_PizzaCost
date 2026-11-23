import { structured } from './ai.js';
import { httpError } from './repo.js';

/**
 * Hammadde adlarından alerjen ve besin değeri önerisi (yapay zeka). Öneri kaydedilmez;
 * kullanıcı ekranda gözden geçirip onayladıklarını hammaddeye işler.
 */
const ALLERGENS = ['gluten', 'crustacean', 'egg', 'fish', 'peanut', 'soy', 'milk', 'nuts', 'celery', 'mustard', 'sesame', 'sulphite', 'lupin', 'mollusc'];
const MAX_ITEMS = 60;
const n = { type: ['number', 'null'] };

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'allergens', 'kcal', 'protein', 'fat', 'carbs', 'confidence', 'note'],
        properties: {
          id: { type: 'string' },
          allergens: { type: 'array', items: { type: 'string', enum: ALLERGENS } },
          kcal: { ...n, description: 'Enerji (kcal), istenen taban miktarı için' },
          protein: { ...n, description: 'Protein (g)' },
          fat: { ...n, description: 'Yağ (g)' },
          carbs: { ...n, description: 'Karbonhidrat (g)' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          note: { type: 'string', description: 'Kısa Türkçe not: varsayım veya belirsizlik; yoksa boş' },
        },
      },
    },
  },
};

const PROMPT = `Bir restoranın hammadde listesindeki kalemler için alerjen ve besin değeri önerisi hazırla.
Alerjen kodları (Türk Gıda Kodeksi / AB 1169/2011'deki 14 alerjen):
gluten (buğday, arpa, çavdar, yulaf), crustacean (kabuklu deniz ürünleri), egg (yumurta), fish (balık), peanut (yer fıstığı),
soy (soya), milk (süt ve laktoz), nuts (sert kabuklu meyveler: badem, fındık, ceviz, kaju, antep fıstığı…), celery (kereviz),
mustard (hardal), sesame (susam), sulphite (sülfit, ör. şarap, sirke, kuru meyve), lupin (acı bakla), mollusc (yumuşakçalar: midye, kalamar).

Kurallar:
- Adlar Türkçe; "1 kg", "750 gr", marka gibi ekler ürünün kendisini değiştirmez.
- Yalnızca ürünün doğal olarak içerdiği veya yaygın tarifinde bulunan alerjenleri ver. Çapraz bulaşma ("eser miktarda") ekleme.
- Hazır/karışık ürünlerde (sos, hamur, şarküteri) yaygın içeriğe göre değerlendir, belirsizse confidence=low ve note'ta açıkla.
- Besin değerleri USDA / TürKomp gibi standart tablolara göre, verilen taban miktarı için (100 g, 100 ml veya 1 adet).
  1 adet için ortalama bir ağırlık varsay ve note'ta yaz (ör. "1 adet ≈ 60 g").
- Su, tuz gibi enerjisi olmayanlarda 0 ver. Gıda olmayan kalemlerde (ambalaj, kutu, peçete) tüm değerleri null, allergens boş, note "gıda değil".
- Her kalem için verilen id'yi aynen geri döndür.`;

export async function suggestNutrition(items) {
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'Liste boş');
  if (items.length > MAX_ITEMS) throw httpError(400, `Tek seferde en çok ${MAX_ITEMS} kalem`);
  const list = items.map((x) => ({
    id: String(x.id).slice(0, 64), name: String(x.name ?? '').slice(0, 200), group: String(x.group ?? '').slice(0, 100),
    basis: String(x.basis ?? '100 g').slice(0, 20),
  }));
  const { data, model, usage } = await structured({
    what: 'Alerjen ve besin değeri önerisi',
    effort: 'low',
    maxTokens: 12000,
    content: [{ type: 'text', text: `${PROMPT}\n\nKalemler (JSON):\n${JSON.stringify(list)}` }],
    schema: SCHEMA,
  });
  const ids = new Set(list.map((x) => x.id));
  const out = (data.items ?? []).filter((x) => ids.has(x.id)).map((x) => ({
    ...x, allergens: [...new Set((x.allergens ?? []).filter((a) => ALLERGENS.includes(a)))],
  }));
  return { items: out, model, usage };
}
