// DompetKu — iOS Home Screen Widget (Scriptable App, Gratis di App Store)
// Fitur: Monitor Pengeluaran Minggu Ini (Sen-Min) + 7-Day Mini Bar + Tombol Catat Cepat
//
// Cara Pasang di iPhone:
// 1. Install app gratis "Scriptable" di App Store.
// 2. Buat Script baru -> paste seluruh kode ini -> isi APP_URL, WIDGET_API_URL, dan WIDGET_TOKEN.
// 3. Di Home Screen iPhone, tekan lama -> tombol (+) -> pilih Scriptable (ukuran Small atau Medium).
// 4. Tap widget -> pilih script "DompetKu". Tap widget untuk langsung membuka Catat Cepat!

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

async function loadData() {
  const fm = FileManager.local();
  const path = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

  try {
    if (
      !CONFIG.WIDGET_API_URL.includes("PROJECT_REF") &&
      CONFIG.WIDGET_TOKEN &&
      !CONFIG.WIDGET_TOKEN.includes("GANTI_DENGAN")
    ) {
      const req = new Request(CONFIG.WIDGET_API_URL);
      req.headers = { "x-widget-token": CONFIG.WIDGET_TOKEN };
      req.timeoutInterval = 8;
      const json = await req.loadJSON();
      if (json && typeof json.thisWeekTotal === "number") {
        fm.writeString(path, JSON.stringify(json));
        return { data: json, offline: false };
      }
    }
  } catch (_) {
    // Fallback ke cache lokal jika offline
  }

  if (fm.fileExists(path)) {
    return { data: JSON.parse(fm.readString(path)), offline: true };
  }

  // Fallback preview awal sebelum API diisi
  return {
    offline: true,
    data: {
      thisWeekTotal: 885000,
      lastWeekTotal: 1020000,
      deltaPercent: -13,
      txCount: 6,
      daily: [
        { day: "Sen", amount: 145000, isToday: false },
        { day: "Sel", amount: 95000, isToday: false },
        { day: "Rab", amount: 210000, isToday: false },
        { day: "Kam", amount: 120000, isToday: false },
        { day: "Jum", amount: 185000, isToday: false },
        { day: "Sab", amount: 85000, isToday: false },
        { day: "Min", amount: 45000, isToday: true },
      ],
    },
  };
}

function createQuickAddUrl() {
  const base = CONFIG.APP_URL.replace(/\/+$/, "");
  return `${base}/?action=add`;
}

async function buildWidget() {
  const { data } = await loadData();
  const isMedium =
    config.widgetFamily === "medium" || config.widgetFamily === "large";

  // Flat minimalist shadcn-style colors (no gradients!)
  const bg = Color.dynamic(new Color("#ffffff"), new Color("#09090b"));
  const surface = Color.dynamic(new Color("#f4f4f5"), new Color("#18181b"));
  const fg = Color.dynamic(new Color("#09090b"), new Color("#fafafa"));
  const muted = Color.dynamic(new Color("#71717a"), new Color("#a1a1aa"));
  const blue = new Color("#2563eb");
  const blueSoft = Color.dynamic(new Color("#eff6ff"), new Color("#172554"));
  const rose = new Color("#e11d48");
  const emerald = new Color("#059669");

  const w = new ListWidget();
  w.backgroundColor = bg;
  w.setPadding(14, 14, 14, 14);
  // Tap seluruh widget langsung membuka Catat Cepat
  w.url = createQuickAddUrl();

  // Header row
  const header = w.addStack();
  header.centerAlignContent();

  const brand = header.addText("DompetKu");
  brand.font = Font.semiboldSystemFont(12);
  brand.textColor = blue;

  header.addSpacer(6);

  const badge = header.addStack();
  badge.backgroundColor = surface;
  badge.cornerRadius = 5;
  badge.setPadding(2, 6, 2, 6);
  const badgeText = badge.addText("Minggu Ini");
  badgeText.font = Font.mediumSystemFont(10);
  badgeText.textColor = muted;

  header.addSpacer();

  if (isMedium) {
    // Tombol "+ Catat Cepat" di sisi kanan atas untuk Medium Widget
    const cta = header.addStack();
    cta.backgroundColor = blue;
    cta.cornerRadius = 6;
    cta.setPadding(4, 9, 4, 9);
    cta.url = createQuickAddUrl();
    const ctaTxt = cta.addText("+ Catat Cepat");
    ctaTxt.font = Font.semiboldSystemFont(11);
    ctaTxt.textColor = Color.white();
  }

  w.addSpacer(8);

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

    left.addSpacer(2);

    const amt = left.addText(formatIDR(data.thisWeekTotal));
    amt.font = Font.boldSystemFont(21);
    amt.textColor = fg;
    amt.minimumScaleFactor = 0.7;
    amt.lineLimit = 1;

    left.addSpacer(4);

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
    chart.spacing = 4;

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
      const barH = Math.max(4, Math.round(ratio * 32));

      const bar = col.addStack();
      bar.size = new Size(12, barH);
      bar.cornerRadius = 3;
      bar.backgroundColor = d.isToday
        ? blue
        : Color.dynamic(new Color("#dbeafe"), new Color("#1e3a8a"));

      col.addSpacer(3);

      const dayTxt = col.addText(d.day.slice(0, 2));
      dayTxt.font = d.isToday
        ? Font.boldSystemFont(9)
        : Font.mediumSystemFont(9);
      dayTxt.textColor = d.isToday ? blue : muted;
    }
  } else {
    // Small Widget layout
    const amt = w.addText(formatCompact(data.thisWeekTotal));
    amt.font = Font.boldSystemFont(22);
    amt.textColor = fg;
    amt.minimumScaleFactor = 0.75;
    amt.lineLimit = 1;

    w.addSpacer(3);

    const sub = w.addText(
      data.deltaPercent !== null && data.deltaPercent !== undefined
        ? `${data.deltaPercent > 0 ? "+" : ""}${data.deltaPercent}% vs minggu lalu`
        : `${data.txCount || 0} transaksi minggu ini`,
    );
    sub.font = Font.mediumSystemFont(10);
    sub.textColor =
      data.deltaPercent > 0 ? rose : data.deltaPercent < 0 ? emerald : muted;

    w.addSpacer();

    // Bottom full-width flat blue CTA pill
    const cta = w.addStack();
    cta.backgroundColor = blueSoft;
    cta.cornerRadius = 7;
    cta.setPadding(6, 10, 6, 10);
    cta.centerAlignContent();
    cta.addSpacer();
    const ctaTxt = cta.addText("+ Catat Cepat");
    ctaTxt.font = Font.semiboldSystemFont(11);
    ctaTxt.textColor = blue;
    cta.addSpacer();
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
