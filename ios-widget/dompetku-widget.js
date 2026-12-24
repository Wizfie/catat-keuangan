// DompetKu — iOS Home Screen Widget (Scriptable App, Gratis di App Store)
// Fitur: Monitor Pengeluaran Minggu Ini (Sen-Min) + 7-Day Mini Bar + Tombol Catat Cepat
//
// Cara Pasang di iPhone:
// 1. Install app gratis "Scriptable" di App Store.
// 2. Buat Script baru -> paste seluruh kode ini -> isi APP_URL, WIDGET_API_URL, dan WIDGET_TOKEN.
// 3. Di Home Screen iPhone, tekan lama -> tombol (+) -> pilih Scriptable (ukuran Small atau Medium).
// 4. Tap widget -> pilih script "DompetKu". (Tanpa redirect browser; atur "When Interacting" sesuai kebutuhan.)

const CONFIG = {
  // URL deploy DompetKu Anda
  APP_URL: "https://wallet.wizion.id",
  // URL Edge Function widget-summary Supabase Anda
  WIDGET_API_URL:
    "https://rccsslajopljcyaxrtor.supabase.co/functions/v1/widget-summary",
  // Ganti dengan WIDGET_TOKEN yang Anda pasang di Supabase Edge Functions Secrets
  WIDGET_TOKEN: "GANTI_DENGAN_WIDGET_TOKEN_ANDA",
};

const CACHE_FILE = "dompetku_ios_widget_cache.json";

