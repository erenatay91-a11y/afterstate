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

## Paddle ödeme, önce sandbox (PR: afterstate-v11-paddle-checkout)

Sandbox'ta gerçek para hareket etmez. Satın alma butonu sitede herkese görünmez: canlı ödeme açılana kadar sadece `/pricing?checkout=test` ile açılan sekmede, sandbox'ta görünür (`?checkout=off` kapatır).

1. Supabase > SQL Editor > New query: `supabase/migrations/20261216100000_purchases.sql` dosyasının tamamını yapıştır, Run. "Success. No rows returned" görmelisin.
2. Supabase > Edge Functions > Deploy a new function > Via Editor. Adı tam olarak `paddle-webhook`. `supabase/functions/paddle-webhook/index.ts` dosyasının tamamını yapıştır, Deploy. Sonra aynı fonksiyonun Details sekmesinde "Verify JWT with legacy secret" ayarını kapat ve kaydet. Paddle Supabase anahtarı göndermez, kod her çağrıyı Paddle imzasıyla kendisi kontrol eder. Fonksiyonun adresi: `https://vvpjdbepxyoieqsswrrg.supabase.co/functions/v1/paddle-webhook`
3. Paddle sandbox paneli > Events > Notifications > New destination. Description: `Afterstate Supabase`. Notification type: URL. URL: yukarıdaki adres. Usage type: Platform. Events listesinde sadece `transaction.completed` seç. Save destination.
4. Aynı destination'ın satırındaki butondan Edit destination'a gir, Secret key değerini kopyala (`pdl_ntfset_` ile başlar).
5. Supabase > Edge Functions > Secrets: Name `PADDLE_WEBHOOK_SECRET`, Value kopyaladığın değer. Kaydet. (`PADDLE_ENV` eklemezsen sandbox sayılır.)
6. Dene: `https://afterstate.xyz/pricing?checkout=test` (veya PR önizlemesi), giriş yap, Buy now. Kart `4242 4242 4242 4242`, güvenlik kodu `100`, ileri bir tarih, isim ve ülke serbest. Ödeme bitince Thank you sayfası açılır. Account sayfasında "Founding member" görünmeli. Paddle > Events > Notifications > destination'ın yanındaki buton > View logs: cevap 200 olmalı; 401 ise secret yanlış yapıştırılmıştır, 500 "PADDLE_WEBHOOK_SECRET is not set" ise 5. adım eksiktir.

## Paddle canlı ödeme (PR: afterstate-v14-paddle-live)

Site artık varsayılan olarak canlı Paddle'ı kullanır (canlı `live_` token ve canlı fiyat `config.js` içinde). `/pricing?checkout=test` ile açılan sekme sandbox'ta kalır, test için her zaman kullanılabilir. Canlı Buy butonu tek bir satırla gizli: `assets/js/config.js` içinde `liveOpen: false`.

Bu PR birleşince bir kere yapılacak:

1. Supabase > Edge Functions > `paddle-webhook` > Code sekmesi: `supabase/functions/paddle-webhook/index.ts` dosyasının yeni halini tamamen yapıştır, Deploy. Sonra Details sekmesinde "Verify JWT with legacy secret" ayarının hâlâ kapalı olduğunu kontrol et. (Terminalden istersen: `supabase functions deploy paddle-webhook --no-verify-jwt --project-ref vvpjdbepxyoieqsswrrg`)
2. Supabase > Edge Functions > Secrets: `PADDLE_WEBHOOK_SECRET` sandbox secret'ı, `PADDLE_WEBHOOK_SECRET_LIVE` canlı secret'ı olarak kalsın. `PADDLE_ENV` diye bir secret varsa sil ya da `sandbox` yap (yeni kodda gerekmiyor; hangi secret imzayı tuttuysa satın alma o ortamla kaydedilir).
3. Migration yok. `purchases` tablosundaki `environment` sütunu zaten var.

Paddle afterstate.xyz'i onaylayınca:

1. Paddle'dan onay maili gelir (Paddle > Business account > Website approval ekranında da "Approved" görünür). Kimlik doğrulaması da tamamlanmış olmalı.
2. Paddle canlı panel > Checkout > Checkout settings: Default payment link `https://afterstate.xyz/pricing`. Kaydet.
3. Yeni dal ve PR: `assets/js/config.js` içinde tek satır, `liveOpen: false,` yerine `liveOpen: true,`. Birleşince Buy butonu herkese görünür, pilot yazısı gizlenir.
4. Gerçek bir test: kendi hesabınla `https://afterstate.xyz/pricing` sayfasında gerçek kartla 49 USD öde. Account sayfasında "Founding member" görünmeli (test etiketi olmadan). Paddle canlı panel > Events > Notifications > destination'ın yanındaki buton > View logs: cevap 200 olmalı.
5. Aynı ödemeyi iade et: Paddle canlı panel > Transactions > ödemeyi aç > Refund. İade Paddle'da görünür; sitedeki kayıt henüz iadeyi yansıtmaz (aşağıya bak).

Canlıyı geri kapatmak gerekirse: aynı satırı `liveOpen: false,` yapıp birleştir.

