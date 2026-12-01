import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { cacheVerifiedCashierRole, clearVerifiedCashierIdentity, hasVerifiedCashierRole } from "@/lib/offlineCashierIdentity";

type Role = "manager" | "kasir" | "admin" | null;

interface AuthCtx {
  user: User | null;
  session: Session | null;
  role: Role;
  fullName: string | null;
  loading: boolean;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<Role>(null);
  const [fullName, setFullName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadProfile = async (uid: string) => {
    try {
      const [roleResult, profileResult] = await Promise.all([
        supabase.from("user_roles").select("role").eq("user_id", uid).maybeSingle(),
        supabase.from("profiles").select("full_name").eq("id", uid).maybeSingle(),
      ]);
      if (roleResult.error) {
        setRole(hasVerifiedCashierRole(uid) ? "kasir" : null);
        setFullName(profileResult.data?.full_name ?? null);
        return;
      }

      const currentRole = (roleResult.data?.role as Role) ?? null;
      setRole(currentRole);
      setFullName(profileResult.data?.full_name ?? null);
      if (currentRole === "kasir") cacheVerifiedCashierRole(uid);
      else clearVerifiedCashierIdentity(uid);
    } catch {
      setRole(hasVerifiedCashierRole(uid) ? "kasir" : null);
      setFullName(null);
    }
  };

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) {
        setTimeout(() => loadProfile(s.user.id), 0);
      } else {
        setRole(null);
        setFullName(null);
      }
    });
    supabase.auth.getSession().then(async ({ data: { session: s } }) => {
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) await loadProfile(s.user.id);
      setLoading(false);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
    if (user) clearVerifiedCashierIdentity(user.id);
    sessionStorage.clear();
  };

  const refresh = async () => {
    if (user) await loadProfile(user.id);
  };

  return (
    <Ctx.Provider value={{ user, session, role, fullName, loading, signOut, refresh }}>
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth must be used within AuthProvider");
  return c;
};