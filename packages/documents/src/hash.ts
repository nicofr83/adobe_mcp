import crypto from 'node:crypto';
import fs from 'node:fs';

/** Identifies a source file, so a re-scan is detectable rather than silent. */
export function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}
