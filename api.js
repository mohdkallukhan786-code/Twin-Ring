window.WinGoApi = {
  async health() {
    try {
      const r = await fetch("/api/health", { headers: { Accept: "application/json" } });
      return await r.json();
    } catch {
      return { ok: false, database: "unavailable" };
    }
  },
  async me() {
    const r = await fetch("/api/auth/me", { headers: { Accept: "application/json" }, credentials: "same-origin" });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Could not load account");
    return data;
  }
};
