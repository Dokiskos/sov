# Sovereign Client

Sovereign Client, bilgisayardaki oyunları tek yerde toplayan bir oyun kütüphanesidir (Tauri 2 + React). **Aşama 1a: kütüphane** — Steam, Epic, GOG, Riot ve Minecraft oyunlarını otomatik tarar, elle `.exe` eklemeye izin verir ve OYNA ile başlatır.

## Gereksinimler

- Windows 10/11
- WebView2 çalışma zamanı (Windows 11'de hazır gelir; kurulum paketi eksikse kendisi yükler)

## Kurulum

`Sovereign Client_0.1.0_x64-setup.exe` dosyasını çalıştırın ve yönergeleri izleyin.

## SteamGridDB anahtarı

Steam dışı oyunların (Epic, Riot, Minecraft vb.) görselleri SteamGridDB'den gelir.

1. steamgriddb.com adresinde giriş yapın.
2. Profil → Preferences → API bölümünden anahtarı kopyalayın.
3. Sovereign Client'ta **Ayarlar** sayfasına yapıştırın ve kütüphaneyi yeniden tarayın.

Anahtar yoksa kartlar yedek görünümle gösterilir.

## Geliştirme

Ön koşullar: Rust, Node.js LTS, Visual Studio C++ Build Tools.

```
cd app
npm install
npm run tauri dev
```

Testler:

```
cargo test --workspace      # aurum/ klasöründen
npx vitest run              # aurum/app klasöründen
```

Not: Depo yolu MSVC bağlayıcısı için çok uzun olabilir; tüm cargo/tauri komutlarından önce hedef klasörü kısa bir yola alın: Git Bash için `export CARGO_TARGET_DIR=C:/t/aurum`, PowerShell için `$env:CARGO_TARGET_DIR="C:/t/aurum"`. Kurulum paketi (`npm run tauri build`) bu durumda `C:/t/aurum/release/bundle/nsis/` altında oluşur; değişken ayarlı değilse `app/src-tauri/target/release/bundle/nsis/` altında.

## Veri konumu

Kütüphane, ayarlar ve görsel önbelleği `%APPDATA%\Doki Launcher` altında tutulur.