Bilinmesi gerekenler:

* Sandbox satın almaları `environment = 'sandbox'` ile saklanır ve sadece `?checkout=test` sekmesinde görünür; canlı sitede kimseyi founding member yapmaz. Sandbox'ta test alımı yapmış hesap canlıda yine Buy butonunu görür.
* Satın alma hesaba bağlıdır: Buy butonu sadece giriş yapan kişiye açılır, mail adresi checkout'ta kilitlidir. Giriş yapmamış biri önce hesap açar, sonra Account sayfasından alır.
* `app_settings.payments_enabled` artık Buy butonunu etkilemez; tek anahtar `config.js` içindeki `liveOpen`.
* İadeler henüz kayda yansımaz (sadece `transaction.completed` dinleniyor). İade olursa Paddle panelinden takip et.
* Paddle'ın belgeleri site güvenlik kuralı (CSP) için alan adı listesi vermiyor. `vercel.json` içindeki Paddle adresleri Paddle.js'in kullandığı adreslere göre eklendi. Checkout açılmazsa tarayıcı konsolundaki "Content Security Policy" satırını bana gönder.

## Ücretsiz plan sınırları (PR: afterstate-v16-free-plan)

Ödemeyen kullanıcı: en fazla 3 hesap, güvenilir kişi daveti yok, check in maili yok, teslim yok. Ödeyen ve admin kullanıcılar etkilenmez. Sınırlar veritabanında uygulanır, sayfa sadece anlatır.

1. Supabase > SQL Editor > `supabase/migrations/20261216130000_free_plan.sql` dosyasının tamamını yapıştır > Run. Mevcut herkesin 30 günü bu anda başlar.
2. Supabase > Edge Functions > notify > Code: `supabase/functions/notify/index.ts` içeriğini yapıştır > Deploy. Yeni secret gerekmez.
3. Silme önce **dry_run** modunda: her gün 09:00 UTC cron sadece listeler, hiçbir şey silmez, mail atmaz. Görmek için: `select * from public.free_cleanup_log order by run_at desc;`
4. Hazır olunca açmak için: `update public.app_settings set free_cleanup_mode = 'on';` Kapatmak için `'off'`.

