# SOV — Privacy Policy

Effective: December 14, 2026 · Version 2.2

SOV ("Sovereign") is a free game launcher for Windows. This page explains what information Sovereign uses and what it connects to.

## In short
- **No ads, no usage tracking (telemetry).**
- Unless you use Social, the information Sovereign uses **stays on your computer** and no data about you reaches us.
- **Social (friends) is optional.** If you pick a name on the Social page, a SOV account is made on SOV's server (on Cloudflare) so friends can find you, chat and share clips. What it keeps is listed under "SOV's server" below. You can delete the account and everything on the server about you at any time: Social → your picture → Delete my account.
- Sovereign connects to the services listed below only to make a feature work.

## Read on your computer
- **Installed games:** install records and files of Steam, Epic Games, GOG, EA, Ubisoft Connect, Battle.net, Xbox, Riot, Roblox and Minecraft.
- **Profile card:** your Steam display name and avatar from Steam's local files, or your Windows user name if Steam is not installed. Only shown on screen.
- **Running programs:** to notice when a game you launched has closed. The list is not stored.
- **Screen and sound (Clips, off unless you turn it on):** while what you chose to record is on screen (a game launched from Sovereign, the whole screen always, or one app while it runs), the last seconds of your main screen and of your PC's sound are kept in a temporary folder that is overwritten as you play and deleted when recording stops. A clip is saved only when you press the clip key, into your clips folder (`Videos\SOV` unless you choose another). Clips are never uploaded.
- **Microphone (Clips by voice, off unless you turn it on):** while clips are recording, your default microphone is heard by a speech recognizer running on this computer, which only listens for the phrases you set. The microphone sound is not stored, not recorded into clips (unless you also turn on the setting below) and never leaves your computer. A mic sign shows in Sovereign's top bar while it listens.
- **Microphone in clips ("Record my microphone", off unless you turn it on):** while clips are recording, your default microphone is mixed into the clip sound, so it is in the temporary clip buffer and in the clips you save. Like all clips, it stays on your computer.
- **Minecraft:** Sovereign adds its profiles to the official Minecraft Launcher's `launcher_profiles.json`, taking a backup before its first change. Sovereign never reads or stores Microsoft or Minecraft account details, passwords or sign-in tokens. For offline play you can set one player name for all profiles; it is kept only on this PC, is not verified by anyone and is shown to servers you join.

## Stored on your computer
In the `%APPDATA%\Doki Launcher` folder:
- game list, your settings, cover-art cache
- your SteamGridDB API key, if you entered one
- your Minecraft profiles, their mods and mod history (for undo), and the worlds of servers you start
- Minecraft game files, libraries, assets and a Java runtime downloaded for offline play, and your global offline player name
- the Stockfish chess engine and its license, once you open Chess
- the playit.gg program and your playit agent key, once you link playit for a server
- the Terraria dedicated server and its worlds, once you set up a Terraria server
- the ffmpeg program and its license, once you turn on Clips, and the temporary clip buffer while recording
- the Vosk speech recognizer and its English model, once you turn on Clips by voice
- your SOV account file (`friends.json`: your id and sign-in token), once you pick a name on the Social page
- the Social page's theme and the nicknames you give friends
- a log file (`logs\sovereign.log`) of what the app did and any errors, for troubleshooting; it is never sent anywhere

SOV Wrapped's card is saved to `Pictures\SOV` only when you click "Save as image".

You can choose to delete this folder when uninstalling Sovereign.

## Services Sovereign connects to
Only when you use the related feature. Requests to these services are covered by their own privacy policies.

