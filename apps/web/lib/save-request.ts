import "server-only";

/**
 * Reads the JSON body of a save from a shop page.
 * Refuses saves sent from another website, which could otherwise use the member's login cookie.
 */
export async function readSave(request: Request): Promise<{ body: unknown } | Response> {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return Response.json({ error: "This save came from another website, so it was refused." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Send the settings as JSON." }, { status: 415 });
  }
  try {
    return { body: await request.json() };
  } catch {
    return Response.json({ error: "The settings could not be read. Reload the page and try again." }, { status: 400 });
  }
}

export const notSaved = () =>
  Response.json({ error: "Not saved. Check the internet connection, reload the page and try again." }, { status: 503 });
