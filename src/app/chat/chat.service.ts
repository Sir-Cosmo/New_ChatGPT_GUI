import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ChatService {
  // Mocked reply that acknowledges context (replace with your API later)
  async sendPrompt(prompt: string, context?: string): Promise<string> {
    await new Promise(r => setTimeout(r, 250));

    const header = context
      ? `Using the provided context below, here is a helpful answer.\n\n--- CONTEXT START ---\n${context}\n--- CONTEXT END ---\n`
      : `No additional context was provided.\n`;

    return [
      header,
      `You asked: "${prompt}".`,
      'This is a default local response (no API call yet).',
      'Select any part of this answer to create another node with that selection as context.'
    ].join(' ');
  }
}
