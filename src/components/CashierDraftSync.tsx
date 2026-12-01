import { useEffect } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useBranch } from "@/contexts/BranchContext";
import { syncQueuedInvoiceDrafts } from "@/lib/syncQueuedInvoices";

export default function CashierDraftSync() {
  const { user, role } = useAuth();
  const { cashierBranch } = useBranch();

  useEffect(() => {
    if (!user || role !== "kasir" || !cashierBranch) return;

    let active = true;
    let syncing = false;
    const sync = async () => {
      if (!active || syncing || (typeof navigator !== "undefined" && !navigator.onLine)) return;
      syncing = true;
      try {
        await syncQueuedInvoiceDrafts(user.id, cashierBranch.id, cashierBranch.name);
      } catch {
        // Local drafts remain queued when the backend cannot be reached.
      } finally {
        syncing = false;
      }
    };

    const onOnline = () => { void sync(); };
    void sync();
    window.addEventListener("online", onOnline);
    const retryTimer = window.setInterval(() => { void sync(); }, 30_000);

    return () => {
      active = false;
      window.removeEventListener("online", onOnline);
      window.clearInterval(retryTimer);
    };
  }, [user, role, cashierBranch]);

  return null;
}