# Senden beklenenler

Claude'un Cardfall'u ilerletmek için senden beklediği şeyler. Bitenleri `[x]` yap ya da Claude'a "şunu gönderdim" de; Claude bu listeyi güncel tutar.
Hepsini sohbete **dosya eki** olarak gönderebilirsin. Repo public: bu dosyaya kişisel bilgi yazılmaz.

Son güncelleme: 2026-12-02

---

## 1. Debug JSON'u — en önemlisi

- [ ] **Ne:** Uygulamadaki ☰ (Scan log) → **Export debug JSON** dosyası (`cardfall-scans-<tarih>.json`).
- **Format:** Uygulamanın indirdiği JSON, **hiç değiştirmeden**. Birkaç MB olabilir (kırpıntı görüntüleri içinde).
- **Nasıl hazırlanır:**
  1. Telefonu Card Slinger'a tak, kalibre et (⌖), kalite göstergesine bak.
  2. **30–50 kart** tara. Mümkünse karışık olsun:
     - en az **10 foil** ve **10 non-foil** (foil eşiği bununla ayarlanacak),
     - birkaç **eski çerçeveli** kart (2015 öncesi, set kodu basılı olmayan),
     - farklı setler; varsa **The List**, **promo**, **Secret Lair**, beyaz kenarlı kartlar.
  3. Yanlış okunan her kartı inceleme ekranında **düzelt ve Done'a bas**. Düzeltmen "doğru cevap" olarak kullanılır.
     Foil/non-foil'in doğru olduğundan emin ol; yanlışsa düzelt.
  4. Boş zemin, el vb. hatalı çekimleri **silme**, onlar da veri.
  5. ☰ → Export debug JSON.
- **Neden:** Okuma bölgeleri, foil (★) eşiği, kalite göstergesi eşikleri ve boş alan algılaması sentetik kartlarla ayarlandı. Gerçek kartlarla ölçmek gerekiyor (`replay.html` aracıyla).
- **Gizlilik:** İçinde sadece kart bölgesinin kırpıntıları, kart alanının küçük bir fotoğrafı, tarayıcı bilgisi, kamera adı/çözünürlüğü ve uygulama ayarları var. Konum, isim, hesap bilgisi yok. Kamera kadrajına el vb. girdiyse küçük fotoğrafta görünebilir.
- Farklı çözünürlükleri denersen (1080p / 4K) her biri için **ayrı** export al; çözünürlük dosyanın içine otomatik yazılıyor.

## 2. Kalibrasyon ekran görüntüsü

- [ ] **Ne:** Kalibrasyon ekranında **Details açıkken** 1–2 ekran görüntüsü (mavi/pembe kutular, OCR kırpıntısı ve kalite değerleri görünür olsun).
- **Format:** PNG veya JPG, telefonun normal ekran görüntüsü.
- **Neden:** Okuma bölgelerinin gerçek kartta nereye düştüğünü ve ışık/odak durumunu görmek için.

## 3. Otomatik köşe bulma (Auto) gerçek kartta

- [ ] **Ne:** Kalibrasyonda **Auto**'ya bas. Köşeler kartın köşelerine oturdu mu, başlık tarafı doğru mu (değilse Flip 180° gerekti mi)?
- **Format:** Kısa cevap ("oturdu" / "oturmadı"). Oturmadıysa **Auto'ya basmadan önceki** kalibrasyon ekranının ekran görüntüsü (kart, zemin ve ışık görünsün).
- **Neden:** Algoritma sentetik kartlarla test edildi; gerçek zemin, ışık ve kart çeşitleri farklı olabilir.

## 4. Gözlemler ve sorunlar

- [ ] **Ne:** Testte dikkatini çeken her şey: hata, garip davranış, yavaşlık, kafa karıştıran ekran.
- **Format:** Madde madde kısa metin. Her madde için: **ne yaptın → ne bekledin → ne oldu**. Varsa ekran görüntüsü veya kısa ekran kaydı.
- Örnek: "Foil kart attım → foil bekledim → non-foil dedi (Llanowar Elves, DOM)".

## 5. Ses ve animasyon geri bildirimi

- [ ] **Ne:** Fiyat sesleri (Ayarlar → Sound → deneme düğmeleri), deklanşör, kartın sayaca uçuşu, foil parıltısı.
- **Format:** Kısa metin: hangisi hoş, hangisi rahatsız, çok uzun/kısa/yüksek olan var mı.

## 6. Archidekt (isteğe bağlı)

- [ ] **Ne:** (a) Cardfall'dan Archidekt formatında dışa aktarıp Archidekt'e içe aktarmayı dene, sonucu söyle; ve/veya (b) Archidekt'ten aldığın bir koleksiyon CSV'si.
- **Format:** (a) kısa metin, hata varsa ekran görüntüsü; (b) CSV dosyası, değiştirmeden.
- **Neden:** Archidekt kolon adları doğrulanamadı.

## 7. Kararların

- [ ] **Filtreler:** Renk / set / nadirlik / fiyat aralığı filtreleri sade bir "Filtre" sayfası olarak geri gelsin mi? (Şu an kapalı, senin isteğinle.)
- [ ] **Yol haritası önceliği** (spec §6): kur çevirici (TRY/EUR), Card Kingdom alım (buylist) fiyatları, fiyat geçmişi ve en çok değişenler, kondisyona göre fiyat çarpanı, kendi seslerin, takas listesi. Hangisi önce?
- [ ] **Commit mesajlarındaki `Claude-Session:` satırı** kalsın mı? (Kimlik bilgisi değil, sadece sen açabilirsin; repo public olduğu için soruyorum.)
- **Format:** Kısa cevap yeterli ("filtreler evet, önce kur çevirici, satır kalsın").

---

### Senin yapman gerekmeyenler

Debug JSON'u artık şunları kendisi içeriyor, ayrıca yazmana gerek yok: telefon/tarayıcı bilgisi, kamera adı, çözünürlük, zoom, el feneri durumu, ayarların, okuma bölgeleri, ekran boyutu ve uygulamanın ana ekrana ekli olup olmadığı.
