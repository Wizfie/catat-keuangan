import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { AVAILABLE_ICON_NAMES, IconBadge } from '../components/IconBadge';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select } from '../components/Select';
import { SwipeableRow } from '../components/SwipeableRow';
import { useFinanceStore } from '../store/useFinanceStore';
import type { Category, CategoryType } from '../types/finance';

const COLORS = [
  '#2563eb',
  '#0284c7',
  '#3b82f6',
  '#6366f1',
  '#f97316',
  '#eab308',
  '#ec4899',
  '#ef4444',
  '#8b5cf6',
  '#10b981',
];

export function CategoriesView() {
  const {
    categories,
    isMobileLayout,
    addCategory,
    updateCategory,
    deleteCategory,
    addSubCategory,
    renameSubCategory,
    deleteSubCategory,
  } = useFinanceStore();

  const [tab, setTab] = useState<CategoryType>('expense');
  const [showForm, setShowForm] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('Tag');
  const [color, setColor] = useState('#2563eb');
  const [initialSubs, setInitialSubs] = useState('');

  const [subInputs, setSubInputs] = useState<Record<string, string>>({});
  const [editingSub, setEditingSub] = useState<{ catId: string; subId: string; value: string } | null>(null);

  const filtered = categories.filter((c) => c.type === tab);

  const openCreate = () => {
    setEditingCatId(null);
    setName('');
    setIcon('Tag');
    setColor('#2563eb');
    setInitialSubs('');
    setShowForm(true);
  };

  const openEdit = (cat: Category) => {
    setEditingCatId(cat.id);
    setName(cat.name);
    setIcon(cat.icon);
    setColor(cat.color);
    setInitialSubs('');
    setShowForm(true);
  };

  const handleSaveCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    if (editingCatId) {
      updateCategory(editingCatId, { name: name.trim(), icon, color });
    } else {
      const subs = initialSubs
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s, idx) => ({ id: `sub_${Date.now()}_${idx}`, name: s }));

      addCategory({
        name: name.trim(),
        type: tab,
        icon,
        color,
        subCategories: subs,
      });
    }

    setName('');
    setInitialSubs('');
    setEditingCatId(null);
    setShowForm(false);
  };

  const inputCls =
    'h-9 rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground shadow-2xs outline-none focus:border-primary focus:ring-2 focus:ring-ring/15';

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border bg-card p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <h2 className="text-base font-semibold tracking-tight text-foreground">Kategori & Sub-Kategori</h2>
            <InfoTooltip
              align="left"
              text={
                isMobileLayout
                  ? 'Geser kiri atau tekan lama kartu kategori untuk edit/hapus. Klik sub-kategori untuk rename, atau tekan × untuk hapus.'
                  : 'Tambah, edit, atau hapus kategori. Klik nama sub-kategori untuk mengubah nama, atau ikon × untuk menghapus.'
              }
            />
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-2xs transition hover:bg-primary-hover"
          >
            <Plus size={14} /> Kategori Baru
          </button>
        </div>

        <div className="mt-4 inline-flex rounded-md bg-muted p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab('expense')}
            className={`rounded-sm px-3.5 py-1.5 transition ${
              tab === 'expense' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
            }`}
          >
            Pengeluaran ({categories.filter((c) => c.type === 'expense').length})
          </button>
          <button
            type="button"
            onClick={() => setTab('income')}
            className={`rounded-sm px-3.5 py-1.5 transition ${
              tab === 'income' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground'
            }`}
          >
            Pemasukan ({categories.filter((c) => c.type === 'income').length})
          </button>
        </div>
      </section>

      {showForm && (
        <form onSubmit={handleSaveCategory} className="rounded-xl border border-border bg-card p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-border-subtle pb-2">
            <h3 className="text-sm font-semibold text-foreground">
              {editingCatId
                ? 'Edit Kategori'
                : `Tambah Kategori ${tab === 'expense' ? 'Pengeluaran' : 'Pemasukan'}`}
            </h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-subtle-foreground hover:text-foreground">
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama kategori (misal: Olahraga)"
              className={inputCls}
            />
            {!editingCatId && (
              <input
                value={initialSubs}
                onChange={(e) => setInitialSubs(e.target.value)}
                placeholder="Sub-kategori awal, pisahkan koma (Gym, Lari)"
                className={inputCls}
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Select
              value={icon}
              onChange={setIcon}
              fullWidth={false}
              minWidthClass="min-w-[168px]"
              menuMinWidth={200}
              ariaLabel="Pilih ikon kategori"
              options={AVAILABLE_ICON_NAMES.map((ic) => ({
                value: ic,
                label: ic,
                icon: <IconBadge name={ic} color={color} size="xs" />,
              }))}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`h-5 w-5 rounded-full ${color === c ? 'ring-2 ring-foreground ring-offset-2 ring-offset-card' : ''}`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <button
              type="submit"
              className="ml-auto h-8 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Simpan
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {filtered.map((cat) => (
          <SwipeableRow
            key={cat.id}
            enabled={isMobileLayout}
            itemLabel={`Kategori ${cat.name}`}
            onEdit={() => openEdit(cat)}
            onDelete={() => deleteCategory(cat.id)}
            className="border border-border shadow-2xs"
          >
            <div className="group bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <IconBadge name={cat.icon} color={cat.color} />
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-foreground">{cat.name}</h3>
                    <p className="text-[11px] text-subtle-foreground">{cat.subCategories.length} sub-kategori</p>
                  </div>
                </div>
                {!isMobileLayout && (
                  <div className="flex items-center gap-0.5 shrink-0 opacity-0 transition group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => openEdit(cat)}
                      className="rounded-md p-1.5 text-subtle-foreground hover:bg-muted hover:text-foreground"
                      aria-label={`Edit kategori ${cat.name}`}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCategory(cat.id)}
                      className="rounded-md p-1.5 text-subtle-foreground hover:bg-expense-soft hover:text-expense"
                      aria-label={`Hapus kategori ${cat.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {cat.subCategories.map((sub) => {
                  const isEditingThis =
                    editingSub?.catId === cat.id && editingSub.subId === sub.id;

                  if (isEditingThis) {
                    return (
                      <form
                        key={sub.id}
                        onSubmit={(e) => {
                          e.preventDefault();
                          renameSubCategory(cat.id, sub.id, editingSub.value);
                          setEditingSub(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-primary bg-primary-soft/60 px-2 py-0.5"
                      >
                        <input
                          autoFocus
                          value={editingSub.value}
                          onChange={(e) => setEditingSub({ ...editingSub, value: e.target.value })}
                          className="w-28 bg-transparent text-xs font-medium text-foreground outline-none"
                        />
                        <button type="submit" className="text-primary" aria-label="Simpan sub-kategori">
                          <Check size={12} />
                        </button>
                        <button type="button" onClick={() => setEditingSub(null)} className="text-subtle-foreground">
                          <X size={12} />
                        </button>
                      </form>
                    );
                  }

                  return (
                    <span
                      key={sub.id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-medium text-foreground"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingSub({ catId: cat.id, subId: sub.id, value: sub.name });
                        }}
                        title="Klik untuk ubah nama sub-kategori"
                        className="hover:text-primary"
                      >
                        {sub.name}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteSubCategory(cat.id, sub.id);
                        }}
                        className="text-subtle-foreground hover:text-expense"
                        aria-label={`Hapus sub-kategori ${sub.name}`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  );
                })}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const val = subInputs[cat.id] ?? '';
                  if (!val.trim()) return;
                  addSubCategory(cat.id, val);
                  setSubInputs((prev) => ({ ...prev, [cat.id]: '' }));
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                className="mt-3 flex gap-1.5 border-t border-border-subtle pt-3"
              >
                <input
                  value={subInputs[cat.id] ?? ''}
                  onChange={(e) => setSubInputs((prev) => ({ ...prev, [cat.id]: e.target.value }))}
                  placeholder="Tambah sub-kategori..."
                  className="h-8 flex-1 rounded-md border border-input bg-card px-2.5 text-xs text-foreground outline-none focus:border-primary"
                />
                <button
                  type="submit"
                  className="h-8 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground shadow-2xs transition hover:border-primary hover:bg-primary hover:text-primary-foreground"
                >
                  + Sub
                </button>
              </form>
            </div>
          </SwipeableRow>
        ))}
      </div>
    </div>
  );
}
