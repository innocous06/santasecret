const RAW_BASE = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");
export const DEMO_MODE_ENABLED = import.meta.env.VITE_DEMO_MODE === "true";
export const API_CONFIGURED = Boolean(RAW_BASE);

export const DEMO_PERSONAS = [
  { userId: "demo-aarav", name: "Aarav Sharma", city: "Delhi" },
  { userId: "demo-diya", name: "Diya Nair", city: "Mumbai" },
  { userId: "demo-kabir", name: "Kabir Rao", city: "Bengaluru" },
  { userId: "demo-meera", name: "Meera Kulkarni", city: "Pune" },
  { userId: "demo-rohan", name: "Rohan Iyer", city: "Chennai" },
  { userId: "demo-ananya", name: "Ananya Bose", city: "Kolkata" },
];

export async function apiRequest(path, { method = "GET", body, idToken, demoUserId } = {}) {
  if (!RAW_BASE) {
    throw new Error("API URL not configured. Set VITE_API_URL to your Lambda Function URL.");
  }
  const headers = { "content-type": "application/json" };
  if (idToken) {
    headers.authorization = `Bearer ${idToken}`;
  } else if (DEMO_MODE_ENABLED && demoUserId) {
    headers["x-demo-user"] = demoUserId;
  }

  const res = await fetch(`${RAW_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}
