/** UI language. English is the source text; Turkish comes from the table below, keyed by the
 * English text. A missing entry simply shows the English. */
export type Lang = "en" | "tr";

const KEY = "sovereign-lang";

export const LANG: Lang = (() => {
  try {
    return localStorage.getItem(KEY) === "tr" ? "tr" : "en";
  } catch {
    return "en";
  }
})();

/** Saves the choice and reloads the page so every text is drawn in the new language. */
export function setLang(l: Lang) {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    return; // storage blocked: the language cannot be kept, so do not reload into the old one
  }
  location.reload();
}

/** `en` in the current language; `{name}` placeholders are filled from `vars`. */
export function t(en: string, vars?: Record<string, string | number>): string {
  let s = LANG === "tr" ? (TR[en] ?? en) : en;
  for (const [k, v] of Object.entries(vars ?? {})) s = s.split(`{${k}}`).join(String(v));
  return s;
}

const TR: Record<string, string> = {
  // rail and top bar
  Library: "Kütüphane",
  "FPS Profiles": "FPS Profilleri",
  FPS: "FPS",
  "Smoothness (Frame Generation)": "Akıcılık (Kare Üretimi)",
  Smooth: "Akıcılık",
  Profiles: "Profiller",
  Friends: "Arkadaşlar",
  Settings: "Ayarlar",
  "{label} (coming soon)": "{label} (yakında)",
  Games: "Oyunlar",
  Mode: "Mod",
  "Search games": "Oyun ara",
  Minimize: "Küçült",
  Maximize: "Büyüt",
  Close: "Kapat",
  Online: "Çevrimiçi",
  // library
  All: "Tümü",
  Other: "Diğer",
  Source: "Kaynak",
  Sort: "Sıralama",
  "Recently played": "Son oynanan",
  "Most played": "En çok oynanan",
  "Scanning for games…": "Oyunlar taranıyor…",
  "No games found": "Oyun bulunamadı",
  "Add game": "Oyun ekle",
  "No matching games.": "Eşleşen oyun yok.",
  Favorite: "Favori",
  // game screen
  PLAY: "OYNA",
  "LAUNCHING…": "BAŞLATILIYOR…",
  "Game running": "Oyun açık",
  "More options": "Diğer seçenekler",
  "Open folder": "Klasörü aç",
  "Change background": "Arka planı değiştir",
  "Change logo": "Logoyu değiştir",
  "Reset background": "Arka planı sıfırla",
  "Reset logo": "Logoyu sıfırla",
  "Add to favorites": "Favorilere ekle",
  "Remove from favorites": "Favorilerden çıkar",
  "Hide from library": "Kütüphaneden gizle",
  "{time} played": "{time} oynandı",
  "Last played {when}": "Son oynama: {when}",
  "{h} h {m} min": "{h} sa {m} dk",
  "{h} h": "{h} sa",
  "{m} min": "{m} dk",
  "under a minute": "1 dakikadan az",
  today: "bugün",
  yesterday: "dün",
  "{n} days ago": "{n} gün önce",
  never: "hiç",
  // notifications
  "{name} added to your library": "{name} kütüphanene eklendi",
  "Scan complete · {n} games": "Tarama bitti · {n} oyun",
  "Scan complete · 1 game": "Tarama bitti · 1 oyun",
  "{name} hidden. Settings › Library shows it again.": "{name} gizlendi. Ayarlar › Kütüphane'den geri açabilirsin.",
  // settings
  Appearance: "Görünüm",
  Language: "Dil",
  "While playing": "Oyun sırasında",
  "Hide Sovereign Client when a game starts": "Oyun başlayınca Sovereign Client'ı gizle",
  "Reopen Sovereign Client when the game closes": "Oyun kapanınca Sovereign Client'ı yeniden aç",
  "Show the game on Discord": "Oyunu Discord'da göster",
  Startup: "Başlangıç",
  "Start with Windows": "Windows ile başlat",
  "Keep running in the tray when closed": "Kapatınca sistem tepsisinde çalışmaya devam et",
  Updates: "Güncellemeler",
  "Version {v}": "Sürüm {v}",
  "Check automatically": "Otomatik kontrol et",
  "Check now": "Şimdi kontrol et",
  "Add game (.exe)": "Oyun ekle (.exe)",
  "Scanning…": "Taranıyor…",
  Rescan: "Yeniden tara",
  "Hidden games": "Gizlenen oyunlar",
  Show: "Göster",
  About: "Hakkında",
  Terms: "Kullanım Şartları",
  Privacy: "Gizlilik",
  "Open log folder": "Günlük klasörünü aç",
  // updates
  "Checking…": "Kontrol ediliyor…",
  "You're up to date": "Güncelsin",
  "Downloading {v}…": "{v} indiriliyor…",
  "Update ready": "Güncelleme hazır",
  "Update failed": "Güncelleme başarısız",
  "Sovereign Client {v} is ready": "Sovereign Client {v} hazır",
  "Restart to update": "Güncellemek için yeniden başlat",
  Later: "Sonra",
  // FPS profiles
  Game: "Oyun",
  "High performance power plan": "Yüksek performans güç planı",
  "CPU priority": "İşlemci önceliği",
  Normal: "Normal",
  "Above normal": "Normalin üstü",
  High: "Yüksek",
  "Disable fullscreen optimizations": "Tam ekran iyileştirmelerini kapat",
  "Takes effect from the second launch.": "İkinci açılıştan itibaren etkili olur.",
  "RAM saver: freeze the apps below while playing": "RAM tasarrufu: oyun sırasında aşağıdaki uygulamaları dondur",
  "Apps to freeze": "Dondurulacak uygulamalar",
  "App to freeze": "Dondurulacak uygulama",
  Add: "Ekle",
  Remove: "Kaldır",
  // minecraft
  "The official Minecraft Launcher will open; press Play there": "Resmî Minecraft Launcher açılacak; oradan Oyna'ya bas",
  "Minecraft Launcher was installed but could not be found; try restarting Sovereign Client":
    "Minecraft Launcher kuruldu ama bulunamadı; Sovereign Client'ı yeniden başlatmayı dene",
  'Delete the "{name}" profile and all its files (including worlds)? This cannot be undone.':
    '"{name}" profili ve bütün dosyaları (dünyalar dahil) silinsin mi? Bu geri alınamaz.',
  "Profile deleted": "Profil silindi",
  "Last change undone": "Son değişiklik geri alındı",
  "Mod disabled": "Mod kapatıldı",
  "No profiles yet": "Henüz profil yok",
  "+ New profile": "+ Yeni profil",
  Mods: "Modlar",
  "Launcher installed. Sign in with your Microsoft account the first time it opens.":
    "Launcher kuruldu. İlk açılışta Microsoft hesabınla giriş yap.",
  "Minecraft Launcher is not installed": "Minecraft Launcher kurulu değil",
  "Sovereign Client can install Microsoft's official, free Minecraft Launcher for you. By installing it you accept the Microsoft license terms for the Minecraft Launcher.":
    "Sovereign Client, Microsoft'un resmî ve ücretsiz Minecraft Launcher'ını senin için kurabilir. Kurarak Minecraft Launcher için Microsoft lisans koşullarını kabul etmiş olursun.",
  "Installing Minecraft Launcher…": "Minecraft Launcher kuruluyor…",
  Cancel: "İptal",
  Install: "Kur",
  "The game crashed": "Oyun çöktü",
  "Undo last change": "Son değişikliği geri al",
  "Resource packs": "Kaynak paketleri",
  Shaders: "Shader'lar",
  Content: "İçerik",
  "Close the game to change mods.": "Modları değiştirmek için oyunu kapat.",
  "Remove {name}": "{name} kaldır",
  "Installed mods · {n}": "Kurulu modlar · {n}",
  "Installed {label} · {n}": "Kurulu {label} · {n}",
  "Search {label}": "{label} ara",
  "Search {label} on Modrinth": "Modrinth'te {label} ara",
  "{n} downloads": "{n} indirme",
  Installed: "Kurulu",
  "Adding…": "Ekleniyor…",
  "Load more": "Daha fazla",
  "coming soon": "yakında",
  untested: "denenmedi",
  "New profile": "Yeni profil",
  Custom: "Özel",
  "From file": "Dosyadan",
  "From scratch": "Sıfırdan",
  "No verified versions": "Doğrulanmış sürüm yok",
  "Untested versions": "Denenmemiş sürümler",
  "These versions haven't been tried with a real launch yet; the game may not start or may crash.":
    "Bu sürümler henüz gerçek bir açılışla denenmedi; oyun açılmayabilir ya da çökebilir.",
  "Optional mods": "İsteğe bağlı modlar",
  "Search modpacks": "Mod paketi ara",
  "No CurseForge instances found": "CurseForge instance'ı bulunamadı",
  "Choose file": "Dosya seç",
  "No file chosen": "Dosya seçilmedi",
  Name: "Ad",
  Loader: "Yükleyici",
  "Loader version": "Yükleyici sürümü",
  "Next →": "İleri →",
  "← Back": "← Geri",
  "Creating…": "Oluşturuluyor…",
  Create: "Oluştur",
  "My profiles": "Profillerim",
  "{n} mods": "{n} mod",
  "1 mod": "1 mod",
  "Installing {name}": "{name} kuruluyor",
  Retry: "Tekrar dene",
  "Settings saved": "Ayarlar kaydedildi",
  "RAM: automatic": "RAM: otomatik",
  Resolution: "Çözünürlük",
  Width: "Genişlik",
  Height: "Yükseklik",
  Advanced: "Gelişmiş",
  "Extra JVM arguments": "Ek JVM argümanları",
  Save: "Kaydet",
  Image: "Resim",
  "Choose image": "Resim seç",
  "Reset to default": "Varsayılana dön",
  "Delete profile": "Profili sil",
  "Installing… {p}%": "Kuruluyor… %{p}",
  Delete: "Sil",
  "Last played: {when}": "Son oynama: {when}",
};
