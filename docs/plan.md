# Plan ve ileri notlar

Kullanıcıyla kararlaştırılan, henüz yapılmamış işler ve tasarım notları. Claude yeni bir işe başlamadan önce
buraya bakar; biten maddeleri buradan çıkarır (README'ye özellik olarak geçer).

Son güncelleme: 2026-12-02

## Kararlaştırılan: iki tarama modu (ileride)

- Uygulama **iki ayrı mod** olacak: **Card Slinger** ve **elle tarama**.
- Açılışta kullanıcı modu seçer; uygulama seçilen moda göre çalışır. (Seçim hatırlanmalı mı, sonradan
  değiştirilebilmeli mi: tasarım sırasında kullanıcıya sorulacak.)
- **Card Slinger modu** = bugünkü davranış: telefon sabit, tek seferlik kalibrasyon (köşeler / Auto), sabit okuma
  bölgeleri, hareket algılamayla otomatik çekim, kartlar üst üste.
- **Elle tarama modu** için düşünülecekler (tasarımda netleşecek):
  - Telefon elde, kart her seferinde farklı yerde/açıda → kalibrasyon yok; kart her karede **otomatik bulunur**
    (`src/cornerDetect.ts` bunun temeli olabilir), okuma bölgeleri her kare için kartın köşelerinden çıkar.
  - Çekim tetikleyici: kart bulunup görüntü yeterince net ve sabit olunca otomatik, ya da deklanşör düğmesi.
  - El titremesi / bulanıklık: netlik eşiği ve "sabit tut" geri bildirimi; yakın odak.
  - Kadraj rehberi (kart çerçevesi) ve el feneri önerisi.
  - Hareket algılamanın "zone değişti = yeni kart" mantığı elle taramada çalışmaz; yerine "yeni kart" = farklı
    kart okundu ya da kart kadrajdan çıkıp yeniden girdi.
- Ortak kalacaklar: tanıma (OCR → Scryfall), inceleme penceresi, sesler/animasyonlar, envanter, fiyatlar.

## Yol haritası (spec §6) — sıra kullanıcının kararını bekliyor

- Kur çevirici (canlı kurla TRY / EUR)
- Fiyat geçmişi ve "en çok değişenler"
- Kondisyona göre fiyat çarpanları
- Kendi seslerini yükleme
- Takas listesi
- (Yapıldı: Card Kingdom alım/buylist fiyatları)

## Kullanıcının ertelediği

- Envanterde renk / set / nadirlik / fiyat aralığı filtreleri (altyapı `src/inventory.ts` → `matches()` içinde duruyor).
