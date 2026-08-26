import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface VisionRequest {
  readonly base64: string;
  readonly mediaType: string;
  readonly prompt: string;
  readonly model: string;
  readonly maxTokens: number;
  /** Absent leaves the model at its own default, which on Opus 5 is `high`. */
  readonly effort?: Effort;
}

/** Injected so tests never reach the network and never need a key. */
export interface VisionClient {
  send(request: VisionRequest): Promise<string>;
}

export interface VisionOptions {
  readonly model?: string;
  readonly maxTokens?: number;
  readonly effort?: Effort;
  readonly client?: VisionClient;
}

/** Handwriting is the hard case; accuracy is worth more than cost at 150 pages. */
const DEFAULT_MODEL = 'claude-opus-5';

/**
 * Room for the thinking as well as the answer.
 *
 * Measured on logbook p024 at default effort: 13 045 output tokens, of which
 * 10 177 were thinking. `max_tokens` caps the two together, so 8 192 truncated
 * the response mid-thought — the message came back with no text block at all
 * and the parser saw an empty string, reported as `reply is not JSON:`.
 */
const DEFAULT_MAX_TOKENS = 16000;

const MEDIA_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp',
};

class AnthropicClient implements VisionClient {
  private readonly api = new Anthropic();

  async send(request: VisionRequest): Promise<string> {
    const message = await this.api.messages.create({
      model: request.model,
      max_tokens: request.maxTokens,
      ...(request.effort === undefined ? {} : { output_config: { effort: request.effort } }),
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: request.mediaType as 'image/jpeg', data: request.base64 },
          },
          { type: 'text', text: request.prompt },
        ],
      }],
    });
    return message.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
  }
}

export async function transcribePage(
  imagePath: string,
  prompt: string,
  opts: VisionOptions = {},
): Promise<string> {
  if (!fs.existsSync(imagePath)) throw new Error(`No page image at ${imagePath}`);
  const ext = path.extname(imagePath).toLowerCase();
  const mediaType = MEDIA_TYPES[ext];
  if (mediaType === undefined) {
    throw new Error(`Cannot send ${ext} — the API accepts jpeg, png, gif and webp`);
  }
  const client = opts.client ?? new AnthropicClient();
  return client.send({
    base64: fs.readFileSync(imagePath).toString('base64'),
    mediaType,
    prompt,
    model: opts.model ?? DEFAULT_MODEL,
    maxTokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
    ...(opts.effort === undefined ? {} : { effort: opts.effort }),
  });
}
