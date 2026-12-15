# Canlıya geçiş listesi

Bu dal canlı siteye dokunmaz. Aşağıdaki adımlar bitince PR birleştirilir ve Vercel yeni siteyi yayına alır.

## 1. Supabase (yaklaşık 15 dakika)

1. Supabase panelinde afterstate projesini aç.
2. SQL Editor > New query: `supabase/migrations/20261215000000_afterstate_pilot.sql` dosyasının tamamını yapıştır, Run.
3. Anon key `assets/js/config.js` içine eklendi (15 Aralık). "service_role" anahtarını asla buraya koyma.
4. Authentication > URL Configuration:
   * Site URL: `https://afterstate.xyz`
   * Redirect URLs: `https://afterstate.xyz/app/**` ve Vercel önizlemeleri için `https://project-cy2ci-*-erenatay91-a11ys-projects.vercel.app/app/**`
5. Authentication > Emails > Templates: `supabase/templates/magic_link.html` içeriğini hem "Magic Link" hem "Confirm signup" şablonuna yapıştır. Konu: "Your Afterstate sign in link".

## 2. Mail (Resend, yaklaşık 10 dakika)

1. Resend > API Keys: yalnızca gönderme yetkili, notify.afterstate.xyz alan adına bağlı yeni bir anahtar oluştur.
2. Supabase > Authentication > Emails > SMTP Settings: özel SMTP'yi aç.
   * Host: `smtp.resend.com`, Port: `465`
   * Username: `resend`, Password: Resend anahtarı
   * Sender email: `hello@notify.afterstate.xyz`, Sender name: `Afterstate`
3. Davet ve uyarı mailleri için fonksiyonu yükle. En kolayı Supabase CLI:

```sh
supabase login
supabase link --project-ref vvpjdbepxyoieqsswrrg
supabase secrets set RESEND_API_KEY=... SITE_URL=https://afterstate.xyz MAIL_FROM="Afterstate <hello@notify.afterstate.xyz>" REVIEW_ALERT_EMAIL=senin@mailin
supabase functions deploy notify
```

CLI istemezsen: Supabase > Edge Functions > Deploy a new function > Via Editor, adı `notify`, `supabase/functions/notify/index.ts` içeriğini yapıştır. Secrets bölümüne aynı dört değeri ekle.

## 3. Önizlemede dene

1. Önizleme adresi: https://project-cy2ci-git-afterstate-pilot-v1-erenatay91-a11ys-projects.vercel.app . Anahtar girmeden önce sonuna `?demo=1` ekleyip her şeyi tarayıcında deneyebilirsin. Anahtarı girdikten sonra orada kendi mailinle giriş yap, plan kur, ikinci bir mail adresini güvendiğin kişi olarak ekle, daveti o adresten kabul et.
2. Kendini inceleyici yap (SQL Editor, mailini yaz):

```sql
insert into public.admins (user_id) select id from auth.users where email = 'senin@mailin';
```

Ölüm doğrulaması iki ayrı inceleyici ister. Pilot başlamadan ikinci bir kişi de aynı şekilde eklenmeli.

## 4. Yayına al

1. `assets/js/config.js` içinde `contactEmail` alanını doldur.
2. Hukuk metinlerindeki köşeli parantezli yerleri (unvan, adres, iletişim) doldur ve avukata onaylat. Onaydan sonra sayfaların üstündeki TASLAK şeridini kaldır.
3. PR'ı birleştir. Vercel ana dalı otomatik yayına alır. Eski site git geçmişinde durur, tek tıkla geri alınabilir.

## 5. Sonra açılacak anahtarlar

* Ölüm bildirimi, avukat onayı ve iki inceleyici hazır olunca:

```sql
update public.app_settings set verification_enabled = true, waiting_days = 14;
```

* Ödeme, sağlayıcı hesabı (Lemon Squeezy ya da Paddle) açılıp ürün oluşturulunca: ödeme linkini `config.js` içindeki `checkoutUrl` alanına koy, sonra:

```sql
update public.app_settings set payments_enabled = true;
```

Ödeme şimdilik yalnızca bir bağlantı. Ödemeyi hesaba otomatik bağlayan webhook yok; davetli pilotta elle takip edilir.

## Bilinmesi gerekenler

* Supabase ücretsiz planda proje bir hafta kullanılmazsa durur. Pilot başlarken Pro plana geçmek gerekebilir.
* Fiyat şu an canlı sitedeki gibi 99.99 USD. Kurucu fiyatı istersen `config.js` içindeki `foundingPrice` alanına yaz.
* Site ve uygulama İngilizce, KVKK metni Türkçe. Türkiye pilotu için uygulamanın Türkçe sürümü ayrı bir iş.