| Service | Used for | What is sent |
|---|---|---|
| Steam store and CDN | Cover art | Game name or ID |
| SteamGridDB (optional) | Cover art | Game name and your API key |
| Mojang / Minecraft (piston-meta, piston-data, launchermeta, libraries.minecraft.net, resources.download.minecraft.net) and maven.fabricmc.net | Version list, and for offline play the game files, libraries, sounds and textures (assets) and the Java runtime Minecraft needs, downloaded to this PC the first time you play a version offline | No personal information |
| Fabric, Forge, NeoForge | Mod loader and server installation | Requested Minecraft and loader version |
| Modrinth | Mod search, downloads and update checks | Search text, Minecraft version, loader, mod IDs and file hashes |
| Microsoft (winget) and minecraft.net | Installing the official Minecraft Launcher (only if you click Install) | Windows' own install request |
| GitHub (Dokiskos/sov releases) | Checking for and downloading Sovereign updates (can be turned off in Settings) | Sovereign's version in the request header |
| GitHub (official-stockfish/Stockfish releases) | Downloading the Stockfish chess engine the first time you open Chess | No personal information |
| GitHub (GyanD/codexffmpeg releases) | Downloading the ffmpeg program the first time you turn on Clips | No personal information |
| GitHub (alphacep/vosk-api releases) and alphacephei.com | Downloading the Vosk speech recognizer and its model the first time you turn on Clips by voice | No personal information; no microphone sound is ever sent |
| terraria.org | Downloading the official Terraria dedicated server the first time you set up a Terraria server | No personal information |
| Spotify (accounts.spotify.com, api.spotify.com) | Only if you connect Spotify on the Music page: sign-in, your playlists, liked songs, search, playing them, and, when you ask, adding or removing songs in your playlists or liked songs, listing your Spotify devices and controlling playback on them (play, pause, skip). If no Spotify device is running, SOV opens the Spotify app on this PC, or the Spotify web player (open.spotify.com) in your browser if the app is not installed | Your Spotify sign-in (a token kept on this PC, never your password), what you search, play, add or remove, and your device names and playback state; Spotify Premium is needed to play |
| SOV's server (Cloudflare) | Only if you pick a name on the Social page: your friends list, requests, your status and the game you're playing, direct and group messages, and clips you choose to share | Your chosen name, friend code, a sign-in token, online status, the status you pick (online, idle, do not disturb or invisible) and your custom status, whether you've been away from the PC for 10 minutes (shown as idle), the game you're playing and how long you play each game per week (shown to your friends on the weekly board), and the address of a server you host (so friends can join). You can turn off sharing your game or your servers; then they are not sent to friends or kept; your profile picture if you set one (friends only, checked for nudity on your PC before upload, hidden from a friend who reports it, removed only after several established friends do); your "about me" text and banner choice if you set them (friends only); badges friends see on your profile, worked out from your account age, number of friends, chess results and play time; your direct and group messages (with replies, edits and pins), reactions, chess games and game lobbies with friends (messages kept 180 days, lobbies 1 day); for voice calls, who is in a call and the connection setup the PCs exchange (deleted when you leave, at the latest after a day). Sound and screen sharing in a call go directly from PC to PC and never reach SOV's server, so the friends in a call see your IP address, and so do the public STUN servers (Cloudflare, Google) your PC asks to find its own address; shared clips (sent only to the friends you pick, deleted after 7 days). Deleting your account removes all of it at once. |
| download.microsoft.com | Downloading Microsoft XNA Framework 4.0 (only unpacked next to the Terraria server, never installed) the first time you set up a Terraria server | No personal information |
| e4mc | A public address for your world, so friends can join (when you open to LAN in the game) | The game traffic of players who join; anyone with the address can try to connect |
| playit.gg (and its GitHub releases) | Linking your free playit account, its program, and a stable public address for the servers you start | The link request and your playit agent key; the game traffic of players who join; anyone with the address can try to connect |
| Discord app on your computer (Rich Presence) | Showing on your Discord profile that you use Sovereign and which game you are playing (can be turned off in Settings) | The game's name and when it started, and where in it you are: the Minecraft server's address (never a bare IP address) or the Roblox experience; Discord shares this with people who can see your profile |
| Roblox (apis.roblox.com, games.roblox.com) | The name of the Roblox experience you joined, for your Discord status | The experience's place number |

As with any internet request, your IP address is visible to these services. Sovereign adds no personal information.

## Children
Friends is not meant for children under 13; a child under 13 should not make a SOV account. If you think one has, tell us and we will delete it.

## Changes
When what Sovereign keeps or sends changes, this policy is updated and the change is announced in Sovereign. For SOV accounts, you can ask what we keep about you, or ask us to correct or delete it, as Turkey's personal data protection law (KVKK No. 6698) and the GDPR allow; deleting your account in the app does the last one at once.

## Contact
Questions: https://github.com/Dokiskos/sov/issues

---

# SOV — Gizlilik Politikası (Türkçe)

Yürürlük tarihi: 14 Aralık 2026 · Sürüm 2.2

SOV ("Sovereign"), Windows için ücretsiz bir oyun başlatıcısıdır. Bu metin Sovereign'in hangi bilgileri kullandığını ve nereye bağlandığını anlatır.

