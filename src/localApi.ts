// Local API layer for the Capacitor Android build (no Express server available).
// Installed only when VITE_GEMINI_API_KEY is baked in at build time (see
// .github/workflows/build-apk.yml). It intercepts window.fetch for '/api/...'
// requests and reimplements the server.ts endpoints client-side: Gemini
// Interactions for assistant + deep research, sandbox-style billing responses.
import { GoogleGenAI } from '@google/genai';
import { auth } from './firebase';
import { DEFAULT_PLANS, INVESTIGATION_MODULES, OWNER_EMAIL } from './constants/plans';

const API_KEY = (import.meta.env.VITE_GEMINI_API_KEY as string | undefined)?.trim();

interface ModuleDef {
  id: string;
  label: string;
  requiredFeature: string;
  creditCostAssistant: number;
  creditCostDeep: number;
}

function getGeminiClient(): GoogleGenAI {
  if (!API_KEY || API_KEY === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured for this build.');
  }
  return new GoogleGenAI({ apiKey: API_KEY });
}

function isOwnerUser(): boolean {
  const email = (auth.currentUser?.email || '').toLowerCase();
  return email === OWNER_EMAIL.toLowerCase();
}

function extractInteractionOutput(interaction: any): {
  markdown: string;
  citations: { title: string; url: string }[];
  stepsLog: string[];
} {
  let markdown = '';
  const citations: { title: string; url: string }[] = [];
  const seenUrls = new Set<string>();
  const stepsLog: string[] = [];

  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (const step of steps) {
    if (step.type === 'thought') {
      const thoughtText = Array.isArray(step.summary)
        ? step.summary
            .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
            .map((c: any) => c.text)
            .join(' ')
            .trim()
        : '';
      if (thoughtText) {
        stepsLog.push(`Reasoning: ${thoughtText.slice(0, 220)}`);
      }
    } else if (step.type === 'google_search_call') {
      const q = step.arguments?.query || step.arguments?.queries?.[0] || 'Public web search';
      stepsLog.push(`Search Query: ${String(q).slice(0, 180)}`);
    } else if (step.type === 'google_search_result') {
      const results = Array.isArray(step.result) ? step.result : Array.isArray(step.results) ? step.results : [];
      for (const r of results) {
        if (r?.url && typeof r.url === 'string' && !seenUrls.has(r.url)) {
          seenUrls.add(r.url);
          citations.push({
            title: String(r.title || r.url).slice(0, 140),
            url: r.url,
          });
        }
      }
    } else if (step.type === 'url_context_call') {
      const u = step.arguments?.url || 'Source page inspection';
      stepsLog.push(`Inspecting Source: ${String(u).slice(0, 180)}`);
    } else if (step.type === 'model_output') {
      const contentArr = Array.isArray(step.content) ? step.content : [];
      for (const c of contentArr) {
        if (c?.type === 'text' && typeof c.text === 'string') {
          markdown += c.text;
        }
      }
    }
  }

  if (!markdown && typeof interaction?.output_text === 'string') {
    markdown = interaction.output_text;
  }

  return {
    markdown: markdown.trim(),
    citations: citations.slice(0, 40),
    stepsLog: stepsLog.slice(0, 50),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function findModule(moduleId: unknown): ModuleDef {
  const list = (INVESTIGATION_MODULES as unknown as ModuleDef[]) || [];
  return list.find((m) => m.id === moduleId) || list[0];
}

async function handleAssistant(body: any): Promise<Response> {
  const { moduleId, query, subjectName, tierId, creditsRemaining, imageData } = body ?? {};
  if (typeof query !== 'string' || !query.trim() || query.length > 2000) {
    return jsonResponse({ error: 'Query must be between 1 and 2,000 characters.' }, 400);
  }

  const allowedImageMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  let validatedImage: { mimeType: string; data: string } | null = null;
  if (imageData && typeof imageData === 'object') {
    const mimeType = typeof imageData.mimeType === 'string' ? imageData.mimeType.trim().toLowerCase() : '';
    const rawBase64 = typeof imageData.data === 'string' ? imageData.data.trim() : '';
    if (!allowedImageMimes.has(mimeType) || !rawBase64 || rawBase64.length > 5_500_000) {
      return jsonResponse({ error: 'Attached photo must be a JPG, PNG, or WEBP image under 4 MB.' }, 400);
    }
    validatedImage = { mimeType, data: rawBase64 };
  }

  const mod = findModule(moduleId);
  const isOwner = isOwnerUser();
  const activeTier = (DEFAULT_PLANS as any[]).find((p) => p.id === tierId) || (DEFAULT_PLANS as any[])[0];

  if (!isOwner) {
    if (!activeTier?.features?.includes(mod.requiredFeature)) {
      return jsonResponse(
        {
          error: `${mod.label} requires an active ${mod.requiredFeature} entitlement. Upgrade your membership to unlock this module.`,
        },
        403,
      );
    }
    if (typeof creditsRemaining === 'number' && creditsRemaining < mod.creditCostAssistant) {
      return jsonResponse(
        {
          error: `Insufficient monthly research credits (${creditsRemaining} remaining, ${mod.creditCostAssistant} required).`,
        },
        403,
      );
    }
  }

  try {
    const ai = getGeminiClient();
    const systemInstruction = `You are Redeemed Warrior AI Private Investigator, an authorized open-source intelligence (OSINT), catfish detection, and public-records research analyst.
STRICT COMPLIANCE RULES:
- Rely exclusively on legally accessible public web sources, official registries, public dockets, and open publications.
- Never fabricate facts, court docket numbers, social profiles, or sources. If public data is unavailable or unverified, explicitly state "Unverified / Not found in accessible public sources."
- Clearly distinguish corroborated public facts from analytical hypotheses or red-flag indicators.
${validatedImage ? '- When an image or profile screenshot is attached, inspect visual clues carefully (background landmarks, text/signage, lighting consistency, potential AI-generation artifacts, uniform/badge plausibility, or stock/recycled photo tells) and recommend exact reverse-image & public verification steps without claiming private facial-recognition matches.' : ''}
- Structure the briefing with:
  ## 1. Executive Assessment
  ## 2. Corroborated Public Findings${validatedImage ? ' & Visual Forensic Notes' : ''}
  ## 3. Catfish Inconsistency & Risk Indicators
  ## 4. Recommended Next Verification Steps`;

    const prompt = `Investigation Module: ${mod.label}
Subject / Entity: ${typeof subjectName === 'string' && subjectName.trim() ? subjectName.trim() : 'Specified in query'}
Investigator Query: ${query.trim()}`;

    const inputPayload: any = validatedImage
      ? [
          { type: 'image', mime_type: validatedImage.mimeType, data: validatedImage.data },
          { type: 'text', text: prompt },
        ]
      : prompt;

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: inputPayload,
      system_instruction: systemInstruction,
      tools: [{ type: 'google_search' }],
      store: false,
    } as any);

    const extracted = extractInteractionOutput(interaction);
    return jsonResponse({
      interactionId: interaction.id || '',
      findingsMarkdown: extracted.markdown || 'No public findings were returned for this query.',
      citations: extracted.citations,
      stepsLog: extracted.stepsLog,
      creditsCharged: isOwner ? 0 : mod.creditCostAssistant,
    });
  } catch (err: any) {
    const msg = err?.message || 'AI research request failed.';
    return jsonResponse({ error: msg }, msg.includes('GEMINI_API_KEY') ? 503 : 500);
  }
}

