// ---------- Smart download: detect OS (and Mac chip) to recommend a file ----------
(function () {
  const REL = 'https://github.com/meko568/purevox/releases/latest/download/';

  function detectAppleSilicon() {
    // Apple Silicon Macs expose an "Apple M#" / "Apple GPU" WebGL renderer string;
    // Intel Macs report an Intel/AMD/Nvidia string instead. Best-effort, not 100%,
    // but the full list below covers anyone this guesses wrong for.
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      const dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
      if (renderer && /Apple (M\d|GPU)/i.test(renderer)) return true;
    } catch (e) {}
    return false;
  }

  function detect() {
    const ua = navigator.userAgent || '';
    const platform = navigator.platform || '';

    if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
      const isAppleSilicon = detectAppleSilicon();
      return {
        label: 'Recommended for macOS' + (isAppleSilicon ? ' (Apple Silicon)' : ' (Intel)'),
        file: isAppleSilicon ? 'PureVox_aarch64.dmg' : 'PureVox_x64.dmg',
        sub: isAppleSilicon ? 'For M1/M2/M3/M4 Macs' : 'For Intel Macs',
      };
    }
    if (/Win/i.test(platform) || /Windows/i.test(ua)) {
      return {
        label: 'Recommended for Windows',
        file: 'PureVox_x64-setup.exe',
        sub: '64-bit installer',
      };
    }
    if (/Linux/i.test(platform) || /Linux/i.test(ua)) {
      return {
        label: 'Recommended for Linux',
        file: 'PureVox_amd64.AppImage',
        sub: 'Runs on most distros, no install needed',
      };
    }
    return null;
  }

  function applySmartDownload() {
    const box = document.getElementById('smart-download');
    if (!box) return;
    const labelEl = document.getElementById('sd-label');
    const fileEl = document.getElementById('sd-file');
    const subEl = document.getElementById('sd-sub');
    const btnEl = document.getElementById('sd-btn');

    const result = detect();
    if (!result) {
      box.style.display = 'none';
      return;
    }
    labelEl.textContent = result.label;
    fileEl.textContent = result.file;
    subEl.textContent = result.sub;
    btnEl.href = REL + result.file;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applySmartDownload);
  } else {
    applySmartDownload();
  }
})();

// ---------- Low-RAM warning: nudge toward CLI on weak devices ----------
(function () {
  function checkRam() {
    // navigator.deviceMemory is Chrome/Edge/Android only (rounded, capped at 8).
    // Unsupported browsers (Safari/Firefox) just won't see this warning.
    const ram = navigator.deviceMemory;
    if (typeof ram !== 'number') return;
    if (ram < 8) {
      const box = document.getElementById('ram-warning');
      if (box) box.style.display = 'flex';
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkRam);
  } else {
    checkRam();
  }
})();

// ---------- Mobile detection: swap desktop download grid for Colab notebook ----------
(function () {
  function isMobile() {
    const ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod|Mobi/i.test(ua)) return true;
    // iPadOS 13+ reports as Mac but has touch support
    if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return true;
    return false;
  }

  function applyMobileView() {
    if (!isMobile()) return;
    const smart = document.getElementById('smart-download');
    const all = document.getElementById('all-downloads');
    const colab = document.getElementById('mobile-colab');
    const ramWarn = document.getElementById('ram-warning');
    if (smart) smart.style.display = 'none';
    if (all) all.style.display = 'none';
    if (ramWarn) ramWarn.style.display = 'none'; // desktop RAM advice is irrelevant on mobile
    if (colab) colab.style.display = 'block';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyMobileView);
  } else {
    applyMobileView();
  }
})();

// ---------- CLI script: force download instead of opening raw text in the tab ----------
// raw.githubusercontent.com serves the file as text/plain, so a plain <a> just
// displays it. Fetch it ourselves and save it as a Blob instead.
(function () {
  const btn = document.getElementById('cli-download-btn');
  if (!btn) return;

  btn.addEventListener('click', async function (e) {
    e.preventDefault();
    const url = btn.getAttribute('href');
    const originalText = btn.textContent;
    btn.textContent = 'Downloading…';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const blob = new Blob([text], { type: 'application/octet-stream' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'purevox';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      // Network hiccup or CORS block — fall back to opening it directly
      window.open(url, '_blank', 'noopener');
    } finally {
      btn.textContent = originalText;
    }
  });
})();
