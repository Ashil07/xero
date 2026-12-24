/** Sends a save from a shop page, and turns every answer into a message for the shopkeeper. */
export async function sendSave(url: string, body: unknown): Promise<{ ok: true; answer: unknown } | { ok: false; error: string }> {
  try {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const answer = (await response.json().catch(() => null)) as { error?: unknown } | null;
    if (response.ok) return { ok: true, answer };
    return { ok: false, error: typeof answer?.error === "string" ? answer.error : "Not saved. Reload the page and try again." };
  } catch {
    return { ok: false, error: "Not saved. Check the internet connection and try again." };
  }
}
