import { supabase } from "@/integrations/supabase/client";
import { deleteQueuedInvoiceDraft, listQueuedInvoiceDrafts } from "@/lib/localInvoiceDrafts";

function safeFileExtension(fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  return extension || "jpg";
}

export async function syncQueuedInvoiceDrafts(
  ownerId: string,
  branchId: string,
  branchName: string,
): Promise<number> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return 0;

  const drafts = await listQueuedInvoiceDrafts(ownerId, branchId);
  let synced = 0;

  for (const draft of drafts) {
    try {
      let photoPath: string | null = null;
      if (draft.photo) {
        photoPath = `${branchId}/${ownerId}-${draft.invoiceId}.${safeFileExtension(draft.photo.fileName)}`;
        const file = new File([draft.photo.blob], draft.photo.fileName, {
          type: draft.photo.mimeType || draft.photo.blob.type || "image/jpeg",
          lastModified: draft.photo.lastModified,
        });
        const { error: uploadError } = await supabase.storage
          .from("nota-photos")
          .upload(photoPath, file, { upsert: true });
        if (uploadError) throw uploadError;
      }

      const { data: insertedInvoice, error } = await supabase.from("invoices").upsert({
        id: draft.invoiceId,
        branch_id: branchId,
        invoice_date: draft.form.invoice_date,
        supplier: draft.form.supplier.trim(),
        item_name: draft.form.item_name.trim(),
        qty: Number(draft.form.qty),
        price: Number(draft.form.price),
        total: Number(draft.form.qty) * Number(draft.form.price),
        photo_path: photoPath,
        created_by: ownerId,
      }, { onConflict: "id", ignoreDuplicates: true }).select().maybeSingle();
      if (error) throw error;

      if (insertedInvoice) {
        try {
          const { loadGSheetsConfig, syncToGSheets } = await import("@/lib/gsheets");
          const config = loadGSheetsConfig();
          if (config.enabled && config.webhookUrl) {
            syncToGSheets([{
              id: insertedInvoice.id,
              branch_name: branchName,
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
      }

      await deleteQueuedInvoiceDraft(draft.key);
      synced += 1;
    } catch {
      // Keep the remaining queue intact; a later online event or retry can resume it.
      break;
    }
  }

  return synced;
}