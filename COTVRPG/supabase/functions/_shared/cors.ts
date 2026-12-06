// Cabeçalhos CORS compartilhados pelas Edge Functions.
// O frontend no GitHub Pages fica em outra origem, então o preflight é necessário.
export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function apiError(code: string, message: string, status = 400): Response {
  return jsonResponse({ error: code, message }, status);
}
