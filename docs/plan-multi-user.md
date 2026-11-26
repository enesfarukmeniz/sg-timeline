# sg-timeline: çok kullanıcılı yapı planı

Durum: kararlar verildi, uygulanıyor. Tarih: 2026-11-26.

## Hedef

Herkes Steam hesabıyla giriş yapabilir ve kendi steamgifts kazançlarının timeline'ını ve istatistiklerini
görür. Profiller `/u/<steamid64>` adresinde herkese açıktır; kullanıcı ayarlardan gizleyebilir.

## Verilen kararlar

| # | Karar |
|---|---|
| 1 | sg-timeline ayrı bir uygulama olarak kalır. Login, kullanıcı tablosu ve iş kuyruğu kendisinde olur. |
| 2 | Steamgifts sunucu IP'sini whitelist'e aldı. Sorun çıkarsa site sahibiyle konuşulacak. |
| 3 | Profil varsayılan olarak açık. Gizlenirse sahibi dışında herkese 404 döner (steamlib ile aynı). |
| 4 | Oyun durumları şimdilik steamlib'den gelir. İkinci bir entegrasyon seçeneği en sona bırakıldı. |
| 5 | Bir giveaway'i birden fazla kişi kazanabilir (çok kopyalı giveaway'ler). Giveaway ortak tutulur, kazanma kullanıcıya bağlanır. |
| 6 | Adresler `/u/<steamid64>` şeklinde, steamlib ile aynı. |
| 7 | Manuel "şimdi güncelle" butonu olmayacak. |
| 8 | steamlib profili gizli olsa da durumlar okunur. |
| 9 | steamlib hesabı olmayanların oyunları şimdilik "bilinmiyor" görünür. |
| 10 | Kayıt herkese açık. |
| 11 | Kod TypeScript'e geçer. |
| 12 | `/go/user/<steamid64>` yönlendirmesi çalışıyor. Kazanç listeleri cookie olmadan okunabiliyor, `SG_COOKIE` kaldırılır. |

## Veri modeli

Bugün her şey `games` tablosunda tutuluyor. Bu tablo şöyle bölünür:

```
users            id, steam_id (unique), display_name, avatar_url, is_public (default true),
                 sg_username, sg_state (pending | linked | not_found), sg_checked_at,
                 crawl_state, crawled_at, created_at, last_login_at
sessions         id, user_id, created_at, expires_at          -- httpOnly cookie, sunucuda iptal edilebilir

steam_items      kind (app | sub), steam_id, name, image_url, store_url, is_dlc, checked_at
                 PK (kind, steam_id)  -- app 85500 ile sub 85500 karışmasın
giveaways        code (PK, "C3Jrc"), url, kind, steam_id -> steam_items, creator_name,
                 creator_profile_url, creator_image_url, level, types text[], ended_at
user_wins        user_id, giveaway_code, PK (user_id, giveaway_code)
user_games       user_id, kind, steam_id, status, playtime, synced_at   -- steamlib'den
statistics       user_id, period (weekly | monthly | yearly), statistics_date,
                 win, beaten, blacklisted, backlog, active
                 UNIQUE (user_id, period, statistics_date)            -- 3 tablo yerine tek tablo
```

- `dlcs` tablosu kalkar, yerine `steam_items.is_dlc` gelir. Böylece Steam API'ye her oyun için tek
  sefer sorulur, kaç kişi kazanmış olursa olsun.
- Durum, giveaway'e değil oyuna bağlı (`user_games`). Aynı oyunu iki kez kazanan birinin iki kaydı
  da aynı durumu gösterir.
- **Mevcut verinin taşınması:** senin hesabın (76561198047206902) 1 numaralı kullanıcı olur.
  - 381 oyun `giveaways` ve `user_wins` tablolarına taşınır. Giveaway kodları artık hepsinde var.
  - Haftalık, aylık ve yıllık istatistikler `statistics` tablosuna senin `user_id`'nle geçer.
- **Migration aracı:** `db/init` dosyaları sadece boş bir Docker veritabanı için çalışıyor. Canlı
  sunucuda şema değişikliği yapabilmek için gerçek bir migration aracı gerekiyor. steamlib ile aynı
  olsun diye Kysely + kysely-ctl öneriyorum.

## Giriş (Steam OpenID)

- `GET /api/auth/steam` kullanıcıyı Steam'e yönlendirir. `GET /api/auth/steam/callback` gelen imzayı
  Steam'e doğrulatır (`check_authentication`) ve steamid64'ü alır.
- Ad ve avatar Steam Web API'deki `GetPlayerSummaries` ile alınır. API anahtarı steamlib'inkiyle aynı
  olabilir.
- Oturum: sunucuda `sessions` tablosu, tarayıcıda httpOnly + Secure + SameSite=Lax bir cookie.
  Çıkış ve hesap silme oturumu hemen geçersiz kılar.