function formatIDR(num) {
  const n = Math.round(Number(num) || 0);
  return "Rp " + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function formatCompact(num) {
  const n = Math.abs(Number(num) || 0);
  if (n >= 1_000_000)
    return "Rp " + (n / 1_000_000).toFixed(1).replace(".", ",") + " jt";
  if (n >= 1_000) return "Rp " + Math.round(n / 1_000) + " rb";
  return "Rp " + Math.round(n);
}

function formatBarValue(num) {
  const n = Math.abs(Number(num) || 0);
  if (n === 0) return "";
  if (n >= 1_000_000)
    return (n / 1_000_000).toFixed(1).replace(".0", "") + "jt";
  if (n >= 1_000) return Math.round(n / 1_000) + "k";
  return String(Math.round(n));
}

function formatTimeHHMM(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function emptyWeekData() {
  const days = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
  return {
    thisWeekTotal: 0,
    lastWeekTotal: 0,
    deltaPercent: null,
    txCount: 0,
    updatedAt: null,
    daily: days.map((day) => ({ day, amount: 0, isToday: false })),
  };
}

async function loadData() {
  const fm = FileManager.local();
  const path = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

  const tokenMissing =
    !CONFIG.WIDGET_TOKEN || CONFIG.WIDGET_TOKEN.includes("GANTI_DENGAN");
  const urlInvalid =
    !CONFIG.WIDGET_API_URL || CONFIG.WIDGET_API_URL.includes("PROJECT_REF");

  if (tokenMissing || urlInvalid) {
    return {
      data: emptyWeekData(),
      offline: true,
      errorLabel: tokenMissing ? "Token belum diisi" : "URL belum diisi",
    };
  }

  let errorLabel = null;
  try {
    const req = new Request(CONFIG.WIDGET_API_URL);
    req.headers = { "x-widget-token": CONFIG.WIDGET_TOKEN };
    req.timeoutInterval = 10;
    const raw = await req.loadString();
    const status = req.response ? req.response.statusCode : 0;

    if (status === 200) {
      const json = JSON.parse(raw);
      if (json && typeof json.thisWeekTotal === "number") {
        fm.writeString(path, JSON.stringify(json));
        return { data: json, offline: false, errorLabel: null };
      }
      errorLabel = "Data invalid";
    } else if (status === 401) {
      errorLabel = "Error 401: Cek token";
    } else if (status === 500) {
      errorLabel = "Error 500: Cek Secrets";
    } else {
      errorLabel = status ? `HTTP ${status}` : "Gagal terhubung";
    }
  } catch (_) {
    errorLabel = "Offline";
  }

  if (fm.fileExists(path)) {
    try {
      const cached = JSON.parse(fm.readString(path));
      if (cached && typeof cached.thisWeekTotal === "number") {
        return { data: cached, offline: true, errorLabel };
      }
    } catch (_) {
      // ignore corrupted cache
    }
  }

  return { data: emptyWeekData(), offline: true, errorLabel };
}

async function buildWidget() {
  const { data, offline, errorLabel } = await loadData();
  const isMedium =
    config.widgetFamily === "medium" || config.widgetFamily === "large";

  // Flat minimalist shadcn-style colors (no gradients!)
  const bg = Color.dynamic(new Color("#ffffff"), new Color("#09090b"));
  const surface = Color.dynamic(new Color("#f4f4f5"), new Color("#18181b"));
  const fg = Color.dynamic(new Color("#09090b"), new Color("#fafafa"));
  const muted = Color.dynamic(new Color("#71717a"), new Color("#a1a1aa"));
  const blue = new Color("#2563eb");
  const rose = new Color("#e11d48");
  const emerald = new Color("#059669");

  const w = new ListWidget();
  w.backgroundColor = bg;
  w.setPadding(14, 15, 14, 15);
  // Ask iOS to refresh the widget roughly every 15 minutes.
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  // Display-only widget: no w.url so tapping does not open Chrome/Safari.

  // Header row
  const header = w.addStack();
  header.centerAlignContent();

  const brand = header.addText("DompetKu");
  brand.font = Font.semiboldSystemFont(12);
  brand.textColor = blue;

  header.addSpacer();

  const badge = header.addStack();
  badge.backgroundColor = errorLabel
    ? Color.dynamic(new Color("#fff1f2"), new Color("#3f121e"))
    : surface;
  badge.cornerRadius = 5;
  badge.setPadding(2, 7, 2, 7);
  const badgeText = badge.addText(
    errorLabel
      ? errorLabel
      : offline
        ? "Offline"
        : `Update ${formatTimeHHMM(data.updatedAt)}`,
  );
  badgeText.font = Font.mediumSystemFont(9);
  badgeText.textColor = errorLabel ? rose : muted;
  badgeText.lineLimit = 1;
  const isConnected = !offline && !errorLabel;
  if (errorLabel) console.log(`[DompetKu Widget] ${errorLabel}`);

  const status = header.addStack();
  status.centerAlignContent();
  status.spacing = 4;

  if (isConnected) {
    const timeText = status.addText(formatTimeHHMM(data.updatedAt));
    timeText.font = Font.mediumSystemFont(9);
    timeText.textColor = muted;
    timeText.lineLimit = 1;
  }

  const dot = status.addStack();
  dot.size = new Size(7, 7);
  dot.cornerRadius = 3.5;
  dot.backgroundColor = isConnected ? emerald : rose;

  w.addSpacer(isMedium ? 10 : 0);

  // Main body
  if (isMedium) {
    const row = w.addStack();
    row.bottomAlignContent();

    // Left column: total & delta
    const left = row.addStack();
    left.layoutVertically();

    const lbl = left.addText("Pengeluaran");
    lbl.font = Font.mediumSystemFont(11);
    lbl.textColor = muted;

    left.addSpacer(3);

    const amt = left.addText(formatIDR(data.thisWeekTotal));
    amt.font = Font.boldSystemFont(24);
    amt.textColor = fg;
    amt.minimumScaleFactor = 0.7;
    amt.lineLimit = 1;

    left.addSpacer(5);

    const meta = left.addStack();
    meta.centerAlignContent();
    if (data.deltaPercent !== null && data.deltaPercent !== undefined) {
      const isUp = data.deltaPercent > 0;
      const deltaTxt = meta.addText(
        `${isUp ? "+" : ""}${data.deltaPercent}% vs mgg lalu`,
      );
      deltaTxt.font = Font.mediumSystemFont(10);
      deltaTxt.textColor = isUp ? rose : emerald;
      meta.addSpacer(6);
    }
    const cntTxt = meta.addText(`· ${data.txCount || 0} trx`);
    cntTxt.font = Font.regularSystemFont(10);
    cntTxt.textColor = muted;

    row.addSpacer();

    // Right column: 7-day flat bar chart (Sen - Min) with nominal above each bar
    const chart = row.addStack();
    chart.bottomAlignContent();
    chart.spacing = 5;

    const daily = Array.isArray(data.daily) ? data.daily : [];
    const maxVal = Math.max(...daily.map((d) => Number(d.amount) || 0), 1);

    for (const d of daily) {
      const col = chart.addStack();
      col.layoutVertically();
      col.centerAlignContent();

      const valLabel = formatBarValue(d.amount);
      if (valLabel) {
        const valTxt = col.addText(valLabel);
        valTxt.font = d.isToday
          ? Font.boldSystemFont(8)
          : Font.mediumSystemFont(8);
        valTxt.textColor = d.isToday ? blue : muted;
        valTxt.lineLimit = 1;
        valTxt.minimumScaleFactor = 0.7;
        col.addSpacer(2);
      }

      const ratio = (Number(d.amount) || 0) / maxVal;
      const barH = Math.max(5, Math.round(ratio * 48));

      const bar = col.addStack();
      bar.size = new Size(14, barH);
      bar.cornerRadius = 4;
      bar.backgroundColor = d.isToday
        ? blue
        : Color.dynamic(new Color("#dbeafe"), new Color("#1e3a8a"));

      col.addSpacer(4);

      const shortDayMap = {
        Sen: "Sn",
        Sel: "Sl",
        Rab: "Rb",
        Kam: "Km",
        Jum: "Jm",
        Sab: "Sb",
        Min: "Mg",
      };
      const dayTxt = col.addText(shortDayMap[d.day] || d.day.slice(0, 2));
      dayTxt.font = d.isToday
        ? Font.boldSystemFont(9)
        : Font.mediumSystemFont(9);
      dayTxt.textColor = d.isToday ? blue : muted;
    }
  } else {
    // Small Widget layout (clean & spacious without CTA button)
    w.addSpacer();

    const lbl = w.addText("Pengeluaran");
    lbl.font = Font.mediumSystemFont(11);
    lbl.textColor = muted;

    w.addSpacer(3);

    const amt = w.addText(formatCompact(data.thisWeekTotal));
    amt.font = Font.boldSystemFont(26);
    amt.textColor = fg;
    amt.minimumScaleFactor = 0.65;
    amt.lineLimit = 1;

    w.addSpacer(5);

    const sub = w.addText(
      data.deltaPercent !== null && data.deltaPercent !== undefined
        ? `${data.deltaPercent > 0 ? "+" : ""}${data.deltaPercent}% vs mgg lalu`
        : `${data.txCount || 0} transaksi minggu ini`,
    );
    sub.font = Font.mediumSystemFont(11);
    sub.textColor =
      data.deltaPercent > 0 ? rose : data.deltaPercent < 0 ? emerald : muted;

    if (data.deltaPercent !== null && data.deltaPercent !== undefined) {
      w.addSpacer(2);
      const trx = w.addText(`${data.txCount || 0} transaksi`);
      trx.font = Font.regularSystemFont(10);
      trx.textColor = muted;
    }

    w.addSpacer();
  }

  return w;
}

const widget = await buildWidget();
if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
