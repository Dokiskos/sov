# Doki Launcher yol haritası

Son güncelleme: 4 Aralık 2026.

## Bitenler

1. Kütüphane: oyunları bulma, kapaklar, OYNA
2. Doki Launcher adı ve görünümü
3. Ek platformlar (Roblox, Ubisoft, EA, Battle.net, Xbox), oyun sırasında tepsiye gizlenme
4. 0.2.1 düzeltmeleri ve Epic ile diğer oyunların kapakları
5. Özel kurulum ekranı

## Şu an

6. **Minecraft, 1. aşama:** Doki Client, Modrinth, Özel profiller ("Sıfırdan" ve `.mrpack`), resmî launcher üzerinden başlatma.
   - Tasarım: `docs/superpowers/specs/2026-12-04-minecraft-launcher-design.md`
   - Plan: `docs/superpowers/plans/2026-12-04-minecraft-asama-1.md`

## Sıradakiler

7. **Kendi kendini güncelleme.** Tauri updater ile, sürümler GitHub'dan dağıtılır. 1.3 sürümünden sonra gelmesi iyi olur.
8. **Discord Rich Presence.** Discord profilinde "Doki Launcher" etkinliği, Doki'nin kendi logosu ve oynanan oyunun adı/ikonu ile (örneğin "Minecraft 1.21.1 · Doki Client"). Discord Developer Portal'da ücretsiz bir uygulama kaydı ve ikon yüklemesi gerekiyor (kullanıcının hesabıyla).
9. **FPS Profilleri'ni bitirmek.** Motor hazır, uygulamaya bağlamak ve arayüzünü yapmak kaldı.
10. **Oyun süresi ve "son oynananlar".**
11. **Kütüphane düzeni:** favoriler, oyun gizleme, sıralama (A-Z, son oynanan, süre).
12. **Windows ile başlama ve kapatınca tepsiye gitme** (ayar olarak).
13. **Doki'nin kendi hata günlüğü dosyası.**
14. **Gamepad ile gezinme.**
15. **Minecraft, 2. aşama:** CurseForge (anahtar onayı bekleniyor), Doki'nin kendi Microsoft girişi (Azure kaydı ve Mojang başvurusu gerekiyor), Rust profili (Horizon, playhorizon.dev).
16. **Akıcılık motoru:** kare üretme (×2), FSR/NIS büyütme. **Otomatik mod (varsayılan):** gerçek FPS monitörün yenileme hızının altına düşünce kare üretme açılır, üstüne çıkınca kapanır (titreşmesin diye arada bir pay bırakılır). Oyun başına "her zaman açık / her zaman kapalı / otomatik" seçimi ve PvP için düşük gecikmeli tahmin modu.
17. **Sosyal kısım:** sunucular, grup sohbeti, ses odaları, satranç (1+1, 5 dk, süresiz; ayrıca kolay / orta / zor botlara karşı oynama, internetsiz de çalışır; motor Stockfish, ayrı program olarak ve lisansıyla birlikte; hamle değerlendirmesi: arkadaşa karşı oyunda oyun sırasında hiçbir motor bilgisi gösterilmez (hile olur), işaretler yalnızca oyun bitince "oyun özeti"nde çıkar; bota karşı oyunda oyun sırasında da varsayılan olarak açık (ayarlardan kapatılabilir). İşaretler hamlelere "parlak, en iyi, iyi, hata, büyük hata" gibi işaretler, kendi ikonlarımızla). Fotoğraf ve video paylaşımı sonraya.

18. **Doki asistanı (yerel yapay zeka):** Doki'nin içinde sohbet asistanı. Açık lisanslı (tercihen Apache-2.0) küçük bir model, tamamen bilgisayarda ve internetsiz çalışır (llama.cpp). Yalnızca yazışırken belleğe yüklenir (~4-5 GB), birkaç dakika boşta kalınca bellekten tamamen çıkar; oyun açıkken hiç yüklenmez. Model dosyası ilk kullanımda bir kez indirilir (~4-5 GB disk). Kendi adı ve kişiliği olur (kullanıcı ayarlardan değiştirebilir). Samimi konuşur: argo ve küfür serbest (ayardan kapatılabilir); gruplara yönelik nefret söylemi ve tehlikeli içerik yok. Türkçesi güçlü bir model seçilir. Kullanım sınırı ve ücreti yok; sohbet hafızası modelin bağlam penceresiyle sınırlı (uzun sohbetlerde eski kısımlar özetlenir).

19. **Spotify:** Doki içinden Spotify hesabıyla giriş (resmî Web API, OAuth PKCE). Çalma listelerini görme, şarkı arama, listeye şarkı ekleme/çıkarma; bilgisayardaki Spotify uygulamasını kumanda etme (oynat/durdur/sonraki, Premium gerekir). Sesin Doki'nin içinden çalınması (Web Playback SDK) WebView2'de DRM nedeniyle büyük ihtimalle çalışmaz, denenecek. Spotify Developer Dashboard'da ücretsiz uygulama kaydı gerekir; geliştirme modunda kullanıcılar e-postayla tek tek eklenir (arkadaş grubu için yeterli).

20. **Kullanım koşulları ve gizlilik politikası:** sade Türkçe (ve İngilizce) metinler, GitHub sayfasında yayınlanır, Doki'nin Ayarlar ve kurulum ekranından bağlantı verilir. Hesap ve sohbet gelince KVKK'ya göre genişletilir.
21. **Doki hesabı:** e-postayla hesap açma (doğrulama e-postası, şifre sıfırlama) ya da Discord/Microsoft ile giriş. Sosyal kısımla (sunucu, sohbet, arkadaşlar, kozmetikler) birlikte yapılır, çünkü sunucu gerektiriyor.

## Şimdilik yok

- Kod imzalama (ücretli).
- Satranç koçu (Doki'yi bir satranç uygulamasına çevirir; oyun özetindeki "burada şu oynanabilirdi" önerisi yeterli).
- Reklam (5-10 kullanıcıyla kazandırmıyor; ileride herkese açılırsa yeniden düşünülür).
