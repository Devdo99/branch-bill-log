import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import AppShell from "@/components/AppShell";
import { useAuth } from "@/contexts/AuthContext";
import { useBranch } from "@/contexts/BranchContext";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { formatRupiah } from "@/lib/format";
import { Camera, Check, CloudOff, RefreshCw, Store, Upload } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import {
  deleteEditingDraft,
  DRAFTS_CHANGED_EVENT,
  editingDraftKey,
  getEditingDraft,
  hasDraftContent,
  isTemporaryBackendFailure,
  listQueuedInvoiceDrafts,
  LocalInvoiceDraft,
  queueInvoiceDraft,
  saveEditingDraft,
} from "@/lib/localInvoiceDrafts";
import { z } from "zod";

const schema = z.object({
  invoice_date: z.string().min(1),
  supplier: z.string().trim().min(1).max(100),
  item_name: z.string().trim().min(1).max(200),
  qty: z.number().positive(),
  price: z.number().nonnegative(),
});

const createEmptyForm = () => ({
  invoice_date: new Date().toISOString().slice(0, 10),
  supplier: "", item_name: "", qty: "1", price: "0",
});

function safeFileExtension(fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  return extension || "jpg";
}

export default function KasirInputNota() {
  const { user } = useAuth();
  const { cashierBranch } = useBranch();
  const cashierBranchId = cashierBranch?.id;
  const nav = useNavigate();

  const [form, setForm] = useState(createEmptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [restoredScope, setRestoredScope] = useState<string | null>(null);
  const [queuedDrafts, setQueuedDrafts] = useState<LocalInvoiceDraft[]>([]);
  const [suppliers, setSuppliers] = useState<{ id: string; name: string; items: string | null }[]>([]);
  const [supplierMode, setSupplierMode] = useState<"select" | "new">("select");
  const [itemInputMode, setItemInputMode] = useState<"select" | "text">("text");
  const scopeKey = user && cashierBranch ? `${user.id}:${cashierBranch.id}` : "";
  const scopeReady = Boolean(scopeKey && restoredScope === scopeKey);

  useEffect(() => {
    if (!cashierBranchId) { setSuppliers([]); return; }
    let active = true;
    void supabase.from("suppliers").select("id, name, items").eq("branch_id", cashierBranchId).order("name")
      .then((res) => {
        if (active) setSuppliers((res.data ?? []) as { id: string; name: string; items: string | null }[]);
      })
      .catch(() => { if (active) setSuppliers([]); });
    return () => { active = false; };
  }, [cashierBranchId]);

  useEffect(() => {
    if (!user?.id || !cashierBranchId) {
      setRestoredScope(null);
      setQueuedDrafts([]);
      return;
    }
    const scope = `${user.id}:${cashierBranchId}`;
    let active = true;
    setRestoredScope(null);
    setForm(createEmptyForm());
    setPhoto(null);
    setFieldErrors({});
    void (async () => {
      try {
        const [draft, queued] = await Promise.all([
          getEditingDraft(user.id, cashierBranchId),
          listQueuedInvoiceDrafts(user.id, cashierBranchId),
        ]);
        if (!active) return;
        setQueuedDrafts(queued);
        if (draft) {
          setForm(draft.form);
          setSupplierMode(draft.form.supplier ? "new" : "select");
          setItemInputMode("text");
          if (draft.photo) {
            setPhoto(new File([draft.photo.blob], draft.photo.fileName, {
              type: draft.photo.mimeType || draft.photo.blob.type,
              lastModified: draft.photo.lastModified,
            }));
          }
        }
        setRestoredScope(scope);
      } catch {
        if (!active) return;
        setSaveState("error");
        setRestoredScope(scope);
      }
    })();
    return () => { active = false; };
  }, [user?.id, cashierBranchId]);

  useEffect(() => {
    if (!photo) { setPreview(null); return; }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  useEffect(() => {
    if (!user?.id || !cashierBranchId) return;
    let active = true;
    const refreshQueuedDrafts = () => {
      void listQueuedInvoiceDrafts(user.id, cashierBranchId)
        .then((drafts) => { if (active) setQueuedDrafts(drafts); })
        .catch(() => { if (active) setQueuedDrafts([]); });
    };
    refreshQueuedDrafts();
    window.addEventListener(DRAFTS_CHANGED_EVENT, refreshQueuedDrafts);
    return () => {
      active = false;
      window.removeEventListener(DRAFTS_CHANGED_EVENT, refreshQueuedDrafts);
    };
  }, [user?.id, cashierBranchId]);

  useEffect(() => {
    if (!scopeReady || !user || !cashierBranch || saving) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        if (!hasDraftContent(form, photo)) {
          await deleteEditingDraft(user.id, cashierBranch.id);
          if (active) setSaveState("idle");
          return;
        }
        if (active) setSaveState("saving");
        const existing = await getEditingDraft(user.id, cashierBranch.id);
        const now = new Date().toISOString();
        await saveEditingDraft({
          key: editingDraftKey(user.id, cashierBranch.id),
          ownerId: user.id,
          branchId: cashierBranch.id,
          invoiceId: "",
          state: "editing",
          form: { ...form },
          photo: photo ? {
            blob: photo.slice(0, photo.size, photo.type),
            fileName: photo.name,
            mimeType: photo.type,
            lastModified: photo.lastModified,
          } : null,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        });
        if (active) setSaveState("saved");
      } catch {
        if (active) setSaveState("error");
      }
    }, 500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [scopeReady, user?.id, cashierBranchId, form, photo, saving]);

  useEffect(() => {
    const selectedSupplier = suppliers.find((supplier) => supplier.name === form.supplier);
    const items = selectedSupplier?.items ? selectedSupplier.items.split(",").map((item) => item.trim()).filter(Boolean) : [];
    if (items.length > 0) {
      setItemInputMode("select");
      setForm((current) => ({
        ...current,
        item_name: items.includes(current.item_name) ? current.item_name : items[0],
      }));
    } else {
      setItemInputMode("text");
    }
  }, [form.supplier, suppliers]);

  const total = (Number(form.qty) || 0) * (Number(form.price) || 0);
  const draftHasContent = hasDraftContent(form, photo);
  const currentSupplier = suppliers.find((supplier) => supplier.name === form.supplier);
  const predefinedItems = currentSupplier?.items
    ? currentSupplier.items.split(",").map((item) => item.trim()).filter(Boolean)
    : [];

  const formatThousands = (value: string) => {
    const digits = value.replace(/\D/g, "");
    return digits ? Number(digits).toLocaleString("id-ID") : "";
  };
  const clearErr = (key: string) => setFieldErrors((previous) => {
    const next = { ...previous };
    delete next[key];
    return next;
  });
  const err = (key: string) => fieldErrors[key]
    ? <p className="text-xs font-medium text-destructive">{fieldErrors[key]}</p>
    : null;

  const makeQueuedDraft = (invoiceId: string, parsedForm: z.infer<typeof schema>): LocalInvoiceDraft => {
    if (!user || !cashierBranch) throw new Error("Akun atau cabang kasir tidak tersedia.");
    const now = new Date().toISOString();
    return {
      key: `queued:${invoiceId}`,
      ownerId: user.id,
      branchId: cashierBranch.id,
      invoiceId,
      state: "queued",
      form: {
        invoice_date: parsedForm.invoice_date,
        supplier: parsedForm.supplier,
        item_name: parsedForm.item_name,
        qty: String(parsedForm.qty),
        price: String(parsedForm.price),
      },
      photo: photo ? {
        blob: photo.slice(0, photo.size, photo.type),
        fileName: photo.name,
        mimeType: photo.type,
        lastModified: photo.lastModified,
      } : null,
      createdAt: now,
      updatedAt: now,
    };
  };

  const resetAfterQueue = () => {
    setForm(createEmptyForm());
    setPhoto(null);
    setFieldErrors({});
    setSupplierMode(suppliers.length ? "select" : "new");
    setItemInputMode("text");
    setSaveState("idle");
  };

  const onPhoto = (file: File | null) => setPhoto(file);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !cashierBranch || !scopeReady) return;
    const parsed = schema.safeParse({
      invoice_date: form.invoice_date,
      supplier: form.supplier,
      item_name: form.item_name,
      qty: Number(form.qty),
      price: Number(form.price),
    });
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      parsed.error.issues.forEach((issue) => {
        const path = issue.path[0];
        if (typeof path === "string") errors[path] = issue.message;
      });
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    const invoiceId = crypto.randomUUID();
    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("offline");

      let photoPath: string | null = null;
      if (photo) {
        photoPath = `${cashierBranch.id}/${user.id}-${invoiceId}.${safeFileExtension(photo.name)}`;
        const { error: uploadError } = await supabase.storage.from("nota-photos").upload(photoPath, photo, { upsert: true });
        if (uploadError) throw uploadError;
      }
      const { data: insertedInvoice, error } = await supabase.from("invoices").insert({
        id: invoiceId,
        branch_id: cashierBranch.id,
        invoice_date: parsed.data.invoice_date,
        supplier: parsed.data.supplier,
        item_name: parsed.data.item_name,
        qty: parsed.data.qty,
        price: parsed.data.price,
        total: parsed.data.qty * parsed.data.price,
        photo_path: photoPath,
        created_by: user.id,
      }).select().maybeSingle();
      if (error) throw error;

      await deleteEditingDraft(user.id, cashierBranch.id);
      try {
        const { loadGSheetsConfig, syncToGSheets } = await import("@/lib/gsheets");
        const config = loadGSheetsConfig();
        if (config.enabled && config.webhookUrl && insertedInvoice) {
          syncToGSheets([{
            id: insertedInvoice.id,
            branch_name: cashierBranch.name,
            invoice_date: insertedInvoice.invoice_date,
            supplier: insertedInvoice.supplier,
            item_name: insertedInvoice.item_name,
            qty: insertedInvoice.qty,
            price: insertedInvoice.price,
            total: insertedInvoice.total,
            status: insertedInvoice.status,
            created_by_name: "",
            created_at: insertedInvoice.created_at,
          }]).catch(() => {});
        }
      } catch { /* Google Sheets sync is optional */ }

      toast.success("Nota disimpan");
      nav("/kasir");
    } catch (error) {
      const online = typeof navigator === "undefined" || navigator.onLine;
      if (!isTemporaryBackendFailure(error, online)) {
        toast.error(error instanceof Error ? error.message : "Gagal menyimpan nota");
        return;
      }
      try {
        await queueInvoiceDraft(makeQueuedDraft(invoiceId, parsed.data));
        toast.success("Nota disimpan di perangkat dan akan disinkronkan saat layanan tersedia.");
        resetAfterQueue();
      } catch {
        toast.error("Draf gagal disimpan di perangkat. Data tetap di layar; jangan tutup halaman ini.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell title="Input Nota Baru">
      <div className="max-w-5xl space-y-4">
        {queuedDrafts.length > 0 && (
          <div role="status" className="flex items-start gap-3 rounded-md border bg-muted/40 px-4 py-3">
            <CloudOff className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{queuedDrafts.length} nota menunggu sinkronisasi</p>
              <p className="text-sm text-muted-foreground">Nota tetap tersimpan di perangkat ini dan akan dikirim saat backend tersedia.</p>
            </div>
            <RefreshCw className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-label="Menunggu sinkronisasi" />
          </div>
        )}
        {scopeReady && draftHasContent && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            {saveState === "saving" ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4 text-primary" />}
            {saveState === "saving" ? "Menyimpan draf di perangkat…" : saveState === "error" ? "Draf belum tersimpan di perangkat" : "Draf tersimpan otomatis di perangkat ini"}
          </p>
        )}
        {!scopeReady && cashierBranch && (
          <p role="status" className="text-sm text-muted-foreground">Memuat draf lokal…</p>
        )}

        <form onSubmit={submit} className="grid gap-6 lg:grid-cols-3">
          <div className="app-card space-y-4 p-6 lg:col-span-2">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Tanggal Nota</Label>
                <Input type="date" value={form.invoice_date} disabled={!scopeReady} onChange={(event) => { setForm({ ...form, invoice_date: event.target.value }); clearErr("invoice_date"); }} required />
                {err("invoice_date")}
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>Supplier</Label>
                  <Button type="button" variant="link" size="sm" disabled={!scopeReady} className="h-auto p-0 text-xs font-medium" onClick={() => {
                    setSupplierMode(supplierMode === "select" ? "new" : "select");
                    setForm((current) => ({ ...current, supplier: "", item_name: "" }));
                  }}>
                    {supplierMode === "select" ? "+ Supplier baru" : "Pilih dari daftar"}
                  </Button>
                </div>
                {supplierMode === "select" ? (
                  suppliers.length === 0 ? (
                    <EmptyState icon={<Store className="h-5 w-5" />} title="Belum ada supplier" description="Klik tombol + Supplier baru di atas untuk mengetik manual." compact className="rounded-md border px-4 py-5" />
                  ) : (
                    <Select value={form.supplier} onValueChange={(value) => { setForm((current) => ({ ...current, supplier: value, item_name: "" })); clearErr("supplier"); }} disabled={!scopeReady}>
                      <SelectTrigger><SelectValue placeholder="Pilih supplier..." /></SelectTrigger>
                      <SelectContent>{suppliers.map((supplier) => <SelectItem key={supplier.id} value={supplier.name}>{supplier.name}</SelectItem>)}</SelectContent>
                    </Select>
                  )
                ) : (
                  <Input value={form.supplier} disabled={!scopeReady} onChange={(event) => { setForm((current) => ({ ...current, supplier: event.target.value })); clearErr("supplier"); }} placeholder="Nama supplier" required />
                )}
                {err("supplier")}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Nama Barang</Label>
                {predefinedItems.length > 0 && (
                  <Button type="button" variant="link" size="sm" disabled={!scopeReady} className="h-auto p-0 text-xs font-medium" onClick={() => {
                    const nextMode = itemInputMode === "select" ? "text" : "select";
                    setItemInputMode(nextMode);
                    setForm((current) => ({ ...current, item_name: nextMode === "select" ? predefinedItems[0] : "" }));
                  }}>
                    {itemInputMode === "select" ? "+ Ketik manual" : "Pilih dari daftar"}
                  </Button>
                )}
              </div>
              {itemInputMode === "select" && predefinedItems.length > 0 ? (
                <Select value={form.item_name} onValueChange={(value) => { setForm({ ...form, item_name: value }); clearErr("item_name"); }} disabled={!scopeReady}>
                  <SelectTrigger><SelectValue placeholder="Pilih barang..." /></SelectTrigger>
                  <SelectContent>{predefinedItems.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
                </Select>
              ) : (
                <Input value={form.item_name} disabled={!scopeReady} onChange={(event) => { setForm({ ...form, item_name: event.target.value }); clearErr("item_name"); }} placeholder="cth: Beras Pandanwangi" required />
              )}
              {err("item_name")}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Qty</Label><Input type="number" min={0.01} step="0.01" value={form.qty} disabled={!scopeReady} onChange={(event) => { setForm({ ...form, qty: event.target.value }); clearErr("qty"); }} required />{err("qty")}</div>
              <div className="space-y-1.5"><Label>Harga Satuan (Rp)</Label><Input type="text" inputMode="numeric" value={formatThousands(form.price)} disabled={!scopeReady} onChange={(event) => { setForm({ ...form, price: event.target.value.replace(/\D/g, "") }); clearErr("price"); }} placeholder="cth: 25.000" required />{err("price")}</div>
            </div>
            <div className="flex items-center justify-between rounded-md border bg-muted/60 p-4">
              <span className="text-sm text-muted-foreground">Total</span>
              <span className="text-xl font-semibold tabular-nums text-primary">{formatRupiah(total)}</span>
            </div>
            <Button type="submit" disabled={saving || !scopeReady} className="w-full shadow-card" size="lg">
              {saving ? "Menyimpan..." : "Simpan Nota"}
            </Button>
          </div>

          <div className="app-card space-y-3 p-6">
            <Label className="font-semibold text-foreground">Foto Bukti Nota</Label>
            {preview ? (
              <img src={preview} alt="Pratinjau foto nota" className="aspect-[3/4] w-full rounded-md border object-cover shadow-sm" />
            ) : (
              <div className="grid aspect-[3/4] place-items-center rounded-md border-2 border-dashed border-primary/20 bg-muted/20 p-6 text-center text-sm text-muted-foreground">
                <div className="flex flex-col items-center gap-2">
                  <div className="mb-1 grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary"><Camera className="h-6 w-6" /></div>
                  <span className="font-medium text-foreground">Ambil Foto Nota</span>
                  <span className="max-w-[150px] text-xs leading-relaxed">Gunakan kamera HP atau unggah file gambar</span>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="cursor-pointer">
                <input type="file" accept="image/*" capture="environment" hidden disabled={!scopeReady} onChange={(event) => onPhoto(event.target.files?.[0] ?? null)} />
                <span className="flex items-center justify-center gap-1.5 rounded-md border border-primary/20 bg-primary/5 py-2.5 text-center text-xs font-semibold text-primary transition hover:border-primary/40 hover:bg-primary/10"><Camera className="h-4 w-4" /> Kamera</span>
              </label>
              <label className="cursor-pointer">
                <input type="file" accept="image/*" hidden disabled={!scopeReady} onChange={(event) => onPhoto(event.target.files?.[0] ?? null)} />
                <span className="flex items-center justify-center gap-1.5 rounded-md border border-primary/20 bg-primary/5 py-2.5 text-center text-xs font-semibold text-primary transition hover:border-primary/40 hover:bg-primary/10"><Upload className="h-4 w-4" /> Galeri File</span>
              </label>
            </div>
            {photo && <Button type="button" variant="ghost" size="sm" disabled={!scopeReady} className="w-full text-destructive hover:bg-destructive/10" onClick={() => onPhoto(null)}>Hapus foto</Button>}
          </div>
        </form>
      </div>
    </AppShell>
  );
}
