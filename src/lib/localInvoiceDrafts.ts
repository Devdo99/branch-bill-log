export interface InvoiceDraftForm {
  invoice_date: string;
  supplier: string;
  item_name: string;
  qty: string;
  price: string;
}

export interface LocalInvoicePhoto {
  blob: Blob;
  fileName: string;
  mimeType: string;
  lastModified: number;
}

export interface LocalInvoiceDraft {
  key: string;
  ownerId: string;
  branchId: string;
  invoiceId: string;
  state: "editing" | "queued";
  form: InvoiceDraftForm;
  photo: LocalInvoicePhoto | null;
  createdAt: string;
  updatedAt: string;
}

const DATABASE_NAME = "notaku-local-invoices";
const DATABASE_VERSION = 1;
const STORE_NAME = "drafts";
export const DRAFTS_CHANGED_EVENT = "notaku:invoice-drafts-changed";

let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("Penyimpanan lokal tidak tersedia di browser ini."));
  }
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Gagal membuka penyimpanan lokal."));
    request.onblocked = () => reject(new Error("Penyimpanan lokal sedang dipakai tab lain."));
  }).catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });

  return databasePromise;
}

export function editingDraftKey(ownerId: string, branchId: string): string {
  return `editing:${ownerId}:${branchId}`;
}

export function hasDraftContent(form: InvoiceDraftForm, photo: File | LocalInvoicePhoto | null): boolean {
  const today = new Date().toISOString().slice(0, 10);
  return Boolean(
    form.supplier.trim() ||
    form.item_name.trim() ||
    Number(form.price) > 0 ||
    form.qty !== "1" ||
    form.invoice_date !== today ||
    photo,
  );
}

export function filterQueuedDraftsForScope(
  drafts: LocalInvoiceDraft[],
  ownerId: string,
  branchId: string,
): LocalInvoiceDraft[] {
  return drafts
    .filter((draft) => draft.state === "queued" && draft.ownerId === ownerId && draft.branchId === branchId)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

export function isTemporaryBackendFailure(error: unknown, isOnline = true): boolean {
  if (!isOnline) return true;

  if (error && typeof error === "object") {
    const candidate = error as { status?: unknown; statusCode?: unknown; message?: unknown; code?: unknown };
    const status = Number(candidate.status ?? candidate.statusCode);
    if (Number.isFinite(status) && status >= 500) return true;
  }

  const message = error instanceof Error
    ? error.message.toLowerCase()
    : String(error ?? "").toLowerCase();
  return ["fetch", "network", "timeout", "timed out", "offline", "connection", "unavailable", "502", "503", "504"]
    .some((phrase) => message.includes(phrase));
}

function notifyDraftsChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DRAFTS_CHANGED_EVENT));
}

function withDraftStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  return openDatabase().then((database) => new Promise<T | undefined>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    let result: T | undefined;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error ?? new Error("Gagal menyimpan draf lokal."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Penyimpanan draf lokal dibatalkan."));
    try {
      const request = run(transaction.objectStore(STORE_NAME));
      if (request) {
        request.onsuccess = () => { result = request.result; };
        request.onerror = () => reject(request.error ?? new Error("Gagal membaca draf lokal."));
      }
    } catch (error) {
      reject(error);
    }
  }));
}

export async function getEditingDraft(ownerId: string, branchId: string): Promise<LocalInvoiceDraft | null> {
  const draft = await withDraftStore<LocalInvoiceDraft>("readonly", (store) =>
    store.get(editingDraftKey(ownerId, branchId)),
  );
  return draft ?? null;
}

export async function saveEditingDraft(draft: LocalInvoiceDraft): Promise<void> {
  await withDraftStore("readwrite", (store) => { store.put(draft); });
}

export async function deleteEditingDraft(ownerId: string, branchId: string): Promise<void> {
  await withDraftStore("readwrite", (store) => { store.delete(editingDraftKey(ownerId, branchId)); });
}

export async function queueInvoiceDraft(draft: LocalInvoiceDraft): Promise<void> {
  await withDraftStore("readwrite", (store) => {
    store.put(draft);
    store.delete(editingDraftKey(draft.ownerId, draft.branchId));
  });
  notifyDraftsChanged();
}

export async function listQueuedInvoiceDrafts(ownerId: string, branchId: string): Promise<LocalInvoiceDraft[]> {
  const drafts = await withDraftStore<LocalInvoiceDraft[]>("readonly", (store) => store.getAll());
  return filterQueuedDraftsForScope(drafts ?? [], ownerId, branchId);
}

export async function deleteQueuedInvoiceDraft(key: string): Promise<void> {
  await withDraftStore("readwrite", (store) => { store.delete(key); });
  notifyDraftsChanged();
}