async function handleDeep(body: any): Promise<Response> {
  const { moduleId, query, subjectName, tierId, creditsRemaining } = body ?? {};
  if (typeof query !== 'string' || !query.trim() || query.length > 2000) {
    return jsonResponse({ error: 'Query must be between 1 and 2,000 characters.' }, 400);
  }

  const mod = findModule(moduleId);
  const isOwner = isOwnerUser();
  const activeTier = (DEFAULT_PLANS as any[]).find((p) => p.id === tierId) || (DEFAULT_PLANS as any[])[0];

  if (!isOwner) {
    if (!activeTier?.features?.includes('deep_research_agent') || !activeTier?.features?.includes(mod.requiredFeature)) {
      return jsonResponse(
        { error: 'Autonomous Deep Research requires a Pro, Elite, or VIP membership with module access.' },
        403,
      );
    }
    if (typeof creditsRemaining === 'number' && creditsRemaining < mod.creditCostDeep) {
      return jsonResponse(
        {
          error: `Insufficient monthly research credits (${creditsRemaining} remaining, ${mod.creditCostDeep} required for Deep Research).`,
        },
        403,
      );
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        const ai = getGeminiClient();
        const prompt = `Conduct an autonomous, strictly authorized public-source investigation for Redeemed Warrior AI Private Investigator.
Module: ${mod.label}
Subject / Entity: ${typeof subjectName === 'string' && subjectName.trim() ? subjectName.trim() : 'Specified in query'}
Research Brief: ${query.trim()}

Compliance & Formatting Requirements:
- Use only legally accessible public web sources, public registries, corporate filings, public court dockets, and open news archives.
- Cite every factual claim with its direct public source URL.
- Explicitly flag unverified claims or gaps where private/restricted databases would be outside scope.
- Organize the final dossier into:
  1. Executive Summary
  2. Verified Public Footprint & Timeline
  3. Cross-Source Inconsistencies & Risk Indicators
  4. Cited Source Ledger`;

        const interactionStream = await ai.interactions.create({
          agent: 'deep-research-preview-04-2026',
          input: prompt,
          background: true,
          stream: true,
          agent_config: { type: 'deep-research', thinking_summaries: 'auto' },
        } as any);

        let interactionId = '';
        let lastEventId: string | undefined;
        let isComplete = false;
        let streamedText = '';

        const processStream = async (s: AsyncIterable<any>) => {
          for await (const event of s) {
            if (event?.event_id) lastEventId = event.event_id;
            if (event?.type === 'interaction.created' && event?.interaction?.id) {
              interactionId = event.interaction.id;
              sendEvent('created', { interactionId });
            } else if (event?.type === 'step.delta' && event?.delta) {
              if (event.delta.type === 'thought' && event.delta.text) {
                sendEvent('thought', { text: event.delta.text });
              } else if (event.delta.type === 'text' && event.delta.text) {
                streamedText += event.delta.text;
                sendEvent('text', { text: event.delta.text });
              } else if (event.delta.type === 'google_search_call' || event.delta.type === 'url_context_call') {
                sendEvent('tool', { type: event.delta.type, detail: event.delta });
              }
            } else if (event?.type === 'interaction.completed') {
              isComplete = true;
            } else if (event?.type === 'error') {
              isComplete = true;
              sendEvent('research_error', { error: event?.error?.message || 'Deep Research agent encountered an error.' });
            }
          }
        };

        await processStream(interactionStream as any);

        let attempts = 0;
        while (!isComplete && interactionId && attempts < 24) {
          attempts += 1;
          const status = await ai.interactions.get(interactionId);
          if (status.status === 'completed' || status.status === 'failed') {
            isComplete = true;
            break;
          }
          if (lastEventId) {
            const resumeStream = await ai.interactions.get(interactionId, {
              stream: true,
              last_event_id: lastEventId,
            } as any);
            await processStream(resumeStream as any);
          } else {
            await new Promise((r) => setTimeout(r, 4000));
          }
        }

        if (interactionId) {
          const finalInteraction = await ai.interactions.get(interactionId);
          if (finalInteraction.status === 'failed') {
            sendEvent('research_error', {
              error: String((finalInteraction as any).error || 'Deep Research failed.'),
              interactionId,
            });
          } else {
            const extracted = extractInteractionOutput(finalInteraction);
            sendEvent('completed', {
              interactionId,
              findingsMarkdown: extracted.markdown || streamedText,
              citations: extracted.citations,
              stepsLog: extracted.stepsLog,
              creditsCharged: isOwner ? 0 : mod.creditCostDeep,
            });
          }
        } else {
          sendEvent('completed', {
            interactionId: '',
            findingsMarkdown: streamedText,
            citations: [],
            stepsLog: [],
            creditsCharged: isOwner ? 0 : mod.creditCostDeep,
          });
        }
      } catch (err: any) {
        const rawMessage = err?.message || String(err);
        const friendly =
          rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY')
            ? 'Deep Research requires a paid Gemini API key configured for this build. Please enable billing on your Gemini key and rebuild the APK.'
            : rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')
              ? 'Gemini Deep Research quota exhausted on the current API key. Check your billing-enabled API key and rebuild the APK.'
              : rawMessage;
        sendEvent('research_error', { error: friendly });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
  });
}

