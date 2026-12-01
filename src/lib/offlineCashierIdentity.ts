interface CachedCashierBranch {
  id: string;
  name: string;
}

const roleKey = (userId: string) => `notaku.offline.cashier-role:${userId}`;
const branchKey = (userId: string) => `notaku.offline.cashier-branch:${userId}`;

export function cacheVerifiedCashierRole(userId: string): void {
  try { localStorage.setItem(roleKey(userId), "kasir"); } catch { /* local fallback is optional */ }
}

export function hasVerifiedCashierRole(userId: string): boolean {
  try { return localStorage.getItem(roleKey(userId)) === "kasir"; } catch { return false; }
}

export function cacheVerifiedCashierBranch(userId: string, branch: CachedCashierBranch): void {
  try { localStorage.setItem(branchKey(userId), JSON.stringify(branch)); } catch { /* local fallback is optional */ }
}

export function getVerifiedCashierBranch(userId: string): CachedCashierBranch | null {
  try {
    const value = localStorage.getItem(branchKey(userId));
    if (!value) return null;
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return null;
    const branch = parsed as Partial<CachedCashierBranch>;
    return typeof branch.id === "string" && typeof branch.name === "string"
      ? { id: branch.id, name: branch.name }
      : null;
  } catch {
    return null;
  }
}

export function clearVerifiedCashierBranch(userId: string): void {
  try { localStorage.removeItem(branchKey(userId)); } catch { /* local fallback is optional */ }
}

export function clearVerifiedCashierIdentity(userId: string): void {
  try {
    localStorage.removeItem(roleKey(userId));
    localStorage.removeItem(branchKey(userId));
  } catch { /* local fallback is optional */ }
}