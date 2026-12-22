"use client";

import { useEffect, useState, useCallback } from "react";
import type { User } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface BusinessRow {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  country_code: string | null;
  source_attribution: string;
  updated_at: string;
}

interface OrgRow {
  id: string;
  name: string;
}

async function computeSha256Hex(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function ClueMatchDashboard() {
  const [supabase] = useState(() => createSupabaseBrowserClient());
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [businesses, setBusinesses] = useState<BusinessRow[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadOrgs = useCallback(async () => {
    const { data } = await supabase
      .from("organizations")
      .select("id, name")
      .order("created_at", { ascending: false });
    const list = (data as OrgRow[] | null) ?? [];
    setOrgs(list);
    if (list.length > 0 && !selectedOrgId) {
      setSelectedOrgId(list[0]?.id ?? "");
    }
  }, [supabase, selectedOrgId]);

  const loadBusinesses = useCallback(async (orgId: string) => {
    if (!orgId) return;
    const res = await fetch(
      `/api/businesses?orgId=${encodeURIComponent(orgId)}&page=1&limit=25`
    );
    if (!res.ok) return;
    const json = (await res.json()) as { data?: BusinessRow[] };
    setBusinesses(json.data ?? []);
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user ?? null);
      if (data.user) {
        void loadOrgs();
      }
    });
  }, [supabase, loadOrgs]);

  useEffect(() => {
    if (selectedOrgId) {
      void loadBusinesses(selectedOrgId);
    }
  }, [selectedOrgId, loadBusinesses]);

  async function handleAuth(mode: "signin" | "signup") {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const result =
        mode === "signin"
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({ email, password });

      if (result.error) {
        setErrorMsg(result.error.message);
      } else {
        setUser(result.data.user ?? null);
        setStatusMsg(
          mode === "signup"
            ? "Account created. Check your email if confirmation is enabled."
            : "Signed in."
        );
        if (result.data.user) {
          await loadOrgs();
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    setUser(null);
    setOrgs([]);
    setSelectedOrgId("");
    setBusinesses([]);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !selectedOrgId) return;

    setErrorMsg(null);
    setStatusMsg("Hashing and validating file...");
    setBusy(true);

    try {
      const fileHash = await computeSha256Hex(file);
      const presignRes = await fetch("/api/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgId: selectedOrgId,
          fileName: file.name,
          mimeType: file.type || "text/csv",
          fileSize: file.size,
          fileHash,
        }),
      });

      const presignJson = (await presignRes.json()) as {
        error?: string;
        deduplicated?: boolean;
        uploadId?: string;
        signedUrl?: string;
      };

      if (!presignRes.ok || !presignJson.uploadId) {
        setErrorMsg(presignJson.error ?? "Upload presign failed");
        return;
      }

      if (!presignJson.deduplicated && presignJson.signedUrl) {
        setStatusMsg("Uploading to private storage...");
        const putRes = await fetch(presignJson.signedUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type || "text/csv" },
          body: file,
        });
        if (!putRes.ok) {
          setErrorMsg("Storage upload failed");
          return;
        }
      }

      setStatusMsg("Processing & matching businesses...");
      const procRes = await fetch("/api/uploads/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgId: selectedOrgId,
          uploadId: presignJson.uploadId,
        }),
      });

      const procJson = (await procRes.json()) as {
        error?: string;
        matchedCount?: number;
        createdCount?: number;
      };

      if (!procRes.ok) {
        setErrorMsg(procJson.error ?? "Processing failed");
        return;
      }

      setStatusMsg(
        `Done: ${procJson.createdCount ?? 0} new, ${procJson.matchedCount ?? 0} matched.`
      );
      await loadBusinesses(selectedOrgId);
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  return (
    <section style={{ maxWidth: 900, margin: "0 auto" }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "1.5rem",
        }}
      >
        <h1>ClueMatch Dashboard</h1>
        {user && <button onClick={() => void handleSignOut()}>Sign Out</button>}
      </header>

      <div style={{ display: "flex", gap: "1rem", marginBottom: "1.5rem" }}>
        <label>
          Organization:{" "}
          <select
            value={selectedOrgId}
            onChange={(e) => setSelectedOrgId(e.target.value)}
          >
            {orgs.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </select>
        </label>

        <label>
          Upload CSV:{" "}
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={busy || !selectedOrgId}
            onChange={(e) => void handleFileUpload(e)}
          />
        </label>
      </div>

      {errorMsg && <p style={{ color: "crimson" }}>{errorMsg}</p>}
      {statusMsg && <p style={{ color: "green" }}>{statusMsg}</p>}

      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "1px solid #ccc" }}>
            <th>Name</th>
            <th>Domain</th>
            <th>Industry</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {businesses.map((b) => (
            <tr key={b.id} style={{ borderBottom: "1px solid #eee" }}>
              <td>{b.name}</td>
              <td>{b.domain ?? "—"}</td>
              <td>{b.industry ?? "—"}</td>
              <td>{b.source_attribution}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