async function handleStatus(interactionId: string): Promise<Response> {
  try {
    const ai = getGeminiClient();
    const interaction = await ai.interactions.get(interactionId);
    const extracted = extractInteractionOutput(interaction);
    return jsonResponse({
      id: interaction.id,
      status: interaction.status,
      findingsMarkdown: extracted.markdown,
      citations: extracted.citations,
      stepsLog: extracted.stepsLog,
    });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Unable to fetch Deep Research status.' }, 500);
  }
}

function randomHex(len: number): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function receiptNumber(): string {
  return `RW-${new Date().getUTCFullYear()}-${randomHex(3)}`;
}

export function installLocalApi(): void {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method || (input instanceof Request ? input.method : 'GET') || 'GET').toUpperCase();
    const readBody = async (): Promise<any> => {
      if (input instanceof Request) return input.json().catch(() => ({}));
      if (init?.body) return JSON.parse(String(init.body));
      return {};
    };

    if (url === '/api/health' && method === 'GET') {
      return jsonResponse({ status: 'ok', service: 'redeemed-warrior-api' });
    }
    if (url === '/api/payments/config' && method === 'GET') {
      return jsonResponse({ paypalConfigured: false, paypalMode: 'sandbox', paypalMeUrlEnv: '' });
    }
    if (url === '/api/payments/paypal/create-order' && method === 'POST') {
      const body = await readBody();
      return jsonResponse({
        mode: 'sandbox_paypal',
        orderId: `PP-ORD-${randomHex(6)}`,
        amountCents: typeof body.amountCents === 'number' ? body.amountCents : 0,
        currency: 'USD',
      });
    }
    if (url === '/api/payments/paypal/capture-order' && method === 'POST') {
      return jsonResponse({
        status: 'COMPLETED',
        providerTransactionId: `PP-CAP-${randomHex(6)}`,
        receiptNumber: receiptNumber(),
        capturedAt: new Date().toISOString(),
      });
    }
    if (url === '/api/payments/refund' && method === 'POST') {
      return jsonResponse({
        refunded: true,
        refundId: `REF-${randomHex(5)}`,
        refundedAt: new Date().toISOString(),
      });
    }
    if (url === '/api/research/assistant' && method === 'POST') {
      return handleAssistant(await readBody());
    }
    if (url === '/api/research/deep' && method === 'POST') {
      return handleDeep(await readBody());
    }
    if (url.startsWith('/api/research/status/') && method === 'GET') {
      return handleStatus(url.slice('/api/research/status/'.length));
    }
    return originalFetch(input as any, init);
  };
}