## Şifreli üyelik (PR: afterstate-password-auth)

1. Authentication > Emails > Templates > **Confirm signup**: konu `Confirm your Afterstate account`, gövde `supabase/templates/confirm_signup.html`.
2. Authentication > Emails > Templates > **Reset Password**: konu `Reset your Afterstate password`, gövde `supabase/templates/reset_password.html`.
3. Authentication > Sign In / Providers > **Email**: "Confirm email" açık kalsın; "Minimum password length" 8 olsun.
4. Dönüş adresleri değişmedi (`/app/**` yeterli).

## Sade site, tüm platformlar ve hayattayım kontrolü (PR: afterstate-v2-simple)

Bu adımları PR'ı birleştirmeden önce yap. Sırası önemli: önce veritabanı, sonra fonksiyon, en son birleştirme.

1. Supabase > SQL Editor > New query: `supabase/migrations/20261215120000_checkins_and_catalog.sql` dosyasının tamamını yapıştır, Run. "Success" görmelisin. İki kez çalışsa da zarar vermez. Eski kayıtlardaki birkaç seçenek adını da yenisine çevirir (Instagram "remove" → "delete", Google → Gmail).
2. Gizli kelimeyi oluştur: kendin uzun, rastgele bir metin uydur (en az 32 karakter, örneğin bir şifre üreticisinden). Bunu kimseye, bana da gönderme.
3. Supabase > Edge Functions > Secrets: Add new secret. Name: `CRON_SECRET`, Value: 2. adımdaki metin. Save.
4. Supabase > Edge Functions > notify > Code: içeriğin tamamını sil, GitHub'daki bu daldan `supabase/functions/notify/index.ts` dosyasının tamamını yapıştır, Deploy. Sonra aynı fonksiyonun Details sekmesinde "Verify JWT with legacy secret" (eski adı "Enforce JWT Verification") ayarını kapat ve kaydet. Kod giriş yapan kullanıcıyı kendisi kontrol eder, günlük görev de `x-cron-secret` ile gelir; bu ayar açıkken günlük görev 401 "Invalid JWT" alır.
5. Supabase > SQL Editor > New query: aşağıdakini yapıştır, `ANAHTARI_BURAYA` yerine 2. adımdaki metni koy (tırnaklar kalsın), Run. Tekrar çalıştırılırsa eski görevi silip yenisini kurar.

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.unschedule('afterstate-daily-checkin')
 where exists (select 1 from cron.job where jobname = 'afterstate-daily-checkin');

