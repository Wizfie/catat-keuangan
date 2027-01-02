import {
  Bluetooth,
  BluetoothConnected,
  Check,
  ChevronDown,
  Cloud,
  Copy,
  Download,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  Moon,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  Store,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select } from '../components/Select';
import {
  clearThermalHistoryFromCloud,
  deleteThermalHistoryFromCloud,
  syncThermalHistoryWithCloud,
  upsertThermalHistoryToCloud,
} from '../services/thermalCloudSync';
import {
  USER_SETTINGS_UPDATED_EVENT,
  pullUserSettingsFromCloud,
  upsertUserSettingsToCloud,
  type CloudUserSettings,
} from '../services/userSettingsSync';
import {
  connectBluetoothPrinter,
  createFilteredImagePngFile,
  createThermalPngFile,
  disconnectBluetoothPrinter,
  downloadThermalPng,
  getConnectedPrinterName,
  isWebBluetoothSupported,
  onPrinterDisconnect,
  printViaBluetooth,
} from '../utils/bluetoothPrinter';
import { formatIDR, formatNumber } from '../utils/format';
import {
  compressImageForHistory,
  computeThermalTotals,
  createEmptyThermalData,
  formatThermalPlainText,
  getThermalEntryFingerprint,
  loadShopProfile,
  loadThermalGeminiKey,
  loadThermalHistory,
  normalizeThermalData,
  parseScreenshotForThermal,
  printThermalImage,
  printThermalTextReceipt,
  saveShopProfile,
  saveThermalGeminiKey,
  saveThermalHistory,
  type ThermalFontSize,
  type ThermalHistoryEntry,
  type ThermalPaperWidth,
  type ThermalReceiptData,
  type ThermalReceiptKind,
  type ThermalShopProfile,
} from '../utils/thermalReceipt';

const THEME_KEY = 'thermal_theme_v1';

const PLATFORM_OPTIONS = [
  'Shopee',
  'Tokopedia',
  'TikTok Shop',
  'Lazada',
  'GoFood',
  'Grab',
  'QRIS',
  'Transfer Bank',
  'Offline / Toko',
  'Lainnya',
].map((p) => ({ value: p, label: p }));

const STATUS_OPTIONS: Array<{ value: ThermalReceiptData['status']; label: string }> = [
  { value: 'LUNAS', label: 'LUNAS' },
  { value: 'COD', label: 'COD' },
  { value: 'SELESAI', label: 'SELESAI' },
  { value: 'PROSES', label: 'PROSES' },
];

const ADMIN_PRESETS = [
  { label: '0', value: 0 },
  { label: '1rb', value: 1000 },
  { label: '2rb', value: 2000 },
  { label: '2,5rb', value: 2500 },
  { label: '3rb', value: 3000 },
  { label: '5rb', value: 5000 },
];

