import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';

export interface VisionRequest {
  readonly base64: string;
  readonly mediaType: string;
  readonly prompt: string;
  readonly model: string;
  readonly maxTokens: number;
}

/** Injected so tests never reach the network and never need a key. */
export interface VisionClient {
  send(request: VisionRequest): Promise<string>;
}

export interface VisionOptions {
  readonly model?: string;
  readonly maxTokens?: number;
  readonly client?: VisionClient;
}

/** Handwriting is the hard case; accuracy is worth more than cost at 150 pages. */
const DEFAULT_MODEL = 'claude-opus-5';
const DEFAULT_MAX_TOKENS = 8192;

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
  });
}
