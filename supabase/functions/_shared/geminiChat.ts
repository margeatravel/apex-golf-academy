// Gemini directo para Margea AI (9 dic 2026).
// La llave del gateway de Lovable (LOVABLE_API_KEY) nunca migró a este proyecto,
// así que ai-golf-coach / coach-ai-chat / apex-ai-training-plan usan el endpoint
// OpenAI-compatible de Gemini con GEMINI_API_KEY (la misma de generate-student-report).
// Mismo formato de payload/respuesta (chat/completions, tools, stream SSE).
// Respaldo: reintenta 502/503/504 y pasa al siguiente modelo en cualquier error
// que no sea 429 (cuota de la llave).

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MODELS = ["gemini-3.5-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
const RETRIES_PER_MODEL = 2;

export function hasGeminiKey(): boolean {
  return !!Deno.env.get("GEMINI_API_KEY");
}

export async function geminiChat(payload: Record<string, unknown>): Promise<Response> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) {
    return new Response(JSON.stringify({ error: "GEMINI_API_KEY not configured" }), { status: 500 });
  }
  let lastStatus = 502;
  let lastText = "";
  for (const model of MODELS) {
    let toolChoice = payload.tool_choice;
    for (let attempt = 0; attempt < RETRIES_PER_MODEL; attempt++) {
      const body: Record<string, unknown> = { ...payload, model };
      if (toolChoice === undefined) delete body.tool_choice;
      else body.tool_choice = toolChoice;
      const resp = await fetch(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (resp.ok) return resp;
      lastStatus = resp.status;
      lastText = await resp.text().catch(() => "");
      console.error("gemini error", model, resp.status, lastText.slice(0, 500));
      if (resp.status === 429) return new Response(lastText, { status: 429 });
      // Si Gemini no acepta tool_choice con nombre de función, forzar "required".
      if (resp.status === 400 && toolChoice && typeof toolChoice === "object") {
        toolChoice = "required";
        attempt--;
        continue;
      }
      if ([502, 503, 504].includes(resp.status) && attempt < RETRIES_PER_MODEL - 1) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      break;
    }
  }
  return new Response(lastText || JSON.stringify({ error: "AI service error" }), { status: lastStatus });
}
