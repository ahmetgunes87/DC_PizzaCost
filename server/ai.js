import { ReadableStream } from 'node:stream/web';
import Anthropic from '@anthropic-ai/sdk';
import { FormData, Headers, Request, Response, fetch } from 'undici';
import { httpError } from './repo.js';

/**
 * Claude API bağlantısı (fatura okuma, alerjen/besin önerisi, asistan).
 * Anahtar yalnızca .env'deki ANTHROPIC_API_KEY'den alınır; yoksa yapay zeka özellikleri kapalıdır.
 * (Ortamda başka bir Anthropic kimliği olsa bile kullanılmaz: authToken bilerek boş verilir.)
 */

// Node 16'da global fetch yok: SDK'ya undici'nin fetch'i verilir, web akış sınıfları globale eklenir.
for (const [k, v] of Object.entries({ Headers, Request, Response, FormData, ReadableStream })) if (!globalThis[k]) globalThis[k] = v;

export const MODEL = 'claude-opus-5-5';
let client = null;
export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY;

export function getClient(what = 'Bu özellik') {
  if (!aiEnabled()) throw httpError(503, `${what} için yapay zeka anahtarı tanımlı değil (.env içinde ANTHROPIC_API_KEY).`);
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, authToken: null, fetch, timeout: 180000, maxRetries: 2 });
  return client;
}

/** SDK hatalarını kullanıcıya gösterilecek Türkçe HTTP hatalarına çevirir */
export function mapAiError(e, badRequest = 'İstek işlenemedi') {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return httpError(503, 'Yapay zeka anahtarı geçersiz veya yetkisiz (ANTHROPIC_API_KEY)');
  if (e instanceof Anthropic.RateLimitError) return httpError(429, 'Yapay zeka şu an yoğun; birkaç saniye sonra tekrar deneyin');
  if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) {
    return httpError(402, 'Yapay zeka hesabında kredi yok. console.anthropic.com → Plans & Billing bölümünden kredi yükleyin; yüklenince hemen çalışır.');
  }
  if (e instanceof Anthropic.BadRequestError) return httpError(400, `${badRequest}: ${e.message}`);
  if (e instanceof Anthropic.APIError) return httpError(502, `Yapay zeka hatası (${e.status ?? 'bağlantı'}): ${e.message}`);
  return e;
}

/**
 * Yapılandırılmış (JSON şemalı) tek çağrı. content: mesaj içeriği blokları.
 * Dönen: { data, model, usage }
 */
export async function structured({ content, schema, what, maxTokens = 16000, effort = 'medium', system, badRequest }) {
  let res;
  try {
    res = await getClient(what).beta.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      ...(system ? { system } : {}),
      output_config: { effort, format: { type: 'json_schema', schema } },
      messages: [{ role: 'user', content }],
    });
  } catch (e) {
    throw mapAiError(e, badRequest);
  }
  if (res.stop_reason === 'refusal') throw httpError(422, 'Yapay zeka bu isteği işlemedi');
  if (res.stop_reason === 'max_tokens') throw httpError(422, 'Yanıt çok uzun; daha küçük parçalar halinde deneyin');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return { data: JSON.parse(text), model: res.model, usage: { input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0 } };
  } catch { throw httpError(502, 'Yapay zeka yanıtı çözülemedi'); }
}