function formatTimestampID(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ThermalPrintApp({ embedded = false }: { embedded?: boolean } = {}) {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [activeView, setActiveView] = useState<'print' | 'history'>('print');
  const [mode, setMode] = useState<'text' | 'image'>('text');
  const [paperWidth, setPaperWidth] = useState<ThermalPaperWidth>('58');
  const [fontSize, setFontSize] = useState<ThermalFontSize>('md');

  const [profile, setProfile] = useState<ThermalShopProfile>(() => loadShopProfile());
  const [geminiKey, setGeminiKey] = useState<string>(() => loadThermalGeminiKey());
  const [profileOpen, setProfileOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);

  const [history, setHistory] = useState<ThermalHistoryEntry[]>(() => loadThermalHistory());
  const [historyQuery, setHistoryQuery] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudInfo, setCloudInfo] = useState<{ connected: boolean; text: string }>({
    connected: false,
    text: 'Lokal saja',
  });

  const handleSyncCloudHistory = useCallback(async (current?: ThermalHistoryEntry[]) => {
    setCloudBusy(true);
    const res = await syncThermalHistoryWithCloud(current ?? loadThermalHistory());
    setHistory(res.entries);
    setCloudInfo({
      connected: res.ok,
      text: res.ok ? 'Cloud Sync Teks Aktif' : res.cloudEmail ? 'Gagal sync' : 'Lokal saja',
    });
    setCloudBusy(false);
    return res;
  }, []);

  useEffect(() => {
    void handleSyncCloudHistory();
  }, [handleSyncCloudHistory]);

  const [data, setData] = useState<ThermalReceiptData>(() => {
    const initProf = loadShopProfile();
    return createEmptyThermalData(
      'bill',
      initProf.defaultAdminFee,
      initProf.includeReceiptAdminInTotal !== false,
      initProf.ignoreDiscount !== false
    );
  });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showRefImage, setShowRefImage] = useState(true);

  // Image print settings
  const [imgGrayscale, setImgGrayscale] = useState(true);
  const [imgContrast, setImgContrast] = useState(145);
  const [imgBrightness, setImgBrightness] = useState(105);
  const [imgHeader, setImgHeader] = useState('');
  const [imgFooter, setImgFooter] = useState('');

  // OCR / UX feedback
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadedId, setDownloadedId] = useState<string | null>(null);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [shareModal, setShareModal] = useState<{
    objectUrl: string;
    blob: Blob;
    file: File;
    filename: string;
    clipboardCopied: boolean;
  } | null>(null);

  const closeShareModal = useCallback(() => {
    setShareModal((prev) => {
      if (prev) URL.revokeObjectURL(prev.objectUrl);
      return null;
    });
  }, []);
  const [toast, setToast] = useState<{ id: number; text: string; tone: 'ok' | 'info' | 'err' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const showToast = useCallback((text: string, tone: 'ok' | 'info' | 'err' = 'ok') => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Web Bluetooth state (ESC/POS direct print — works in Bluefy iOS, Chrome/Edge Android & Desktop)
  const btSupported = isWebBluetoothSupported();
  const [btName, setBtName] = useState<string | null>(() => getConnectedPrinterName());
  const [btBusy, setBtBusy] = useState(false);
  const [btMsg, setBtMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => onPrinterDisconnect(() => setBtName(null)), []);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (embedded) return;
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme, embedded]);

  const profileReadyRef = useRef(false);
  const skipNextProfileCloudSyncRef = useRef(false);

  useEffect(() => {
    saveShopProfile(profile);
    if (!profileReadyRef.current) {
      profileReadyRef.current = true;
      return;
    }
    if (skipNextProfileCloudSyncRef.current) {
      skipNextProfileCloudSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void upsertUserSettingsToCloud({ thermalProfile: profile });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [profile]);

  useEffect(() => {
    const onRemoteSettings = (ev: Event) => {
      const detail = (ev as CustomEvent<CloudUserSettings>).detail;
      if (detail?.thermalProfile) {
        skipNextProfileCloudSyncRef.current = true;
        const remoteProf = detail.thermalProfile;
        setProfile(remoteProf);
        setData((d) => {
          const isPristine = d.billAmount === 0 && d.items.every((it) => !it.name.trim() && it.price === 0);
          if (!isPristine) return d;
          return {
            ...d,
            adminFee: Math.max(0, remoteProf.defaultAdminFee || 0),
            includeReceiptAdminInTotal: remoteProf.includeReceiptAdminInTotal !== false,
            ignoreDiscount: remoteProf.ignoreDiscount !== false,
          };
        });
      }
    };
    window.addEventListener(USER_SETTINGS_UPDATED_EVENT, onRemoteSettings);
    // Standalone thermal.html doesn't mount useSupabaseRealtime -> pull once on mount
    if (!embedded) {
      void pullUserSettingsFromCloud().then((res) => {
        if (res.ok && res.exists && res.data?.thermalProfile) {
          skipNextProfileCloudSyncRef.current = true;
          const remoteProf = res.data.thermalProfile;
          setProfile(remoteProf);
          setData((d) => {
            const isPristine = d.billAmount === 0 && d.items.every((it) => !it.name.trim() && it.price === 0);
            if (!isPristine) return d;
            return {
              ...d,
              adminFee: Math.max(0, remoteProf.defaultAdminFee || 0),
              includeReceiptAdminInTotal: remoteProf.includeReceiptAdminInTotal !== false,
            };
          });
        }
      });
    }
    return () => window.removeEventListener(USER_SETTINGS_UPDATED_EVENT, onRemoteSettings);
  }, [embedded]);

  useEffect(() => {
    saveThermalGeminiKey(geminiKey);
  }, [geminiKey]);

  const totals = useMemo(() => computeThermalTotals(data), [data]);

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return history;
    return history.filter((entry) => {
      if (entry.mode === 'image') {
        const hay = `${entry.imageOptions?.headerText ?? ''} ${entry.imageOptions?.footerText ?? ''} gambar ${entry.paperWidth}`.toLowerCase();
        return hay.includes(q);
      }
      const d = entry.data;
      if (!d) return false;
      const itemsText = d.items.map((i) => i.name).join(' ');
      const detailText = d.detailRows.map((r) => `${r.label} ${r.value}`).join(' ');
      const hay = `${d.serviceTitle} ${d.platform} ${d.orderNumber} ${d.customerName} ${d.note} ${itemsText} ${detailText}`.toLowerCase();
      return hay.includes(q);
    });
  }, [history, historyQuery]);

  const saveCurrentToHistory = useCallback(
    async (silent = false) => {
      const id = `th_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const nowIso = new Date().toISOString();

      let entry: ThermalHistoryEntry;
      if (mode === 'image') {
        if (!previewUrl) return;
        const thumb = await compressImageForHistory(previewUrl, 480);
        entry = {
          id,
          printedAt: nowIso,
          mode: 'image',
          paperWidth,
          fontSize,
          profileSnapshot: { ...profile },
          imageDataUrl: thumb,
          imageOptions: {
            grayscale: imgGrayscale,
            contrast: imgContrast,
            brightness: imgBrightness,
            headerText: imgHeader.trim() || undefined,
            footerText: imgFooter.trim() || undefined,
          },
        };
      } else {
        entry = {
          id,
          printedAt: nowIso,
          mode: 'text',
          paperWidth,
          fontSize,
          profileSnapshot: { ...profile },
          data: {
            ...data,
            rawText: undefined,
            detailRows: data.detailRows.map((r) => ({ ...r })),
            items: data.items.map((it) => ({ ...it })),
          },
        };
      }

      const fp = getThermalEntryFingerprint(entry);
      const existingMatch = history.find((h) => getThermalEntryFingerprint(h) === fp);
      const effectiveEntry: ThermalHistoryEntry = existingMatch
        ? { ...entry, id: existingMatch.id }
        : entry;

      const next = saveThermalHistory([
        effectiveEntry,
        ...history.filter((h) => h.id !== effectiveEntry.id),
      ]);
      setHistory(next);
      if (effectiveEntry.mode === 'text') {
        void upsertThermalHistoryToCloud(effectiveEntry).then((res) => {
          if (res.ok && !res.skipped) {
            setCloudInfo({ connected: true, text: 'Cloud Sync Teks Aktif' });
          }
        });
      }
      if (!silent) {
        const msg = existingMatch
          ? 'Struk sudah ada di Riwayat (tidak diduplikasi).'
          : effectiveEntry.mode === 'text' && cloudInfo.connected
            ? 'Tersimpan ke Riwayat lokal & Supabase (teks saja).'
            : 'Struk tersimpan ke Riwayat untuk reprint.';
        setScanStatus(msg);
        showToast(msg, existingMatch ? 'info' : 'ok');
      }
    },
    [
      cloudInfo.connected,
      data,
      fontSize,
      history,
      imgBrightness,
      imgContrast,
      imgFooter,
      imgGrayscale,
      imgHeader,
      mode,
      paperWidth,
      previewUrl,
      profile,
      showToast,
    ]
  );

  const processFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
        setScanError('Format harus gambar/screenshot (PNG, JPG, WebP).');
        return;
      }

      setActiveView('print');
      setScanError(null);
      setScanStatus(null);

      const reader = new FileReader();
      reader.onload = () => setPreviewUrl(String(reader.result ?? ''));
      reader.readAsDataURL(file);

      if (mode === 'image') {
        setScanStatus(`Gambar siap dicetak (${file.name}). Sesuaikan kontras bila perlu.`);
        return;
      }

      setScanning(true);
      setScanProgress(5);
      setScanStatus('Mempersiapkan OCR...');
      try {
        const parsed = await parseScreenshotForThermal(file, {
          geminiApiKey: geminiKey,
          defaultAdminFee: profile.defaultAdminFee,
          includeReceiptAdminInTotal: profile.includeReceiptAdminInTotal !== false,
          ignoreDiscount: profile.ignoreDiscount !== false,
          onProgress: (pct, msg) => {
            setScanProgress(pct);
            setScanStatus(msg);
          },
        });
        setData(parsed);
        const engineTxt =
          parsed.engineLabel ??
          (parsed.engine === 'gemini'
            ? 'Gemini AI'
            : parsed.engine === 'deepseek'
              ? 'DeepSeek AI'
              : 'OCR lokal');
        setScanStatus(
          parsed.kind === 'bill'
            ? `Terbaca sebagai Tagihan (${parsed.serviceTitle}) via ${engineTxt}. Baris duplikat otomatis dirapikan.`
            : `Terbaca sebagai Order Barang (${parsed.items.length} item) via ${engineTxt}.`
        );
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Gagal membaca screenshot.');
        setScanStatus(null);
      } finally {
        setScanning(false);
        setScanProgress(0);
      }
    },
    [geminiKey, mode, profile.defaultAdminFee, profile.includeReceiptAdminInTotal, profile.ignoreDiscount]
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void processFile(file);
          }
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [processFile]);

  const switchReceiptKind = (nextKind: ThermalReceiptKind) => {
    setMode('text');
    setData((prev) => {
      if (prev.kind === nextKind) return prev;
      if (nextKind === 'bill') {
        return {
          ...prev,
          kind: 'bill',
          serviceTitle: prev.serviceTitle || 'PEMBAYARAN TAGIHAN',
          detailRows:
            prev.detailRows.length > 0
              ? prev.detailRows
              : [
                  { id: `r_${Date.now()}_1`, label: 'IDPEL / No. Pel', value: prev.orderNumber, bold: true },
                  { id: `r_${Date.now()}_2`, label: 'Nama', value: prev.customerName, bold: true },
                  { id: `r_${Date.now()}_3`, label: 'Periode', value: '', bold: false },
                ],
        };
      }
      return {
        ...prev,
        kind: 'order',
        items:
          prev.items.length > 0
            ? prev.items
            : [{ id: `ti_${Date.now()}`, name: '', qty: 1, price: prev.billAmount, bold: false }],
      };
    });
  };

  // Detail row helpers (PPOB/Bill)
  const updateDetailRow = (id: string, patch: Partial<ThermalReceiptData['detailRows'][number]>) => {
    setData((prev) => ({
      ...prev,
      detailRows: prev.detailRows.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  };
  const addDetailRow = () => {
    setData((prev) => ({
      ...prev,
      detailRows: [
        ...prev.detailRows,
        { id: `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, label: '', value: '', bold: false },
      ],
    }));
  };
  const removeDetailRow = (id: string) => {
    setData((prev) => ({
      ...prev,
      detailRows: prev.detailRows.filter((r) => r.id !== id),
    }));
  };

  // Item helpers (Order)
  const updateItem = (id: string, patch: Partial<ThermalReceiptData['items'][number]>) => {
    setData((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    }));
  };
  const addItem = () => {
    setData((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        { id: `ti_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, name: '', qty: 1, price: 0, bold: false },
      ],
    }));
  };
  const removeItem = (id: string) => {
    setData((prev) => ({
      ...prev,
      items: prev.items.length > 1 ? prev.items.filter((it) => it.id !== id) : prev.items,
    }));
  };

  const handleDownloadPng = (
    key: string,
    targetProfile: ThermalShopProfile,
    targetData: ThermalReceiptData,
    targetWidth: ThermalPaperWidth,
    targetFontSize: ThermalFontSize,
    saveHistory: boolean
  ) => {
    const filename = downloadThermalPng(targetProfile, targetData, targetWidth, targetFontSize);
    setDownloadedId(key);
    window.setTimeout(() => setDownloadedId((prev) => (prev === key ? null : prev)), 1800);
    if (saveHistory) {
      void saveCurrentToHistory(true);
      setScanStatus(`PNG diunduh (${filename}) & disimpan ke Riwayat.`);
    }
    showToast(`PNG diunduh: ${filename}`, 'ok');
  };

  const handlePrintText = () => {
    printThermalTextReceipt(profile, data, paperWidth, fontSize);
    void saveCurrentToHistory(true);
    setScanStatus('Jendela cetak dibuka & struk disimpan ke Riwayat.');
    showToast('Jendela cetak dibuka & tersimpan ke Riwayat', 'info');
  };

  const handlePrintImage = () => {
    if (!previewUrl) return;
    printThermalImage(previewUrl, {
      width: paperWidth,
      grayscale: imgGrayscale,
      contrast: imgContrast,
      brightness: imgBrightness,
      headerText: imgHeader.trim() || undefined,
      footerText: imgFooter.trim() || undefined,
    });
    void saveCurrentToHistory(true);
    setScanStatus('Jendela cetak dibuka & gambar disimpan ke Riwayat.');
    showToast('Jendela cetak dibuka & tersimpan ke Riwayat', 'info');
  };

  const sharePngFile = async (
    key: string,
    file: File,
    blob: Blob,
    filename: string,
    shareTitle: string,
    saveHistory: boolean
  ) => {
    setSharingId(key);
    try {
      if (saveHistory) {
        void saveCurrentToHistory(true);
      }

      const isMobileUa =
        typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      const shareData: ShareData = {
        files: [file],
        title: shareTitle,
      };

      // Mobile (iPhone / Android): directly open native Share Sheet -> WhatsApp / Save Image
      if (isMobileUa && typeof nav.share === 'function' && (!nav.canShare || nav.canShare(shareData))) {
        await nav.share(shareData);
        if (saveHistory) {
          setScanStatus(`Struk dibagikan (${filename}) & disimpan ke Riwayat.`);
        }
        showToast('Gambar struk siap dibagikan!', 'ok');
        return;
      }

      // Desktop (Windows / macOS):
      // 1) Try Async Clipboard API (works directly for WhatsApp Web / Telegram Desktop)
      let clipboardCopied = false;
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': Promise.resolve(blob) })]);
          clipboardCopied = true;
        } catch {
          clipboardCopied = false;
        }
      }

      // 2) Always show crisp Desktop Share Modal so Windows WhatsApp Desktop users can
      //    Right-Click -> Copy Image (native CF_BITMAP) OR Drag & Drop directly into WhatsApp Desktop!
      const objectUrl = URL.createObjectURL(blob);
      setShareModal((prev) => {
        if (prev) URL.revokeObjectURL(prev.objectUrl);
        return { objectUrl, blob, file, filename, clipboardCopied };
      });
      if (saveHistory) {
        setScanStatus(`Struk siap dibagikan (${filename}) & disimpan ke Riwayat.`);
      }
      showToast(
        clipboardCopied
          ? 'Disalin (WA Web). Untuk WA Desktop: Klik Kanan → Salin Gambar atau Drag ke WA.'
          : 'Klik Kanan gambar → Salin Gambar atau Drag langsung ke WhatsApp Desktop.',
        'ok'
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Gagal membagikan gambar struk.';
      setScanError(msg);
      showToast(msg, 'err');
    } finally {
      setSharingId((prev) => (prev === key ? null : prev));
    }
  };

  const handleShareTextPng = async (
    key: string,
    targetProfile: ThermalShopProfile,
    targetData: ThermalReceiptData,
    targetWidth: ThermalPaperWidth,
    targetFontSize: ThermalFontSize,
    saveHistory: boolean
  ) => {
    try {
      const { file, blob, filename } = await createThermalPngFile(
        targetProfile,
        targetData,
        targetWidth,
        targetFontSize
      );
      await sharePngFile(key, file, blob, filename, filename.replace(/\.png$/i, ''), saveHistory);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat gambar struk.';
      setScanError(msg);
      showToast(msg, 'err');
    }
  };

  const handleShareImageMode = async () => {
    if (!previewUrl) return;
    try {
      const { file, blob, filename } = await createFilteredImagePngFile(previewUrl, {
        width: paperWidth,
        grayscale: imgGrayscale,
        contrast: imgContrast,
        brightness: imgBrightness,
        headerText: imgHeader.trim() || undefined,
        footerText: imgFooter.trim() || undefined,
      });
      await sharePngFile('preview-img', file, blob, filename, 'Struk Thermal', true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat gambar untuk dibagikan.';
      setScanError(msg);
      showToast(msg, 'err');
    }
  };

  const handleCopyPlainText = async (
    copyKey: string,
    targetProfile: ThermalShopProfile,
    targetData: ThermalReceiptData,
    targetWidth: ThermalPaperWidth,
    saveHistory = false
  ) => {
    const txt = formatThermalPlainText(targetProfile, targetData, targetWidth);
    try {
      await navigator.clipboard.writeText(txt);
      if (saveHistory) {
        void saveCurrentToHistory(true);
        setScanStatus('Teks struk disalin & disimpan ke Riwayat.');
      }
      setCopiedId(copyKey);
      setTimeout(() => setCopiedId((prev) => (prev === copyKey ? null : prev)), 1800);
      showToast(saveHistory ? 'Teks disalin & tersimpan ke Riwayat' : 'Teks struk disalin ke clipboard', 'ok');
    } catch {
      setScanError('Gagal menyalin ke clipboard.');
      showToast('Gagal menyalin ke clipboard', 'err');
    }
  };

  const handleReprintHistory = (entry: ThermalHistoryEntry) => {
    if (entry.mode === 'text' && entry.data) {
      printThermalTextReceipt(entry.profileSnapshot, normalizeThermalData(entry.data), entry.paperWidth, entry.fontSize);
    } else if (entry.mode === 'image' && entry.imageDataUrl && entry.imageOptions) {
      printThermalImage(entry.imageDataUrl, {
        width: entry.paperWidth,
        ...entry.imageOptions,
      });
    }
  };

  const handleConnectBt = async () => {
    setBtBusy(true);
    setBtMsg(null);
    try {
      const name = await connectBluetoothPrinter();
      setBtName(name);
      setBtMsg({ ok: true, text: `Terhubung ke ${name}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungkan printer Bluetooth.';
      if (!/cancel/i.test(msg)) setBtMsg({ ok: false, text: msg });
    } finally {
      setBtBusy(false);
    }
  };

  const handlePrintBt = async (
    targetProfile: ThermalShopProfile,
    targetData: ThermalReceiptData,
    targetWidth: ThermalPaperWidth,
    targetFont: ThermalFontSize,
    saveToHistory = false
  ) => {
    setBtBusy(true);
    setBtMsg(null);
    try {
      const name = await printViaBluetooth(targetProfile, targetData, targetWidth, targetFont);
      setBtName(name);
      if (saveToHistory) void saveCurrentToHistory(true);
      setBtMsg({ ok: true, text: `Terkirim ke ${name} (${targetWidth}mm ESC/POS).` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mencetak via Bluetooth.';
      if (!/cancel/i.test(msg)) setBtMsg({ ok: false, text: msg });
    } finally {
      setBtBusy(false);
    }
  };

  const handleLoadHistoryToEditor = (entry: ThermalHistoryEntry) => {
    setPaperWidth(entry.paperWidth);
    setFontSize(entry.fontSize);
    if (entry.mode === 'text' && entry.data) {
      setMode('text');
      const normalized = normalizeThermalData(entry.data);
      setData({
        ...normalized,
        detailRows: normalized.detailRows.map((r) => ({ ...r })),
        items: normalized.items.map((it) => ({ ...it })),
      });
      setPreviewUrl(null);
      setActiveView('print');
      setScanStatus('Data dari riwayat dimuat ke editor. Silakan ubah & cetak ulang.');
    } else if (entry.mode === 'image' && entry.imageDataUrl && entry.imageOptions) {
      setMode('image');
      setPreviewUrl(entry.imageDataUrl);
      setImgGrayscale(entry.imageOptions.grayscale);
      setImgContrast(entry.imageOptions.contrast);
      setImgBrightness(entry.imageOptions.brightness);
      setImgHeader(entry.imageOptions.headerText ?? '');
      setImgFooter(entry.imageOptions.footerText ?? '');
      setActiveView('print');
      setScanStatus('Gambar dari riwayat dimuat ke editor.');
    }
  };

  const handleDeleteHistory = (id: string) => {
    const target = history.find((h) => h.id === id);
    setHistory(saveThermalHistory(history.filter((h) => h.id !== id)));
    if (target?.mode === 'text') {
      void deleteThermalHistoryFromCloud(id);
    }
  };

  const handleClearHistory = () => {
    if (!window.confirm('Hapus semua riwayat struk thermal (lokal & Supabase)?')) return;
    setHistory(saveThermalHistory([]));
    void clearThermalHistoryFromCloud();
  };

  const handleReset = () => {
    setData(
      createEmptyThermalData(
        data.kind,
        profile.defaultAdminFee,
        profile.includeReceiptAdminInTotal !== false,
        profile.ignoreDiscount !== false
      )
    );
    setPreviewUrl(null);
    setScanStatus(null);
    setScanError(null);
  };

  const inputCls =
    'h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15';
  const labelCls = 'mb-1 block text-[11px] font-medium text-zinc-500';

  const bAll = true;
  const previewWidthClass = paperWidth === '58' ? 'w-[232px]' : 'w-[304px]';
  const previewTextSize =
    paperWidth === '80'
      ? fontSize === 'sm'
        ? 'text-[10.5px]'
        : fontSize === 'lg'
          ? 'text-[13px]'
          : 'text-[11.5px]'
      : fontSize === 'sm'
        ? 'text-[9.5px]'
        : fontSize === 'lg'
          ? 'text-[12px]'
          : 'text-[10.5px]';

  const viewSwitcher = (
    <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-xs font-medium">
      <button
        type="button"
        onClick={() => setActiveView('print')}
        className={`inline-flex items-center gap-1 rounded-sm px-2.5 py-1 transition sm:px-3 ${
          activeView === 'print' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
        }`}
      >
        <Printer size={13} />
        <span className="hidden sm:inline">Cetak Baru</span>
        <span className="sm:hidden">Cetak</span>
      </button>
      <button
        type="button"
        onClick={() => setActiveView('history')}
        className={`inline-flex items-center gap-1 rounded-sm px-2.5 py-1 transition sm:px-3 ${
          activeView === 'history' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
        }`}
      >
        <History size={13} />
        <span>Riwayat ({history.length})</span>
      </button>
    </div>
  );

  return (
    <div className={embedded ? 'space-y-4' : 'min-h-screen bg-zinc-50 text-zinc-950'}>
      {embedded ? (
        <section className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Printer size={16} strokeWidth={2} />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-semibold tracking-tight text-zinc-950 sm:text-base">
                  Cetak Struk Thermal
                </h2>
                <span className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] font-medium text-zinc-600">
                  Data Usaha Terpisah
                </span>
              </div>
              <p className="truncate text-[11px] text-zinc-500">
                Tagihan PPOB (PLN, PDAM/AETRA) & Order Marketplace — tidak mengubah saldo pribadi
              </p>
            </div>
          </div>
          {viewSwitcher}
        </section>
      ) : (
        <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur-xs">
          <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-2 px-3 sm:px-5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
                <Printer size={16} strokeWidth={2} />
              </div>
              <div className="min-w-0 leading-tight">
                <h1 className="truncate text-sm font-semibold tracking-tight text-zinc-950">
                  Cetak Struk Thermal
                </h1>
                <p className="truncate text-[11px] text-zinc-500">
                  Alat Usaha Standalone · Data lokal terpisah
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {viewSwitcher}
              <button
                type="button"
                onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                aria-label="Toggle theme"
                className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 shadow-2xs transition hover:bg-zinc-100 hover:text-zinc-950"
              >
                {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              </button>
            </div>
          </div>
        </header>
      )}

      <main className={embedded ? '' : 'mx-auto max-w-[1280px] px-3 py-4 sm:px-5 sm:py-5'}>
        {activeView === 'history' ? (
          <div className="space-y-4">
            <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-base font-semibold tracking-tight text-zinc-950">
                    Riwayat Cetak & Reprint
                  </h2>
                  <InfoTooltip
                    align="left"
                    text="Riwayat struk teks/JSON otomatis tersinkron ke Supabase (tanpa gambar, ±1–2 KB/struk) bila sudah login DompetKu, dan tetap bisa dirender jadi PNG tajam kapan saja. Gambar bebas hanya tersimpan lokal. Retensi otomatis 1 tahun (365 hari)."
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium ${
                      cloudInfo.connected
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-500'
                    }`}
                  >
                    <Cloud size={12} /> {cloudInfo.text}
                  </span>
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={() =>
                      void handleSyncCloudHistory(history).then((res) =>
                        showToast(res.message, res.ok ? 'ok' : 'err')
                      )
                    }
                    title="Sinkronkan riwayat teks dengan Supabase"
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {cloudBusy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    Sync
                  </button>
                  {history.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearHistory}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 size={13} /> Hapus Semua
                    </button>
                  )}
                </div>
              </div>

              <div className="relative mt-3">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                />
                <input
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  placeholder="Cari layanan, IDPEL/no. pel, nama, no. pesanan..."
                  className="h-9 w-full rounded-md border border-zinc-200 bg-white pl-9 pr-3 text-xs font-medium text-zinc-900 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                />
              </div>
              {btMsg && (
                <p
                  className={`mt-2.5 text-[11px] rounded-md border px-2.5 py-1.5 ${
                    btMsg.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {btMsg.text}
                </p>
              )}
            </section>

            {filteredHistory.length === 0 ? (
              <section className="rounded-xl border border-zinc-200 bg-white p-10 text-center text-xs text-zinc-400 shadow-2xs">
                {history.length === 0
                  ? 'Belum ada riwayat cetak. Setiap kali menekan Cetak Thermal / Cetak Gambar, struk otomatis tersimpan di sini.'
                  : 'Tidak ada riwayat yang cocok dengan pencarian.'}
              </section>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {filteredHistory.map((entry) => {
                  const isText = entry.mode === 'text' && entry.data;
                  const normalized = isText ? normalizeThermalData(entry.data!) : null;
                  const total = normalized ? computeThermalTotals(normalized).grandTotal : 0;
                  const headline = normalized
                    ? normalized.kind === 'bill'
                      ? `${normalized.serviceTitle || 'Tagihan'} — ${normalized.detailRows.find((r) => /nama/i.test(r.label))?.value || normalized.detailRows[0]?.value || ''}`
                      : normalized.orderNumber || normalized.customerName || normalized.items[0]?.name || `Struk ${normalized.platform}`
                    : entry.imageOptions?.headerText || 'Cetak Gambar Struk';

                  return (
                    <article
                      key={entry.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                              {normalized ? (normalized.kind === 'bill' ? 'Tagihan' : normalized.platform) : 'Gambar'}
                            </span>
                            <span className="rounded-md border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                              {entry.paperWidth}mm
                            </span>
                            {normalized && (
                              <span className="rounded-md border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-zinc-700">
                                {normalized.status}
                              </span>
                            )}
                          </div>

                          <p className="truncate text-sm font-semibold text-zinc-950">{headline}</p>
                          <p className="text-[11px] text-zinc-500">
                            {formatTimestampID(entry.printedAt)}
                            {normalized?.orderNumber ? ` · Ref ${normalized.orderNumber}` : ''}
                            {normalized && normalized.adminFee > 0
                              ? ` · Admin ${formatIDR(normalized.adminFee)}`
                              : ''}
                          </p>
                        </div>

                        {normalized ? (
                          <span className="shrink-0 text-sm font-semibold text-zinc-950 tabular-nums">
                            {formatIDR(total)}
                          </span>
                        ) : entry.imageDataUrl ? (
                          <img
                            src={entry.imageDataUrl}
                            alt="Thumbnail struk"
                            className="h-12 w-12 shrink-0 rounded-md border border-zinc-200 object-cover"
                          />
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-100 pt-2.5">
                        {normalized && (
                          <button
                            type="button"
                            disabled={btBusy}
                            onClick={() =>
                              void handlePrintBt(
                                entry.profileSnapshot,
                                normalized,
                                entry.paperWidth,
                                entry.fontSize,
                                false
                              )
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-md bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                          >
                            <Bluetooth size={13} /> Reprint BT
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleReprintHistory(entry)}
                          disabled={entry.mode === 'image' && !entry.imageDataUrl}
                          className={`inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium disabled:opacity-40 ${
                            normalized
                              ? 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                              : 'bg-blue-600 text-white hover:bg-blue-700'
                          }`}
                        >
                          <Printer size={13} /> {normalized ? 'Print' : 'Reprint'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoadHistoryToEditor(entry)}
                          disabled={entry.mode === 'image' && !entry.imageDataUrl}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                        >
                          Edit
                        </button>
                        {normalized && (
                          <button
                            type="button"
                            disabled={sharingId === entry.id}
                            onClick={() =>
                              void handleShareTextPng(
                                entry.id,
                                entry.profileSnapshot,
                                normalized,
                                entry.paperWidth,
                                entry.fontSize,
                                false
                              )
                            }
                            title="Bagikan gambar struk ke WhatsApp"
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                          >
                            {sharingId === entry.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Share2 size={13} />
                            )}
                            Share
                          </button>
                        )}
                        {normalized && (
                          <button
                            type="button"
                            onClick={() =>
                              handleDownloadPng(
                                entry.id,
                                entry.profileSnapshot,
                                normalized,
                                entry.paperWidth,
                                entry.fontSize,
                                false
                              )
                            }
                            title="Unduh PNG 203 DPI"
                            className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition active:scale-[0.97] ${
                              downloadedId === entry.id
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                            }`}
                          >
                            {downloadedId === entry.id ? (
                              <Check size={13} className="text-emerald-600" />
                            ) : (
                              <Download size={13} />
                            )}
                            {downloadedId === entry.id ? 'Terunduh!' : 'PNG'}
                          </button>
                        )}
                        {normalized && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyPlainText(
                                entry.id,
                                entry.profileSnapshot,
                                normalized,
                                entry.paperWidth
                              )
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                          >
                            {copiedId === entry.id ? (
                              <Check size={13} className="text-emerald-600" />
                            ) : (
                              <Copy size={13} />
                            )}
                            {copiedId === entry.id ? 'Tersalin' : 'Salin'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteHistory(entry.id)}
                          aria-label="Hapus riwayat"
                          className="ml-auto flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Mode Switch Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-2xs">
              <p className="text-xs text-zinc-500">
                Upload atau paste (
                <kbd className="rounded border border-zinc-200 bg-zinc-50 px-1 py-0.5 text-[10px]">
                  Ctrl+V
                </kbd>
                ) screenshot PLN, AETRA/PDAM, Shopee, dll — data duplikat otomatis dihapus.
              </p>
              <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => switchReceiptKind('bill')}
                  className={`rounded-sm px-2.5 py-1 transition sm:px-3 ${
                    mode === 'text' && data.kind === 'bill'
                      ? 'bg-white text-zinc-950 shadow-2xs'
                      : 'text-zinc-500'
                  }`}
                >
                  Tagihan / PPOB
                </button>
                <button
                  type="button"
                  onClick={() => switchReceiptKind('order')}
                  className={`rounded-sm px-2.5 py-1 transition sm:px-3 ${
                    mode === 'text' && data.kind === 'order'
                      ? 'bg-white text-zinc-950 shadow-2xs'
                      : 'text-zinc-500'
                  }`}
                >
                  Order Barang
                </button>
                <button
                  type="button"
                  onClick={() => setMode('image')}
                  className={`rounded-sm px-2.5 py-1 transition sm:px-3 ${
                    mode === 'image' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
                  }`}
                >
                  Cetak Gambar
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_348px]">
              {/* Left: Upload & Editor */}
              <div className="space-y-4 min-w-0">
                {/* Upload Dropzone */}
                <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) void processFile(file);
                    }}
                    className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-4 text-center transition ${
                      dragging
                        ? 'border-blue-500 bg-blue-50/70'
                        : 'border-zinc-200 bg-zinc-50/50 hover:border-blue-300'
                    }`}
                  >
                    {scanning ? (
                      <div className="flex flex-col items-center gap-2">
                        <Loader2 size={22} className="animate-spin text-blue-600" />
                        <p className="text-xs font-medium text-zinc-800">
                          {scanStatus || 'Membaca gambar...'}
                        </p>
                        <div className="h-1.5 w-48 overflow-hidden rounded-full bg-zinc-200">
                          <div
                            className="h-full rounded-full bg-blue-600 transition-all"
                            style={{ width: `${Math.max(8, scanProgress)}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="mb-1.5 flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-600">
                          {mode === 'image' ? <ImageIcon size={16} /> : <Upload size={16} />}
                        </div>
                        <p className="text-xs font-semibold text-zinc-900">
                          Upload / seret / Ctrl+V screenshot tagihan (AETRA, PLN, Shopee, dll)
                        </p>
                        <p className="mt-0.5 text-[11px] text-zinc-500">
                          {mode === 'text'
                            ? cloudInfo.connected
                              ? 'AI server (Gemini → DeepSeek) aktif + fallback OCR lokal gratis.'
                              : geminiKey.trim()
                                ? 'Gemini AI aktif — otomatis deteksi PPOB/Order & rapikan baris duplikat.'
                                : 'OCR lokal gratis aktif — otomatis deteksi AETRA/PDAM/PLN & hapus duplikat.'
                            : 'Gambar dicetak pas ke lebar kertas 58mm / 80mm.'}
                        </p>
                        <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-medium text-white shadow-2xs hover:bg-blue-700"
                          >
                            <Upload size={13} /> Pilih Screenshot
                          </button>
                          <button
                            type="button"
                            onClick={handleReset}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                          >
                            <RotateCcw size={13} /> Kosongkan
                          </button>
                        </div>
                      </>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void processFile(file);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </div>

                  {scanStatus && !scanning && (
                    <p className="mt-2.5 rounded-md border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-[11px] font-medium text-blue-800">
                      {scanStatus}
                    </p>
                  )}
                  {scanError && (
                    <p className="mt-2.5 rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-medium text-rose-700">
                      {scanError}
                    </p>
                  )}

                  {previewUrl && mode === 'text' && (
                    <div className="mt-3 border-t border-zinc-100 pt-2.5">
                      <button
                        type="button"
                        onClick={() => setShowRefImage((v) => !v)}
                        className="flex w-full items-center justify-between text-xs font-medium text-zinc-600 hover:text-zinc-900"
                      >
                        <span>Foto Asli (untuk cek ulang OCR)</span>
                        <ChevronDown
                          size={14}
                          className={`transition-transform ${showRefImage ? 'rotate-0' : '-rotate-90'}`}
                        />
                      </button>
                      {showRefImage && (
                        <div className="mt-2 flex justify-center rounded-lg border border-zinc-200 bg-zinc-50 p-2">
                          <img
                            src={previewUrl}
                            alt="Screenshot asli"
                            className="max-h-56 rounded-md object-contain"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Shop Profile & Defaults */}
                <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => setProfileOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Store size={15} className="shrink-0 text-blue-600" />
                      <span className="truncate text-sm font-semibold text-zinc-900">
                        Profil Usaha & Default ({profile.shopName || 'Belum diisi'}
                        {profile.defaultAdminFee > 0 ? ` · Admin ${formatIDR(profile.defaultAdminFee)}` : ''})
                      </span>
                    </div>
                    <ChevronDown
                      size={15}
                      className={`shrink-0 text-zinc-400 transition-transform ${
                        profileOpen ? 'rotate-0' : '-rotate-90'
                      }`}
                    />
                  </button>

                  {profileOpen && (
                    <div className="mt-3 space-y-3 border-t border-zinc-100 pt-3">
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className={labelCls}>Nama Toko / Loket</label>
                          <input
                            value={profile.shopName}
                            onChange={(e) => setProfile((p) => ({ ...p, shopName: e.target.value }))}
                            placeholder="Mis. LOKET BERKAH"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>No. HP / WhatsApp</label>
                          <input
                            value={profile.phone}
                            onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))}
                            placeholder="0812-3456-7890"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>Alamat Toko</label>
                          <input
                            value={profile.address}
                            onChange={(e) => setProfile((p) => ({ ...p, address: e.target.value }))}
                            placeholder="Jl. Sudirman No. 12"
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>
                            Biaya Admin Default (otomatis dipakai di struk)
                          </label>
                          <CurrencyInput
                            zeroAsEmpty
                            value={profile.defaultAdminFee}
                            onChangeDigits={(digits) => {
                              const nextDef = Math.max(0, Math.round(Number(digits) || 0));
                              setProfile((p) => ({
                                ...p,
                                defaultAdminFee: nextDef,
                              }));
                              setData((d) => ({
                                ...d,
                                adminFee: nextDef,
                              }));
                            }}
                            placeholder="Mis. 2.500"
                            className={`${inputCls} text-right tabular-nums`}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className={labelCls}>Catatan Footer Struk</label>
                          <input
                            value={profile.footer}
                            onChange={(e) => setProfile((p) => ({ ...p, footer: e.target.value }))}
                            placeholder="Terima kasih!"
                            className={inputCls}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className={labelCls}>
                            Gemini API Key (Opsional — kosongkan untuk OCR lokal gratis)
                          </label>
                          <input
                            type="password"
                            value={geminiKey}
                            onChange={(e) => setGeminiKey(e.target.value)}
                            placeholder="AIza... (tersimpan lokal di browser ini saja)"
                            className={inputCls}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-zinc-600">
                        {[
                          { key: 'showHeader' as const, label: 'Header Toko' },
                          { key: 'showOrderMeta' as const, label: 'Ref & Tanggal' },
                          { key: 'showPlatform' as const, label: 'Platform (Shopee dll)' },
                          { key: 'showPaymentMethod' as const, label: 'Metode Bayar' },
                          { key: 'showStatus' as const, label: 'Badge Status' },
                          { key: 'showFooter' as const, label: 'Footer' },
                        ].map((opt) => (
                          <label key={opt.key} className="inline-flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={profile[opt.key]}
                              onChange={(e) => setProfile((p) => ({ ...p, [opt.key]: e.target.checked }))}
                              className="rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                            />
                            {opt.label}
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {mode === 'text' ? (
                  <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setDetailOpen((v) => !v)}
                      aria-expanded={detailOpen}
                      className="flex w-full items-center justify-between gap-2 text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText size={15} className="shrink-0 text-blue-600" />
                        <span className="truncate text-sm font-semibold text-zinc-900">
                          {data.kind === 'bill'
                            ? `Detail Tagihan (${data.serviceTitle || 'Tagihan'} · ${data.detailRows.length} baris)`
                            : `Detail Pesanan (${data.platform || 'Order'} · ${data.items.length} item)`}
                        </span>
                      </div>
                      <ChevronDown
                        size={15}
                        className={`shrink-0 text-zinc-400 transition-transform ${
                          detailOpen ? 'rotate-0' : '-rotate-90'
                        }`}
                      />
                    </button>

                    {detailOpen && (
                      <div className="mt-3 space-y-4 border-t border-zinc-100 pt-3">
                    {data.kind === 'bill' && (
                      <div>
                        <label className={labelCls}>Judul Layanan (AETRA, Tagihan PLN, BPJS, dll)</label>
                        <input
                          value={data.serviceTitle}
                          onChange={(e) => setData((d) => ({ ...d, serviceTitle: e.target.value }))}
                          placeholder="Mis. TAGIHAN PLN / AETRA TANGERANG"
                          className={inputCls}
                        />
                      </div>
                    )}

                    {/* Meta row */}
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <div>
                        <label className={labelCls}>No. Ref / Pesanan</label>
                        <input
                          value={data.orderNumber}
                          onChange={(e) => setData((d) => ({ ...d, orderNumber: e.target.value }))}
                          placeholder="Opsional"
                          className={inputCls}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className={labelCls}>Tanggal</label>
                        <input
                          type="date"
                          value={data.date}
                          onChange={(e) => setData((d) => ({ ...d, date: e.target.value }))}
                          className={`${inputCls} min-w-0 max-w-full appearance-none`}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className={labelCls}>Jam</label>
                        <input
                          type="time"
                          value={data.time}
                          onChange={(e) => setData((d) => ({ ...d, time: e.target.value }))}
                          className={`${inputCls} min-w-0 max-w-full appearance-none`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Status</label>
                        <Select
                          value={data.status}
                          onChange={(v) =>
                            setData((d) => ({ ...d, status: v as ThermalReceiptData['status'] }))
                          }
                          ariaLabel="Pilih status"
                          options={STATUS_OPTIONS}
                        />
                      </div>

                      {profile.showPlatform && (
                        <div>
                          <label className={labelCls}>Platform</label>
                          <Select
                            value={
                              PLATFORM_OPTIONS.some((o) => o.value === data.platform)
                                ? data.platform
                                : 'Lainnya'
                            }
                            onChange={(v) => setData((d) => ({ ...d, platform: v }))}
                            ariaLabel="Pilih platform"
                            options={PLATFORM_OPTIONS}
                          />
                        </div>
                      )}
                      {profile.showPaymentMethod && (
                        <div>
                          <label className={labelCls}>Metode Bayar</label>
                          <input
                            value={data.paymentMethod}
                            onChange={(e) => setData((d) => ({ ...d, paymentMethod: e.target.value }))}
                            placeholder="ShopeePay / Tunai"
                            className={inputCls}
                          />
                        </div>
                      )}
                    </div>

                    {/* Flexible Detail Rows for PPOB / Bills */}
                    {data.kind === 'bill' ? (
                      <div className="border-t border-zinc-100 pt-3">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-xs font-semibold text-zinc-900">
                            Baris Informasi ({data.detailRows.length}) — hapus yang tidak perlu
                          </span>
                          <button
                            type="button"
                            onClick={addDetailRow}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:border-blue-400 hover:text-blue-600"
                          >
                            <Plus size={12} /> Baris
                          </button>
                        </div>

                        <div className="space-y-2">
                          {data.detailRows.map((row) => (
                            <div
                              key={row.id}
                              className="grid grid-cols-[120px_1fr_32px] items-center gap-1.5 sm:grid-cols-[148px_1fr_32px]"
                            >
                              <input
                                value={row.label}
                                onChange={(e) => updateDetailRow(row.id, { label: e.target.value })}
                                placeholder="Label (mis. IDPEL)"
                                className={inputCls}
                              />
                              <input
                                value={row.value}
                                onChange={(e) => updateDetailRow(row.id, { value: e.target.value })}
                                placeholder="Isi (mis. 546401484816)"
                                className={inputCls}
                              />
                              <button
                                type="button"
                                onClick={() => removeDetailRow(row.id)}
                                aria-label="Hapus baris"
                                className="flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      /* Order Barang Items List */
                      <div className="space-y-3 border-t border-zinc-100 pt-3">
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                          <div>
                            <label className={labelCls}>Nama Penerima</label>
                            <input
                              value={data.customerName}
                              onChange={(e) => setData((d) => ({ ...d, customerName: e.target.value }))}
                              placeholder="Opsional"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Kurir</label>
                            <input
                              value={data.courier}
                              onChange={(e) => setData((d) => ({ ...d, courier: e.target.value }))}
                              placeholder="SPX / J&T / JNE"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Alamat Singkat</label>
                            <input
                              value={data.customerAddress}
                              onChange={(e) => setData((d) => ({ ...d, customerAddress: e.target.value }))}
                              placeholder="Opsional"
                              className={inputCls}
                            />
                          </div>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center justify-between">
                            <span className="text-xs font-semibold text-zinc-900">
                              Daftar Barang ({data.items.length})
                            </span>
                            <button
                              type="button"
                              onClick={addItem}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:border-blue-400 hover:text-blue-600"
                            >
                              <Plus size={12} /> Item
                            </button>
                          </div>

                          <div className="space-y-2">
                            {data.items.map((item) => (
                              <div
                                key={item.id}
                                className="grid grid-cols-[1fr_52px_92px_32px] items-center gap-1.5"
                              >
                                <input
                                  value={item.name}
                                  onChange={(e) => updateItem(item.id, { name: e.target.value })}
                                  placeholder="Nama barang"
                                  className={inputCls}
                                />
                                <input
                                  type="number"
                                  min={1}
                                  value={item.qty}
                                  onChange={(e) =>
                                    updateItem(item.id, { qty: Math.max(1, Number(e.target.value) || 1) })
                                  }
                                  className={`${inputCls} text-center tabular-nums`}
                                />
                                <CurrencyInput
                                  zeroAsEmpty
                                  value={item.price}
                                  onChangeDigits={(digits) =>
                                    updateItem(item.id, {
                                      price: Math.max(0, Math.round(Number(digits) || 0)),
                                    })
                                  }
                                  placeholder="Harga"
                                  className={`${inputCls} text-right tabular-nums`}
                                />
                                <button
                                  type="button"
                                  onClick={() => removeItem(item.id)}
                                  disabled={data.items.length <= 1}
                                  aria-label="Hapus item"
                                  className="flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Amounts & Quick Biaya Admin */}
                    <div className="space-y-2.5 border-t border-zinc-100 pt-3">
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                        {data.kind === 'bill' && (
                          <div>
                            <label className={labelCls}>Tagihan Pokok (Rp)</label>
                            <CurrencyInput
                              zeroAsEmpty
                              value={data.billAmount}
                              onChangeDigits={(digits) =>
                                setData((d) => ({
                                  ...d,
                                  billAmount: Math.max(0, Math.round(Number(digits) || 0)),
                                }))
                              }
                              placeholder="0"
                              className={`${inputCls} text-right tabular-nums`}
                            />
                          </div>
                        )}
                        <div>
                          <label className={labelCls}>Biaya Admin (Rp)</label>
                          <CurrencyInput
                            zeroAsEmpty
                            value={data.adminFee}
                            onChangeDigits={(digits) =>
                              setData((d) => ({
                                ...d,
                                adminFee: Math.max(0, Math.round(Number(digits) || 0)),
                              }))
                            }
                            placeholder="0"
                            className={`${inputCls} text-right tabular-nums`}
                          />
                        </div>
                        {data.kind === 'order' && (
                          <div>
                            <label className={labelCls}>Ongkir (Rp)</label>
                            <CurrencyInput
                              zeroAsEmpty
                              value={data.shippingFee}
                              onChangeDigits={(digits) =>
                                setData((d) => ({
                                  ...d,
                                  shippingFee: Math.max(0, Math.round(Number(digits) || 0)),
                                }))
                              }
                              placeholder="0"
                              className={`${inputCls} text-right tabular-nums`}
                            />
                          </div>
                        )}
                        <div>
                          <label className={labelCls}>
                            Diskon / Voucher (Rp){data.ignoreDiscount ? ' · diabaikan' : ''}
                          </label>
                          <CurrencyInput
                            zeroAsEmpty
                            value={data.discount}
                            onChangeDigits={(digits) =>
                              setData((d) => ({
                                ...d,
                                discount: Math.max(0, Math.round(Number(digits) || 0)),
                              }))
                            }
                            placeholder="0"
                            className={`${inputCls} text-right tabular-nums ${
                              data.ignoreDiscount ? 'opacity-60 line-through' : ''
                            }`}
                          />
                        </div>
                      </div>

                      {/* Receipt Admin & Discount Checkboxes */}
                      <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-medium text-zinc-700">
                            <input
                              type="checkbox"
                              checked={Boolean(data.includeReceiptAdminInTotal)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setProfile((p) => ({ ...p, includeReceiptAdminInTotal: checked }));
                                setData((d) => {
                                  const rAdmin = Math.max(0, d.receiptAdminFee ?? 0);
                                  const defAdmin = Math.max(0, profile.defaultAdminFee || 0);
                                  const nextAdmin = checked
                                    ? defAdmin > 0
                                      ? defAdmin
                                      : d.adminFee === rAdmin
                                        ? 0
                                        : d.adminFee
                                    : defAdmin > 0
                                      ? defAdmin
                                      : d.adminFee === 0 && rAdmin > 0
                                        ? rAdmin
                                        : d.adminFee;
                                  return {
                                    ...d,
                                    includeReceiptAdminInTotal: checked,
                                    adminFee: nextAdmin,
                                  };
                                });
                              }}
                              className="h-3.5 w-3.5 rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                            />
                            <span>Include biaya admin struk ke Total</span>
                            <InfoTooltip
                              align="left"
                              text="Jika dicentang dan hasil scan struk memiliki biaya admin bawaan, nominal admin struk digabung ke Tagihan/Subtotal lalu Biaya Admin memakai nominal default yang sudah di-set."
                            />
                          </label>
                          {(data.receiptAdminFee ?? 0) > 0 ? (
                            <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 tabular-nums">
                              Admin struk: {formatIDR(data.receiptAdminFee ?? 0)}
                            </span>
                          ) : profile.defaultAdminFee > 0 ? (
                            <span className="text-[10px] text-zinc-500 tabular-nums">
                              Default: {formatIDR(profile.defaultAdminFee)}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/70 pt-2">
                          <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-medium text-zinc-700">
                            <input
                              type="checkbox"
                              checked={Boolean(data.ignoreDiscount)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setProfile((p) => ({ ...p, ignoreDiscount: checked }));
                                setData((d) => ({ ...d, ignoreDiscount: checked }));
                              }}
                              className="h-3.5 w-3.5 rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                            />
                            <span>Ignore diskon / voucher</span>
                            <InfoTooltip
                              align="left"
                              text="Jika dicentang, diskon/voucher/koin pada struk diabaikan agar tidak memotong Total Bayar pelanggan dan tidak tampil di struk."
                            />
                          </label>
                          {data.discount > 0 && (
                            <span className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 tabular-nums">
                              Diskon struk: {formatIDR(data.discount)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Quick Admin Fee Presets */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-medium text-zinc-500">Admin cepat:</span>
                        {ADMIN_PRESETS.map((p) => (
                          <button
                            key={p.value}
                            type="button"
                            onClick={() => setData((d) => ({ ...d, adminFee: p.value }))}
                            className={`h-6 rounded-md border px-2 text-[10px] font-medium tabular-nums transition ${
                              data.adminFee === p.value
                                ? 'border-blue-600 bg-blue-50 text-blue-700'
                                : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                            }`}
                          >
                            {p.value === 0 ? 'Rp 0' : `Rp ${p.label}`}
                          </button>
                        ))}
                        <span className="mx-0.5 text-zinc-300">|</span>
                        {[1000, 2000].map((inc) => (
                          <button
                            key={inc}
                            type="button"
                            onClick={() => setData((d) => ({ ...d, adminFee: d.adminFee + inc }))}
                            className="h-6 rounded-md border border-dashed border-blue-300 bg-blue-50/40 px-2 text-[10px] font-medium text-blue-700 hover:bg-blue-50"
                          >
                            +{inc / 1000}rb
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 py-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-zinc-700">
                        <input
                          type="checkbox"
                          checked={data.autoTotal}
                          onChange={(e) =>
                            setData((d) => ({
                              ...d,
                              autoTotal: e.target.checked,
                              manualTotal: e.target.checked ? totals.computed : totals.grandTotal,
                            }))
                          }
                          className="rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                        />
                        Total Otomatis
                      </label>
                      {data.autoTotal ? (
                        <span className="text-sm font-bold text-zinc-950 tabular-nums">
                          {formatIDR(totals.grandTotal)}
                        </span>
                      ) : (
                        <CurrencyInput
                          zeroAsEmpty
                          value={data.manualTotal}
                          onChangeDigits={(digits) =>
                            setData((d) => ({
                              ...d,
                              manualTotal: Math.max(0, Math.round(Number(digits) || 0)),
                            }))
                          }
                          placeholder="Total manual"
                          className="h-8 w-36 rounded-md border border-zinc-200 bg-white px-2.5 text-right text-xs font-bold tabular-nums outline-none focus:border-blue-600"
                        />
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className={labelCls}>Catatan Tambahan (Opsional)</label>
                        <input
                          value={data.note}
                          onChange={(e) => setData((d) => ({ ...d, note: e.target.value }))}
                          placeholder="Mis. Simpan struk sebagai bukti sah"
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Footer Struk</label>
                        <input
                          value={profile.footer}
                          onChange={(e) => setProfile((p) => ({ ...p, footer: e.target.value }))}
                          placeholder="Terima kasih!"
                          className={inputCls}
                        />
                      </div>
                    </div>
                      </div>
                    )}
                  </section>
                ) : (
                  <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3">
                    <h3 className="text-sm font-semibold text-zinc-900">Pengaturan Cetak Gambar</h3>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
                      <input
                        type="checkbox"
                        checked={imgGrayscale}
                        onChange={(e) => setImgGrayscale(e.target.checked)}
                        className="rounded border-zinc-300 text-blue-600 focus:ring-blue-600"
                      />
                      Hitam-Putih Tajam (disarankan untuk kertas thermal)
                    </label>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
                          <span>Kontras</span>
                          <span className="font-semibold text-zinc-800 tabular-nums">{imgContrast}%</span>
                        </div>
                        <input
                          type="range"
                          min={80}
                          max={250}
                          value={imgContrast}
                          onChange={(e) => setImgContrast(Number(e.target.value))}
                          className="w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
                          <span>Kecerahan</span>
                          <span className="font-semibold text-zinc-800 tabular-nums">{imgBrightness}%</span>
                        </div>
                        <input
                          type="range"
                          min={70}
                          max={150}
                          value={imgBrightness}
                          onChange={(e) => setImgBrightness(Number(e.target.value))}
                          className="w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Header Opsional</label>
                        <input
                          value={imgHeader}
                          onChange={(e) => setImgHeader(e.target.value)}
                          placeholder="Mis. LOKET SAYA"
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Footer Opsional</label>
                        <input
                          value={imgFooter}
                          onChange={(e) => setImgFooter(e.target.value)}
                          placeholder="Terima kasih!"
                          className={inputCls}
                        />
                      </div>
                    </div>
                  </section>
                )}
              </div>

              {/* Right: Sticky Thermal Preview & Print Controls */}
              <aside className="space-y-3 xl:sticky xl:top-20 xl:self-start">
                <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-xs font-medium">
                      {(['58', '80'] as ThermalPaperWidth[]).map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => setPaperWidth(w)}
                          className={`rounded-sm px-2.5 py-1 transition ${
                            paperWidth === w ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
                          }`}
                        >
                          {w}mm
                        </button>
                      ))}
                    </div>

                    {mode === 'text' && (
                      <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-[11px] font-medium">
                        {(
                          [
                            { k: 'sm', l: 'S' },
                            { k: 'md', l: 'M' },
                            { k: 'lg', l: 'L' },
                          ] as Array<{ k: ThermalFontSize; l: string }>
                        ).map((f) => (
                          <button
                            key={f.k}
                            type="button"
                            onClick={() => setFontSize(f.k)}
                            className={`rounded-sm px-2 py-1 transition ${
                              fontSize === f.k ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
                            }`}
                          >
                            {f.l}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Authentic WYSIWYG Thermal Paper Preview */}
                  <div className="flex justify-center overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-100 p-3">
                    {mode === 'text' ? (
                      <div
                        data-preserve-theme="true"
                        className={`${previewWidthClass} shrink-0 rounded-xs border border-zinc-300 bg-white px-3 py-3.5 font-mono leading-snug text-black shadow-sm ${previewTextSize} ${
                          bAll ? 'font-bold' : 'font-normal'
                        }`}
                      >
                        {profile.showHeader && (
                          <>
                            <div className="text-center">
                              {profile.shopName && (
                                <div className="text-[1.15em] font-extrabold tracking-wide uppercase">
                                  {profile.shopName}
                                </div>
                              )}
                              {profile.address && <div className="break-words">{profile.address}</div>}
                              {profile.phone && <div>Telp/WA: {profile.phone}</div>}
                            </div>
                            <div className="my-1.5 border-t-2 border-black" />
                          </>
                        )}

                        {data.kind === 'bill' && data.serviceTitle.trim() && (
                          <>
                            <div
                              className={`my-0.5 text-center text-[1.05em] uppercase ${
                                data.boldTitle || bAll ? 'font-extrabold' : ''
                              }`}
                            >
                              {data.serviceTitle}
                            </div>
                            <div className="my-1.5 border-t border-dashed border-black" />
                          </>
                        )}

                        {profile.showOrderMeta && (
                          <>
                            {profile.showPlatform && data.platform && (
                              <div className="flex justify-between gap-2">
                                <span>Platform</span>
                                <span className="truncate">{data.platform}</span>
                              </div>
                            )}
                            {data.orderNumber && (
                              <div className="flex justify-between gap-2">
                                <span className="shrink-0">No. Ref</span>
                                <span className="max-w-[65%] break-all text-right">{data.orderNumber}</span>
                              </div>
                            )}
                            <div className="flex justify-between gap-2">
                              <span>Tanggal</span>
                              <span className="whitespace-nowrap">
                                {data.date} {data.time}
                              </span>
                            </div>
                            {data.kind === 'order' && data.courier && (
                              <div className="flex justify-between gap-2">
                                <span>Kurir</span>
                                <span className="truncate">{data.courier}</span>
                              </div>
                            )}
                            {profile.showPaymentMethod && data.paymentMethod && (
                              <div className="flex justify-between gap-2">
                                <span>Bayar</span>
                                <span className="truncate">{data.paymentMethod}</span>
                              </div>
                            )}
                            <div className="my-1.5 border-t border-dashed border-black" />
                          </>
                        )}

                        {data.kind === 'bill' ? (
                          <>
                            <div className="space-y-0.5">
                              {data.detailRows
                                .filter((r) => r.label.trim() || r.value.trim())
                                .map((r) => (
                                  <div
                                    key={r.id}
                                    className={`flex items-start justify-between gap-2 ${
                                      r.bold || bAll ? 'font-extrabold' : ''
                                    }`}
                                  >
                                    <span className="shrink-0">{r.label}</span>
                                    <span className="max-w-[62%] break-words text-right">{r.value}</span>
                                  </div>
                                ))}
                            </div>
                            <div className="my-1.5 border-t border-dashed border-black" />
                            <div
                              className={`flex justify-between gap-2 tabular-nums ${
                                data.boldAmounts || bAll ? 'font-extrabold' : ''
                              }`}
                            >
                              <span>Tagihan</span>
                              <span className="whitespace-nowrap">Rp{formatNumber(totals.subtotal)}</span>
                            </div>
                          </>
                        ) : (
                          <>
                            {profile.showCustomer && (data.customerName || data.customerAddress) && (
                              <>
                                <div className="break-words text-[0.95em]">
                                  {data.customerName && (
                                    <div>
                                      <strong>Penerima:</strong> {data.customerName}
                                    </div>
                                  )}
                                  {data.customerAddress && <div>{data.customerAddress}</div>}
                                </div>
                                <div className="my-1.5 border-t border-dashed border-black" />
                              </>
                            )}
                            <div className="space-y-1">
                              {data.items.map((it) => {
                                const qty = Math.max(0, it.qty);
                                const price = Math.max(0, it.price);
                                return (
                                  <div key={it.id} className={it.bold || bAll ? 'font-extrabold' : ''}>
                                    <div className="break-words">{it.name || 'Item'}</div>
                                    <div className="flex justify-between gap-2 tabular-nums">
                                      <span>
                                        {qty} x {formatNumber(price)}
                                      </span>
                                      <span className="whitespace-nowrap">
                                        Rp{formatNumber(qty * price)}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                            <div className="my-1.5 border-t border-dashed border-black" />
                            <div
                              className={`flex justify-between gap-2 tabular-nums ${
                                data.boldAmounts || bAll ? 'font-extrabold' : ''
                              }`}
                            >
                              <span>Subtotal</span>
                              <span className="whitespace-nowrap">Rp{formatNumber(totals.subtotal)}</span>
                            </div>
                          </>
                        )}

                        {data.shippingFee > 0 && (
                          <div
                            className={`flex justify-between gap-2 tabular-nums ${
                              data.boldAmounts || bAll ? 'font-extrabold' : ''
                            }`}
                          >
                            <span>Ongkir</span>
                            <span className="whitespace-nowrap">Rp{formatNumber(data.shippingFee)}</span>
                          </div>
                        )}
                        {data.adminFee > 0 && (
                          <div
                            className={`flex justify-between gap-2 tabular-nums ${
                              data.boldAmounts || bAll ? 'font-extrabold' : ''
                            }`}
                          >
                            <span>Biaya Admin</span>
                            <span className="whitespace-nowrap">Rp{formatNumber(data.adminFee)}</span>
                          </div>
                        )}
                        {totals.effectiveDiscount > 0 && (
                          <div
                            className={`flex justify-between gap-2 tabular-nums ${
                              data.boldAmounts || bAll ? 'font-extrabold' : ''
                            }`}
                          >
                            <span>Diskon/Voucher</span>
                            <span className="whitespace-nowrap">-Rp{formatNumber(totals.effectiveDiscount)}</span>
                          </div>
                        )}
                        <div className="my-1.5 border-t-2 border-black" />
                        <div
                          className={`flex justify-between gap-2 text-[1.12em] tabular-nums ${
                            data.boldTotal || bAll ? 'font-extrabold' : ''
                          }`}
                        >
                          <span>TOTAL BAYAR</span>
                          <span className="whitespace-nowrap">Rp{formatNumber(totals.grandTotal)}</span>
                        </div>
                        <div className="my-1.5 border-t-2 border-black" />

                        {profile.showStatus && (
                          <div className="my-1.5 text-center">
                            <span
                              className={`inline-block border border-black px-2 py-0.5 ${
                                data.boldStatus || bAll ? 'font-extrabold' : ''
                              }`}
                            >
                              {data.status}
                            </span>
                          </div>
                        )}

                        {data.note && (
                          <div className="mt-1 break-words text-[0.9em]">
                            <strong>Catatan:</strong> {data.note}
                          </div>
                        )}

                        {profile.showFooter && profile.footer && (
                          <div
                            className={`mt-2.5 break-words text-center text-[0.9em] ${
                              data.boldFooter || bAll ? 'font-extrabold' : ''
                            }`}
                          >
                            {profile.footer}
                          </div>
                        )}
                      </div>
                    ) : previewUrl ? (
                      <div
                        data-preserve-theme="true"
                        className={`${previewWidthClass} shrink-0 rounded-xs border border-zinc-300 bg-white p-2 text-center font-mono text-[10px] text-black shadow-sm`}
                      >
                        {imgHeader && <div className="mb-1 break-words font-bold">{imgHeader}</div>}
                        <img
                          src={previewUrl}
                          alt="Preview cetak thermal"
                          className="block h-auto w-full"
                          style={{
                            filter: `${imgGrayscale ? 'grayscale(100%) ' : ''}contrast(${imgContrast}%) brightness(${imgBrightness}%)`,
                          }}
                        />
                        {imgFooter && <div className="mt-1 break-words font-bold">{imgFooter}</div>}
                      </div>
                    ) : (
                      <div className="flex h-44 w-full flex-col items-center justify-center text-center text-xs text-zinc-400">
                        <ImageIcon size={24} className="mb-1.5 opacity-60" />
                        <p>Upload screenshot dulu untuk preview cetak gambar.</p>
                      </div>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="space-y-2">
                    {mode === 'text' ? (
                      <>
                        {/* Direct Bluetooth ESC/POS Panel */}
                        <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="flex items-center gap-1.5 font-medium text-zinc-700 truncate">
                              {btName ? (
                                <>
                                  <BluetoothConnected size={13} className="shrink-0 text-emerald-600" />
                                  <span className="truncate text-emerald-700">{btName}</span>
                                </>
                              ) : (
                                <>
                                  <Bluetooth size={13} className="shrink-0 text-zinc-400" />
                                  <span>Bluetooth Belum Terhubung</span>
                                </>
                              )}
                            </span>
                            {btName ? (
                              <button
                                type="button"
                                onClick={() => {
                                  disconnectBluetoothPrinter();
                                  setBtName(null);
                                  setBtMsg(null);
                                }}
                                className="shrink-0 text-[10px] font-medium text-rose-600 hover:underline"
                              >
                                Putus
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={btBusy}
                                onClick={() => void handleConnectBt()}
                                className="shrink-0 text-[10px] font-semibold text-blue-600 hover:underline disabled:opacity-50"
                              >
                                Hubungkan
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={btBusy}
                            onClick={() => void handlePrintBt(profile, data, paperWidth, fontSize, true)}
                            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:opacity-50"
                          >
                            {btBusy ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Bluetooth size={14} />
                            )}
                            Cetak Bluetooth ({paperWidth}mm)
                          </button>

                          {!btSupported && (
                            <p className="text-[10px] leading-snug text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1.5">
                              Di <strong>iPhone</strong>, buka halaman ini lewat app gratis{' '}
                              <strong>Bluefy (Web BLE Browser)</strong> di App Store agar bisa cetak
                              langsung via Bluetooth tanpa langganan. Di Safari biasa, pakai{' '}
                              <strong>Unduh PNG</strong> atau <strong>Salin Teks</strong>.
                            </p>
                          )}

                          {btMsg && (
                            <p
                              className={`text-[10px] leading-snug rounded-md border px-2 py-1 ${
                                btMsg.ok
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-rose-200 bg-rose-50 text-rose-700'
                              }`}
                            >
                              {btMsg.text}
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={handlePrintText}
                            className="flex h-8 items-center justify-center gap-1 rounded-md border border-zinc-200 bg-white text-[11px] font-medium text-zinc-800 shadow-2xs transition hover:bg-zinc-50"
                          >
                            <Printer size={13} /> Print Dialog
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleDownloadPng(
                                'preview',
                                profile,
                                data,
                                paperWidth,
                                fontSize,
                                true
                              )
                            }
                            className={`flex h-8 items-center justify-center gap-1 rounded-md border text-[11px] font-medium shadow-2xs transition active:scale-[0.97] ${
                              downloadedId === 'preview'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'
                            }`}
                          >
                            {downloadedId === 'preview' ? (
                              <Check size={13} className="text-emerald-600" />
                            ) : (
                              <Download size={13} />
                            )}
                            {downloadedId === 'preview' ? 'Terunduh!' : 'Unduh PNG'}
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyPlainText('preview', profile, data, paperWidth, true)}
                            className={`flex h-8 items-center justify-center gap-1 rounded-md border text-[11px] font-medium shadow-2xs transition active:scale-[0.97] ${
                              copiedId === 'preview'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'
                            }`}
                          >
                            {copiedId === 'preview' ? (
                              <Check size={13} className="text-emerald-600" />
                            ) : (
                              <Copy size={13} />
                            )}
                            {copiedId === 'preview' ? 'Tersalin!' : 'Salin Teks'}
                          </button>
                          <button
                            type="button"
                            disabled={sharingId === 'preview'}
                            onClick={() =>
                              void handleShareTextPng(
                                'preview',
                                profile,
                                data,
                                paperWidth,
                                fontSize,
                                true
                              )
                            }
                            className="flex h-8 items-center justify-center gap-1 rounded-md border border-blue-200 bg-blue-50 text-[11px] font-semibold text-blue-700 shadow-2xs transition hover:bg-blue-100 active:scale-[0.97] disabled:opacity-50"
                          >
                            {sharingId === 'preview' ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Share2 size={13} />
                            )}
                            Share WA
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={!previewUrl}
                          onClick={handlePrintImage}
                          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:opacity-40"
                        >
                          <Printer size={15} /> Cetak Gambar ({paperWidth}mm)
                        </button>
                        <button
                          type="button"
                          disabled={!previewUrl || sharingId === 'preview-img'}
                          onClick={() => void handleShareImageMode()}
                          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 text-xs font-semibold text-blue-700 shadow-2xs transition hover:bg-blue-100 active:scale-[0.97] disabled:opacity-40"
                        >
                          {sharingId === 'preview-img' ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Share2 size={13} />
                          )}
                          Share Gambar ke WA
                        </button>
                      </>
                    )}
                    <p className="text-center text-[10px] leading-relaxed text-zinc-400">
                      Otomatis masuk <strong>Riwayat</strong> saat Share, Cetak, Unduh PNG, atau Salin.
                    </p>
                  </div>
                </section>
              </aside>
            </div>
          </div>
        )}
      </main>

      {shareModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]"
          onClick={closeShareModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-sm flex-col rounded-xl border border-zinc-200 bg-white p-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <Share2 size={14} className="shrink-0 text-blue-600" />
                <h3 className="truncate text-xs font-semibold text-zinc-950">
                  Kirim Gambar Struk ke WhatsApp
                </h3>
                <InfoTooltip
                  align="left"
                  text="WhatsApp Desktop Windows tidak selalu membaca Web Clipboard API. Klik Kanan gambar lalu pilih 'Salin Gambar / Copy Image', atau tarik (drag) gambar langsung ke chat WhatsApp Desktop."
                />
              </div>
              <button
                type="button"
                onClick={closeShareModal}
                className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                aria-label="Tutup"
              >
                <X size={15} />
              </button>
            </div>

            <div className="mt-3 overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-100/70 p-3 flex justify-center">
              <img
                src={shareModal.objectUrl}
                alt={shareModal.filename}
                draggable
                className="max-w-full rounded border border-zinc-200 bg-white shadow-xs"
              />
            </div>

            <p className="mt-2.5 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-blue-800">
              <strong>WA Desktop:</strong> Klik Kanan gambar → <strong>Salin Gambar</strong> lalu{' '}
              <code>Ctrl+V</code> di WA, atau <strong>Drag</strong> gambar ke jendela WA.
            </p>

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const a = document.createElement('a');
                  a.href = shareModal.objectUrl;
                  a.download = shareModal.filename;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  showToast(`PNG diunduh: ${shareModal.filename}`, 'ok');
                }}
                className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Download size={13} /> Unduh PNG
              </button>
              {typeof navigator !== 'undefined' &&
                typeof navigator.share === 'function' &&
                (!navigator.canShare || navigator.canShare({ files: [shareModal.file] })) && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator
                        .share({ files: [shareModal.file], title: shareModal.filename.replace(/\.png$/i, '') })
                        .catch(() => undefined);
                    }}
                    className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-white text-xs font-medium text-zinc-800 hover:bg-zinc-50"
                  >
                    <Share2 size={13} /> Share OS
                  </button>
                )}
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          data-preserve-theme="true"
          className={`fixed bottom-20 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium shadow-lg lg:bottom-6 ${
            toast.tone === 'err' ? 'thermal-toast-err' : 'thermal-toast'
          }`}
        >
          {toast.tone === 'ok' && <Check size={14} className="shrink-0 text-emerald-400" />}
          <span className="truncate">{toast.text}</span>
        </div>
      )}
    </div>
  );
}
