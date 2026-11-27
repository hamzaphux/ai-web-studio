/** Figma plugin windows have a "null" origin, so these routes answer any origin. They are checked by project code instead. */
const HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

export function cors(res: Response) {
  for (const [k, v] of Object.entries(HEADERS)) res.headers.set(k, v);
  return res;
}

export function preflight() {
  return new Response(null, { status: 204, headers: HEADERS });
}
