export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "http://localhost:3000").replace(/\/$/, "");

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    const response = await fetch(apiUrl(path), { ...init, credentials: "include" });
    const contentType = response.headers.get("content-type") || "";
    if (contentType.toLowerCase().includes("text/html")) {
      throw new Error("Backend API is not connected");
    }
    return response;
  } catch (error) {
    if (error instanceof Error && error.message === "Backend API is not connected") throw error;
    throw new Error("Backend API is not connected");
  }
}