select cron.schedule(
  'afterstate-daily-checkin',
  '0 9 * * *',  -- her gün 09:00 UTC, İstanbul saatiyle 12:00
  $job$
  select net.http_post(
    url := 'https://vvpjdbepxyoieqsswrrg.supabase.co/functions/v1/notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', 'ANAHTARI_BURAYA'
    ),
    body := '{}'::jsonb
  );
  $job$
);
```

   Deneme: `select net.http_post(...)` kısmını tek başına çalıştır, sonra `select status_code, content from net._http_response order by created desc limit 1;`. 200 ve `"ok":true` görmelisin. 403 anahtar CRON_SECRET ile aynı değil demektir; 401 "Invalid JWT" ise 4. adımdaki ayar hâlâ açıktır.
6. PR'ı birleştir. Vercel yeni siteyi yayına alır.

Nasıl çalışır: kullanıcı ne sıklıkla sorulacağını seçer (30, 60, 90 veya 180 gün, varsayılan 60) ve cevap için bekleme süresini (7, 14 veya 30 gün, varsayılan 14). Süre dolunca "Are you still there?" maili gider, bekleme süresinin yarısında bir hatırlatma daha. Bekleme süresi de biterse kabul etmiş güvenilir kişilere "iyi mi?" maili gider. Biri "They are OK" derse sayaç sıfırlanır. Giriş yapmak da sayacı sıfırlar. Sessizlik tek başına planı açmaz: ölüm bildirimi ve iki ayrı inceleyici hâlâ şart.

## Güven paketi: 40 kontrol edilmiş platform, ilk kurulum, açıklayıcı davet maili (PR: afterstate-v3-trust)

Bu PR için SQL yok. Birleştirmeden önce tek adım:

1. Supabase > Edge Functions > notify > Code: içeriğin tamamını sil, bu daldan `supabase/functions/notify/index.ts` dosyasının tamamını yapıştır, Deploy. (Davet maili artık güvenilir kişiye ne demek olduğunu ve "iyi mi?" sorusunu anlatıyor.) Secret'lar ve JWT ayarı olduğu gibi kalır.
2. PR'ı birleştir.

Ne değişti:
* En çok kullanılan 40 platform "Most used" sekmesinde ilk sırada. 36'sı resmi yardım sayfasından kontrol edildi; her birinde son kontrol tarihi ve resmi sayfa linki görünür. WhatsApp ve TikTok'un kendi sayfaları buradan açılamadığı için, banka ve kredi kartı da tek bir resmi kaynağı olmadığı için "Not checked yet" olarak kaldı. Toplam kontrol edilmiş platform sayısı 40.
* Yeni üye ilk girişte 3 adımlık kurulum görür: ana hesaplarını seçer, bir güvenilir kişi ekler, kontrol sıklığını seçer. İstediği an atlayabilir. Planında hesap ya da güvenilir kişisi olan biri bu ekranı görmez.
* Küçük yazılar, etiketler, butonlar ve formlar daktilo yazısından (JetBrains Mono) sade Inter'e geçti. Başlıklar, kırmızı italik logo, renkler ve görseller aynı. Eski görünümü karşılaştırmak için adresin sonuna `?font=old` ekle; geri dönmek için `?font=new`.
* Ana başlık sakin kaldı; alt başlıklara, boş ekranlara ve küçük notlara hafif esprili cümleler eklendi. Güvenilir kişi mailleri, kontrol mailleri, ölüm bildirimi ve teslim ekranları ciddi kaldı.
* Maillerdeki buton ve alt not da sade yazı tipine geçti. notify kodunu zaten yeniden yapıştıracaksın. Supabase'deki 3 mail şablonunu (`supabase/templates`) yeniden yapıştırmak isteğe bağlı, yapıştırmazsan eski yazı tipiyle gitmeye devam eder.

## Viral paket: ücretsiz test, paylaşım kartı, fiyat, hediye (PR: afterstate-v4-viral)

Birleştirmeden önce iki adım:

1. Supabase > SQL Editor > New query: bu daldan `supabase/migrations/20261216000000_gifts.sql` dosyasının tamamını yapıştır, Run. "Success" görmelisin. Tekrar çalıştırmak zararsız.
2. Supabase > Edge Functions > notify > Code: içeriğin tamamını sil, bu daldan `supabase/functions/notify/index.ts` dosyasının tamamını yapıştır, Deploy. Secret'lar ve JWT ayarı olduğu gibi kalır.
3. PR'ı birleştir.

Ne değişti:
* `/check`: üyeliksiz 30 saniyelik test. En çok kullanılan 40 uygulama hazır, gerisi aramayla. Sonuçta her uygulamanın ölümden sonra ne olacağı (memorial, ücret kesmeye devam eder, kilitli kalır, sonsuza dek kaybolur...), kaynak ve tarih ya da "Not checked yet" yazar. Hiçbir şey sunucuya gitmez.
* Paylaşım kartı: sonuca göre esprili başlıklı 1080x1920 (Instagram story) görsel, tarayıcıda çizilir. İndir, paylaş (telefonda paylaşım menüsü), "Another line" ile başka başlık. `/check` linki paylaşılınca kendi önizleme görseli çıkar (`assets/img/og-check.png`).
* Fiyat: tek yerde, `assets/js/config.js` içindeki `offer` (şimdilik 49 USD, tek sefer, 30 gün iade). `live: false` olduğu sürece afterstate.xyz'de görünmez, sadece önizleme linklerinde görünür. Fiyat ve iade kesinleşince ve yasal sayfalar aynı şeyi söyleyince `live: true` yap.
* Hediye: üye uygulamada "Gift" sayfasından annesinin/babasının adını, mailini ve kısa notunu girer; ona sıcak bir davet maili gider, kendi planını kurar. Gönderen planı görmez. Günde en fazla 3, toplam 20 hediye; aynı kişiye ikinci kez ve kendine gönderilemez. Ödeme kapalı olduğu için şimdilik ücretsiz davet.

Ödeme sağlayıcı seçilince hediye için gerekenler (büyük ihtimalle Paddle):
* Sağlayıcıda tek seferlik "Afterstate plan" ürünü ve bir "Gift" fiyatı.
* Hediye formu önce kaydı açar, sonra ödeme sayfasına gider (kayıt numarası ödemeye not olarak eklenir).
* Sağlayıcının "ödeme tamamlandı" bildirimini alan küçük bir Edge Function: kaydı `paid` yapar, `payment_ref` yazar, davet mailini ancak o zaman yollar. Bu durum değişikliğini yalnızca sunucu yapabilir, kullanıcı yapamaz.
* İade olursa kaydı `cancelled` yapar. Fiyat, iade süresi ve hediye şartları yasal sayfalara da yazılmalı.
