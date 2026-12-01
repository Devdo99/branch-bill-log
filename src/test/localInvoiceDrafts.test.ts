import { describe, expect, it } from "vitest";
import {
  editingDraftKey,
  filterQueuedDraftsForScope,
  isTemporaryBackendFailure,
  LocalInvoiceDraft,
} from "@/lib/localInvoiceDrafts";

const draft = (key: string, ownerId: string, branchId: string, state: LocalInvoiceDraft["state"]): LocalInvoiceDraft => ({
  key,
  ownerId,
  branchId,
  invoiceId: key,
  state,
  form: { invoice_date: "2026-12-01", supplier: "Pemasok", item_name: "Beras", qty: "2", price: "1000" },
  photo: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
});

describe("local invoice drafts", () => {
  it("keeps the editing key separate for each cashier and branch", () => {
    expect(editingDraftKey("cashier-1", "branch-1")).not.toBe(editingDraftKey("cashier-1", "branch-2"));
    expect(editingDraftKey("cashier-1", "branch-1")).not.toBe(editingDraftKey("cashier-2", "branch-1"));
  });

  it("returns only queued notes for the signed-in cashier and assigned branch", () => {
    const queue = [
      draft("own", "cashier-1", "branch-1", "queued"),
      draft("other-cashier", "cashier-2", "branch-1", "queued"),
      draft("other-branch", "cashier-1", "branch-2", "queued"),
      draft("still-editing", "cashier-1", "branch-1", "editing"),
    ];

    expect(filterQueuedDraftsForScope(queue, "cashier-1", "branch-1").map((item) => item.key)).toEqual(["own"]);
  });

  it("queues temporary service failures but not validation or permission errors", () => {
    expect(isTemporaryBackendFailure(new Error("Network request failed"))).toBe(true);
    expect(isTemporaryBackendFailure({ status: 503, message: "Service unavailable" })).toBe(true);
    expect(isTemporaryBackendFailure({ status: 400, message: "Invalid invoice" })).toBe(false);
    expect(isTemporaryBackendFailure(new Error("Offline"), false)).toBe(true);
  });
});