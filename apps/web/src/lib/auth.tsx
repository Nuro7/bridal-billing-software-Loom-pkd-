import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { StaffRole } from "@boutique/shared";
import { apiFetch } from "./api";
import { useQueryClient } from "@tanstack/react-query";

export interface StaffUser {
  id: string;
  email: string;
  fullName: string;
  role: StaffRole;
}

interface AuthContextValue {
  staff: StaffUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [staff, setStaff] = useState<StaffUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ staff: StaffUser }>("/api/auth/me")
      .then((res) => setStaff(res.staff))
      .catch(() => setStaff(null))
      .finally(() => setLoading(false));
  }, []);

  const login = async (email: string, password: string) => {
    const res = await apiFetch<{ staff: StaffUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    queryClient.clear();
    setStaff(res.staff);
  };

  const logout = async () => {
    await apiFetch("/api/auth/logout", { method: "POST" });
    queryClient.clear();
    setStaff(null);
  };

  return (
    <AuthContext.Provider value={{ staff, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