- İlk girişte kullanıcı oluşturulur, ardından steamgifts eşleştirme ve ilk tarama kuyruğa eklenir.
- `DELETE /api/me` hesabı, kazançları ve istatistikleri siler. Ortak giveaway ve oyun kayıtları kalır.

## Steamgifts

- **Eşleştirme:** `steamgifts.com/go/user/<steamid64>` adresi kullanıcının profiline yönlendiriyor.
  Yönlendirmenin gittiği yerden `sg_username` alınır. Hesabı yoksa `not_found` olarak işaretlenir ve
  arayüzde açıklama gösterilir.
- **Tarama, artımlı:** kazanılanlar listesi yeniden eskiye sıralı. Sayfalar sırayla okunur ve bir
  sayfadaki giveaway'lerin hepsi o kullanıcı için zaten kayıtlıysa durulur. Böylece günlük taramada
  kullanıcı başına genelde 1 istek gider. İlk tarama tüm sayfaları okur.
- **Kuyruk:** tek bir worker süreci, istekler arasında sabit bir bekleme (örneğin 3–5 sn), hata
  alırsa giderek artan bekleme süresiyle tekrar dener. Steamgifts'e aynı anda en fazla 1 istek gider.
  Kuyruk olarak steamlib'in de kullandığı Graphile Worker'ı öneriyorum.
- **Zamanlama:** her gece bütün `linked` kullanıcılar kuyruğa eklenir. Yeni kayıt olan biri hemen
  eklenir.
- **Cookie:** gerekmiyor. Herkese açık kazanç listeleri cookie olmadan okunabiliyor. Ancak davetli (invite-only) giveaway'lerin linki giriş yapmamış ziyaretçilere gösterilmiyor: bu kazançlar linksiz kaydedilir, oyun + bitiş zamanından tanınır.
- **DLC kontrolü:** yeni bir `steam_items` kaydı geldiğinde Steam `appdetails` ile bir kez sorulur.

## Durumlar (steamlib)

- `steamlib-sync` her kullanıcı için steamlib veritabanından `user_games` okur. Eşleştirme steamid64
  ile yapılır, durum eşlemesi bugünküyle aynı kalır.
- steamlib hesabı olmayan kullanıcıların oyunlarında durum ve oynama süresi olmaz.
  - Timeline'da bu oyunlar gri, "bilinmiyor" rozetiyle görünür.
  - İstatistiklerde sadece kazanma çizgisi olur.
  - İkinci entegrasyon gelince burası dolacak.

## İstatistikler

- Her gece her kullanıcı için önceki hafta, ay ve yıl kaydedilir; mevcut script'ler `user_id`
  alacak şekilde değişir.
- Yeni bir kullanıcı için geçmiş dönemlerin kazanma sayıları giveaway tarihlerinden hesaplanabilir.
  Durum dağılımları ise geçmişe dönük bilinemez, kayıt tarihinden itibaren birikir.

## API

```
GET    /api/me                                  giriş yapmış kullanıcı veya 401
PATCH  /api/me                                  { is_public }
DELETE /api/me
GET    /api/auth/steam  |  /api/auth/steam/callback  |  POST /api/auth/logout
GET    /api/users/:steamId                      profil (gizliyse sahibi dışında 404)
GET    /api/users/:steamId/games
GET    /api/users/:steamId/statistics/:period
```

## Arayüz

- Vue Router sayfaları:
  - `/`: giriş yapılmışsa kendi profiline yönlendirir, yapılmamışsa kısa bir tanıtım ve "Steam ile giriş" gösterir.
  - `/u/:steamId`: bugünkü sayfa, başına bir profil başlığı eklenir (avatar, ad, steamgifts linki).
  - `/settings`: profil gizliliği ve hesap silme.
- Üst bar: giriş butonu, giriş yapılmışsa avatar ve menü.
- Durum ekranları:
  - steamgifts hesabı bulunamadı
  - ilk tarama sürüyor
  - henüz kazanılan giveaway yok
  - profil gizli

## Aşamalar

1. ✅ **Veri modeli ve migration'lar.** Mevcut veri 1 numaralı kullanıcıya taşınır. API `/api/users/:steamId/...`
   adreslerine geçer. Arayüz `/u/<senin id>` üzerinden bugünkü gibi çalışır, giriş henüz yok.
2. ✅ **Steam ile giriş:** kullanıcılar, oturumlar, profil başlığı, ayarlar ve gizlilik.
3. ✅ **Steamgifts:** eşleştirme ve kuyrukla çalışan artımlı tarama. Cron yerine worker kullanılır.
4. ✅ **Kullanıcı başına durum ve istatistik:** steamlib-sync ve istatistik işleri herkes için çalışır.
5. **Sunucuya kurulum:** PostgreSQL, systemd ile web ve worker, nginx, ortam değişkenleri.
6. ✅ İkinci durum kaynağı: BLAEO. Kullanıcı ayarlardan steamlib, BLAEO ya da "senkronlama" seçer.

Her aşama ayrı commit'ler halinde gelir ve sonunda uygulama çalışır durumda olur.
