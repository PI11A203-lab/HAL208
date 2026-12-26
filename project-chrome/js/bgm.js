const music = document.getElementById("bgm");
const volume = document.getElementById("bgmVolume");
const level = document.getElementById("bgmLevel");
const key = "hal208.bgmVolume";
let previous = 20;
let timer;
const notice = document.getElementById("bgmNotice");

try {
  const saved = localStorage.getItem(key);
  const last = Number(localStorage.getItem(key + ".last"));
  if (Number.isInteger(last) && last > 0 && last <= 100) previous = last;
  if (saved !== null && /^([0-9]{1,2}|100)$/.test(saved)) volume.value = saved;
} catch {
  // ストレージが無効でも音量調整は利用できる。
}

function play() {
  if (!music.volume || !music.paused || music.error) return;
  music.play().catch(error => {
    // 自動再生が制限された場合は次の実操作で再試行する。
    if (error.name !== "NotAllowedError" && error.name !== "AbortError") {
      console.warn("BGMを再生できませんでした", error);
    }
  });
}

function applyVolume() {
  music.volume = Number(volume.value) / 100;
  level.value = volume.value + "%";
  if (music.volume === 0) music.pause();
  else play();
}

function saveVolume() {
  applyVolume();
  if (music.volume) previous = Number(volume.value);
  try {
    localStorage.setItem(key, volume.value);
    localStorage.setItem(key + ".last", String(previous));
  } catch {
    // このページ内だけで設定を保持する。
  }
}
volume.addEventListener("input", saveVolume);
document.addEventListener("keydown", event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing ||
      event.target.isContentEditable || event.target.closest?.("input, select, textarea, [role=tab]")) return;
  const current = Number(volume.value);
  switch (event.key) {
    case "ArrowUp": volume.value = Math.min(100, current + 5); break;
    case "ArrowDown": volume.value = Math.max(0, current - 5); break;
    case "ArrowLeft": volume.value = 0; break;
    case "ArrowRight": volume.value = current || previous; break;
    default: return;
  }
  event.preventDefault();
  saveVolume();
  notice.textContent = music.volume ? "BGM " + level.value : "BGM MUTE";
  notice.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { notice.hidden = true; }, 1500);
}, true);
for (const event of ["click", "keydown", "touchend"]) {
  document.addEventListener(event, play, true);
}
applyVolume();