## Kısaca
- **Reklam yok, kullanım takibi (telemetri) yok.**
- Sosyal'i kullanmadıkça Sovereign'in kullandığı bilgiler **senin bilgisayarında** kalır ve senin hakkında bize hiçbir veri gelmez.
- **Sosyal (arkadaşlar) isteğe bağlıdır.** Sosyal sayfasında bir ad seçersen, arkadaşların seni bulabilsin, sohbet edip klip paylaşabilesiniz diye SOV sunucusunda (Cloudflare üzerinde) bir SOV hesabı açılır. Neleri sakladığı aşağıda "SOV sunucusu" satırında yazar. Hesabını ve sunucudaki senin hakkındaki her şeyi istediğin an silebilirsin: Sosyal → profil fotoğrafın → Hesabımı sil.
- Sovereign, aşağıda listelenen servislere yalnızca bir özelliği çalıştırmak için bağlanır.

## Bilgisayarında okunan bilgiler
- **Kurulu oyunlar:** Steam, Epic Games, GOG, EA, Ubisoft Connect, Battle.net, Xbox, Riot, Roblox ve Minecraft'ın kurulum kayıtları ve dosyaları okunur.
- **Profil kartı:** Steam'in bilgisayarındaki dosyalarından kullanıcı adın ve avatarın. Steam yoksa Windows kullanıcı adın. Sadece ekranda gösterilir.
- **Çalışan programlar:** başlattığın oyunun ne zaman kapandığını anlamak için. Liste kaydedilmez.
- **Ekran ve ses (Klipler, sen açmadıkça kapalı):** kaydetmeyi seçtiğin şey ekrandayken (Sovereign'den başlattığın bir oyun, her zaman tüm ekran ya da çalıştığı sürece bir uygulama) ana ekranının ve bilgisayarının sesinin son saniyeleri, oynadıkça üzerine yazılan ve kayıt bitince silinen geçici bir klasörde tutulur. Klip yalnızca klip tuşuna bastığında klip klasörüne (başka birini seçmediysen `Videos\SOV`) kaydedilir. Klipler hiçbir yere yüklenmez.
- **Mikrofon (Sesle klip, sen açmadıkça kapalı):** klipler kaydedilirken varsayılan mikrofonun, bu bilgisayarda çalışan ve yalnızca belirlediğin ifadeleri dinleyen bir konuşma tanıyıcıya verilir. Mikrofon sesi saklanmaz, kliplere kaydedilmez (aşağıdaki ayarı da açmadıysan) ve bilgisayarından hiç çıkmaz. Dinlerken Sovereign'in üst çubuğunda bir mikrofon işareti görünür.
- **Kliplerde mikrofon ("Mikrofonumu da kaydet", sen açmadıkça kapalı):** klipler kaydedilirken varsayılan mikrofonunun sesi klip sesine karıştırılır; bu yüzden geçici klip arabelleğinde ve kaydettiğin kliplerde bulunur. Tüm klipler gibi bilgisayarında kalır.
- **Minecraft:** resmî Minecraft Launcher'ın `launcher_profiles.json` dosyasına Sovereign profilleri eklenir. İlk değişiklikten önce dosyanın bir yedeği alınır. Sovereign, Microsoft ya da Minecraft hesap bilgilerini, şifreleri veya giriş anahtarlarını okumaz ve saklamaz. Çevrimdışı oynamak için tüm profillerde geçerli tek bir oyuncu adı belirleyebilirsin; yalnızca bu bilgisayarda tutulur, kimse tarafından doğrulanmaz ve katıldığın sunuculara gösterilir.

## Bilgisayarına kaydedilenler
`%APPDATA%\Doki Launcher` klasöründe tutulurlar:
- oyun listesi, ayarların, kapak görselleri önbelleği
- girdiysen SteamGridDB API anahtarın
- Minecraft profillerin, modları ve mod geçmişi (geri alma için) ve açtığın sunucuların dünyaları
- Çevrimdışı oynamak için indirilen Minecraft oyun dosyaları, kütüphaneler, assets ve Java çalışma ortamı, ve genel çevrimdışı oyuncu adın
- Satranç'ı açtığında Stockfish satranç motoru ve lisansı
- sunucu için playit'i bağladığında playit.gg programı ve playit anahtarın
- Terraria sunucusu kurduğunda Terraria sunucu programı ve dünyaları
- Klipler'i açtığında ffmpeg programı ve lisansı; kayıt sürerken geçici klip arabelleği
- Sesle klip'i açtığında Vosk konuşma tanıyıcı ve İngilizce modeli
- Sosyal sayfasında ad seçtiysen SOV hesap dosyan (`friends.json`: kimliğin ve giriş anahtarın)
- Sosyal sayfasının teması ve arkadaşlarına verdiğin takma adlar
- sorun çözmek için uygulamanın ne yaptığını ve hataları yazan bir günlük dosyası (`logs\sovereign.log`); hiçbir yere gönderilmez

SOV Wrapped kartı yalnızca "Resim olarak kaydet"e tıklarsan `Resimler\SOV` klasörüne kaydedilir.

Sovereign'i kaldırırken bu klasörü silmeyi seçebilirsin.

## Bağlanılan servisler
Sovereign yalnızca ilgili özelliği kullandığında şu servislere bağlanır. Bu servislere giden istekler kendi gizlilik politikalarına tabidir.

| Servis | Ne için | Ne gönderilir |
|---|---|---|
| Steam mağazası ve CDN | Oyun kapakları | Oyun adı ya da kimliği |
| SteamGridDB (isteğe bağlı) | Oyun kapakları | Oyun adı ve senin API anahtarın |
| Mojang / Minecraft (piston-meta, piston-data, launchermeta, libraries.minecraft.net, resources.download.minecraft.net) ve maven.fabricmc.net | Sürüm listesi; çevrimdışı oynamak için oyun dosyaları, kütüphaneler, sesler ve dokular (assets) ve Minecraft'ın ihtiyaç duyduğu Java çalışma ortamı. Bir sürümü ilk kez çevrimdışı oynadığında bu bilgisayara indirilir | Hiçbir kişisel bilgi |
| Fabric, Forge, NeoForge | Mod yükleyicisi ve sunucu kurulumu | İstenen Minecraft ve yükleyici sürümü |
| Modrinth | Mod arama, indirme ve güncelleme kontrolü | Arama kelimen, Minecraft sürümü, yükleyici, mod kimlikleri ve dosya özetleri |
| Microsoft (winget) ve minecraft.net | Resmî Minecraft Launcher kurulumu (sadece sen "Kur"a basarsan) | Windows'un kendi kurulum isteği |
| GitHub (Dokiskos/sov sürümleri) | Sovereign güncellemelerini kontrol etme ve indirme (Ayarlar'dan kapatılabilir) | İstek başlığında Sovereign'in sürümü |
| GitHub (official-stockfish/Stockfish sürümleri) | Satranç'ı ilk açtığında Stockfish satranç motorunu indirme | Hiçbir kişisel bilgi |
| GitHub (GyanD/codexffmpeg sürümleri) | Klipler'i ilk açtığında ffmpeg programını indirme | Hiçbir kişisel bilgi |
| GitHub (alphacep/vosk-api sürümleri) ve alphacephei.com | Sesle klip'i ilk açtığında Vosk konuşma tanıyıcıyı ve modelini indirme | Hiçbir kişisel bilgi; mikrofon sesi asla gönderilmez |
| terraria.org | Terraria sunucusunu ilk kurduğunda resmi Terraria sunucu programını indirme | Hiçbir kişisel bilgi |
| Spotify (accounts.spotify.com, api.spotify.com) | Yalnızca Müzik sayfasında Spotify'ı bağlarsan: giriş, çalma listelerin, beğendiklerin, arama, çalma ve sen istediğinde çalma listelerine ya da beğendiklerine şarkı ekleme veya çıkarma, Spotify cihazlarını listeleme ve onlarda çalmayı denetleme (çal, duraklat, atla). Çalışan bir Spotify cihazı yoksa SOV bu bilgisayarda Spotify uygulamasını, uygulama kurulu değilse tarayıcında Spotify web oynatıcısını (open.spotify.com) açar | Spotify girişin (bu bilgisayarda saklanan bir anahtar, asla şifren değil), aradıkların, çaldıkların, eklediklerin veya çıkardıkların, cihaz adların ve çalma durumun; çalmak için Spotify Premium gerekir |
| SOV sunucusu (Cloudflare) | Yalnızca Sosyal sayfasında bir ad seçersen: arkadaş listen, istekler, durumun ve oynadığın oyun, direkt ve grup mesajları ve paylaşmayı seçtiğin klipler | Seçtiğin ad, arkadaş kodu, bir giriş anahtarı, çevrimiçi durumu, seçtiğin durum (çevrimiçi, boşta, rahatsız etmeyin ya da görünmez) ve özel durumun, 10 dakikadır bilgisayardan uzakta olup olmadığın (boşta olarak gösterilir), oynadığın oyun ve her oyunu haftada ne kadar oynadığın (haftalık listede arkadaşlarına gösterilir), açtığın sunucunun adresi (arkadaşların katılabilsin diye). Oyununu ya da sunucularını paylaşmayı kapatabilirsin; o zaman arkadaşlarına gönderilmez ve saklanmaz; koyarsan profil fotoğrafın (yalnızca arkadaşlar görür, yüklemeden önce bilgisayarında çıplaklık için kontrol edilir, şikâyet eden arkadaşa artık gösterilmez, ancak birkaç eski arkadaş şikâyet ederse kaldırılır); yazarsan "hakkımda" metnin ve seçtiğin banner (yalnızca arkadaşlar görür); hesap yaşından, arkadaş sayından, satranç sonuçlarından ve oyun sürenden hesaplanıp profilinde arkadaşlarına gösterilen rozetler; direkt ve grup mesajların (yanıtlar, düzenlemeler ve sabitlemelerle), tepkilerin, arkadaşlarınla satranç oyunların ve oyun lobilerin (mesajlar 180 gün, lobiler 1 gün saklanır); sesli aramalarda kimin aramada olduğu ve bilgisayarların bağlanmak için alıp verdiği kurulum bilgisi (aramadan çıkınca, en geç bir gün sonra silinir). Aramadaki ses ve ekran paylaşımı doğrudan bilgisayardan bilgisayara gider, SOV'un sunucusuna hiç ulaşmaz; bu yüzden aramadaki arkadaşların IP adresini görür, bilgisayarının kendi adresini öğrenmek için sorduğu herkese açık STUN sunucuları (Cloudflare, Google) da görür; paylaşılan klipler (yalnızca seçtiğin arkadaşlara gider, 7 gün sonra silinir). Hesabını silmek hepsini birden kaldırır. |
| download.microsoft.com | Terraria sunucusunu ilk kurduğunda Microsoft XNA Framework 4.0'ı indirme (yalnızca sunucunun yanına açılır, sisteme kurulmaz) | Hiçbir kişisel bilgi |
| e4mc | Arkadaşlarının girebilmesi için dünyana herkese açık bir adres (oyunda LAN'a açtığında) | Bağlanan oyuncuların oyun trafiği; adresi bilen herkes bağlanmayı deneyebilir |
| playit.gg (ve GitHub'daki sürümleri) | Ücretsiz playit hesabını bağlama, programı ve başlattığın sunucular için sabit, herkese açık bir adres | Bağlama isteği ve playit anahtarın; bağlanan oyuncuların oyun trafiği; adresi bilen herkes bağlanmayı deneyebilir |
| Bilgisayarındaki Discord uygulaması (Rich Presence) | Discord profilinde Sovereign'i kullandığını ve hangi oyunu oynadığını göstermek (Ayarlar'dan kapatılabilir) | Oyunun adı, başlama zamanı ve oyunda nerede olduğun: Minecraft sunucusunun adresi (çıplak IP adresi asla) ya da Roblox deneyimi. Discord bunu profilini görebilen kişilere gösterir |
| Roblox (apis.roblox.com, games.roblox.com) | Discord durumun için girdiğin Roblox deneyiminin adı | Deneyimin yer numarası |

Bu isteklerde, internetin doğası gereği IP adresin ilgili servise görünür. Sovereign ayrıca hiçbir kişisel bilgi eklemez.

## Çocuklar
Arkadaşlar 13 yaşından küçükler için değildir; 13 yaşından küçük biri SOV hesabı açmamalıdır. Açıldığını düşünüyorsan bize bildir, sileriz.

## Değişiklikler
Sovereign'in sakladığı ya da gönderdiği şeyler değiştiğinde bu politika güncellenir ve değişiklik Sovereign'de duyurulur. SOV hesapları için, **6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK)** ve GDPR'ın tanıdığı haklarla senin hakkında ne sakladığımızı sorabilir, düzeltilmesini ya da silinmesini isteyebilirsin; uygulamada hesabını silmek sonuncusunu hemen yapar.

## İletişim
Soruların için: https://github.com/Dokiskos/sov/issues