Ayarlar (`public.app_settings`, Table Editor'dan da değişir): `free_account_limit` (3), `free_days` (30), `free_first_warning_day` (23), `free_last_warning_day` (29), `free_cleanup_mode` (dry_run), `count_sandbox_purchases` (false; sandbox test alımlarını ödeme saymak için true).

Silinen: ödemeyen hesabın planı, final mesajı, kendi güvenilir kişileri ve hesabın kendisi. Biri onu güvenilir kişi olarak kabul ettiyse hesap kalır, sadece kendi planı silinir. Açık bir ölüm bildirimi olan hesaplara dokunulmaz. Eski migration'lar tekrar çalıştırılırsa bu dosyayı en son tekrar çalıştır.

## Hoş geldin maili ve üyelik sertifikası (PR: afterstate-v7.12-welcome-certificate)

Ödeme tamamlanınca alıcıya bir kez "Welcome, founding member" maili gider (kurucu fiyattan sonra "Welcome to Afterstate"). Ekinde tek sayfalık PDF sertifika vardır: ad, üyelik tarihi, kabartmalı mühür ve Afterstate imzası. Numara ya da kod yoktur, üye sayısı belli olmaz. Mail `paddle-webhook` fonksiyonundan Resend ile gider, gönderen `hello@notify.afterstate.xyz`, yanıtlar `hello@afterstate.xyz` adresine düşer. Aynı ödeme için Paddle bildirimi tekrar gelse de mail ikinci kez gitmez (`purchases.welcome_sent_at`).

Birleştirdikten sonra (Vercel siteyi yayınlayınca, çünkü fonksiyon yazı tiplerini `https://afterstate.xyz/assets/fonts/` adresinden alır):

1. Supabase > SQL Editor > New query. `supabase/migrations/20261216170000_welcome_email.sql` dosyasının tamamını yapıştır, Run. Bugüne kadarki ödemeler "gönderildi" sayılır, onlara geriye dönük mail gitmez.
2. Supabase > Edge Functions > `paddle-webhook` > Code. `supabase/functions/paddle-webhook/index.ts` dosyasının yeni halini tamamen yapıştır, Deploy. Details sekmesinde "Verify JWT with legacy secret" kapalı kalmalı.
3. Secrets: `RESEND_API_KEY` ve `SITE_URL` zaten `notify` için girildi, Supabase secret'ları tüm fonksiyonlarda ortaktır. Edge Functions > Secrets ekranında ikisinin de listede olduğunu kontrol et, başka bir şey ekleme.
4. Dene: `https://afterstate.xyz/pricing?checkout=test` ile kendi hesabından sandbox ödemesi yap (kart `4242 4242 4242 4242`). Konu satırı "[Test] Welcome, founding member" olan mail, sertifika ekiyle kendi adresine gelmeli. Paddle > Notifications > View logs: 200. 500 "Saved, welcome email failed" görürsen Supabase > Edge Functions > paddle-webhook > Logs ekranındaki satırı bana gönder.

Notlar:
* Kurucu fiyat sonrası yeni bir Paddle fiyatı açılınca o fiyattan alanlar normal üye sertifikası alır. Kurucu fiyatın listesi kodda (canlı ve sandbox fiyat). Değiştirmek gerekirse Supabase secret `FOUNDING_PRICE_IDS` (virgülle ayrılmış fiyat id'leri).
* Sertifikadaki ad, Account sayfasındaki ad (full name). Boşsa ya da Latin dışı bir alfabeyle yazılmışsa sertifikada e-posta adresi yazar.

## Hediye ve aile planı (PR: afterstate-v7.17-gifts)

Bu PR, form yardımcısı PR'ının (afterstate-v7.16-form-helper) üstüne kurulu. Önce onu ve altındaki PR'ları birleştir, sonra bunu.

Ne değişti: `/gift` sayfasından biri, başkası için 49 USD'ye hediye plan alabilir (aynı kurucu fiyat). Aile planı 2 kişi 89 USD, 3 kişi 129 USD. Alan kişiye her kişi için bir kod ve bağlantı mail ile gelir, hesabında "My codes" (`/app/#/gifts`) altında da durur. Kodu alan kişi bağlantıyı açar, ücretsiz hesap açar ya da giriş yapar, "Use this code" der, tam planı ve kendi hoş geldin mailiyle sertifikasını alır. Kimseye bizden mail gitmez, kodları alan kişi kendisi gönderir.

Birleştirmeden önce Supabase:

1. Supabase > SQL Editor > New query: `supabase/migrations/20261216190000_gifts_family.sql` dosyasının tamamını yapıştır, Run. "Success" görmelisin. İki kez çalışsa da zarar vermez.
2. Supabase > Edge Functions > `paddle-webhook` > Code: bu daldaki `supabase/functions/paddle-webhook/index.ts` dosyasının tamamını yapıştır, Deploy. Details sekmesinde "Verify JWT with legacy secret" kapalı kalmalı (kod giriş yapan kişiyi kendisi kontrol eder).
3. Supabase > Edge Functions > `notify` > Code: bu daldaki `supabase/functions/notify/index.ts` tamamını yapıştır, Deploy. (Sadece bir cümle değişti: hediye kodu alan kişinin hesabının neden silinmediği.)

Aile planı fiyatları (17 Aralık'ta Paddle'da açıldı) bu PR'da hem `config.js` hem `paddle-webhook` içinde var. Bu yüzden 2. adım birleştirmeden önce yapılmalı: yoksa aile planı satın alan kişiye kod gitmez. Hediye ve aile planı birleştirince hemen satışa açılır.

Sandbox'ta dene:

1. `https://afterstate.xyz/gift?checkout=test` aç, kendi hesabınla giriş yap, "Who is it for" alanına bir isim, nota bir cümle yaz, "Buy a gift" ile kart `4242 4242 4242 4242` ile öde.
2. Ödeme bitince My codes sayfasına dönersin. Kod bir dakika içinde orada ve "[Test] Your Afterstate gift ... is ready" konulu mailde görünmeli.
3. Sandbox kodları normalde canlı sitede çalışmaz. Denemek için Supabase > SQL Editor: `update public.app_settings set count_sandbox_purchases = true where id = 1;` Run.
4. Gizli pencerede kodun bağlantısını aç, başka bir e-posta ile hesap aç, "Use this code" de. "Your plan is ready" görmeli, o adrese "[Test] Welcome, founding member" maili notla birlikte gelmeli.
5. Bitince mutlaka geri kapat: `update public.app_settings set count_sandbox_purchases = false where id = 1;` Run.

Bilinmesi gerekenler:

* Her kod bir kez, bir hesapta çalışır. Bir hesap en fazla bir kod kullanır. Zaten tam planı olan hesap kod kullanamaz, ekranda kodu başkasına saklaması söylenir.
* İade otomatik izlenmiyor. Hediye ya da aile planı iade edilirse kodları elle kapat: SQL Editor'da `update public.plan_codes set revoked_at = now() where transaction_id = 'txn_...';` Kullanılmış bir kod kapatılırsa o kişi ücretsiz plana düşer.
* Hediye ya da aile kodu alan kişinin hesabı, kendi planı ücretsiz olsa bile 30 gün sonra silinmez, sadece ücretsiz planı silinir (güvenilir kişiler gibi).
* Aile planı fiyatları kodda iki yerde: `assets/js/config.js` (`familyPrices`) ve `paddle-webhook` içindeki varsayılan liste. Canlı: 2 kişi `pri_01ma1svgha0y4bvh2gabyqag2t`, 3 kişi `pri_01ma1svs1ymy63h9q80ytf0qnr`. Sandbox: 2 kişi `pri_01ma1sq7gdh6e7dfq8scf5nn41`, 3 kişi `pri_01ma1sqfsk7a58qds17fvekavg`. Fiyat değişirse ikisi birlikte değişmeli. Supabase secret `FAMILY_PRICES` (`pri_x=2,pri_y=3,...`) verilirse koddaki listenin yerine geçer.
