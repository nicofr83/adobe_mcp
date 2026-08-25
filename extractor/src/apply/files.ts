import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Formats Lightroom Classic reads XMP from a sidecar for; everything else needs it embedded. */
const SIDECAR_ONLY_FORMATS = new Set(['cr2', 'cr3', 'nef', 'arw', 'orf', 'raf', 'rw2', 'pef', 'srw']);

export function usesSidecarOnly(filePath: string): boolean {
  return SIDECAR_ONLY_FORMATS.has(path.extname(filePath).slice(1).toLowerCase());
}

/**
 * Copies with APFS copy-on-write.
 *
 * Source and destination live on the same volume since Lightroom's Local Storage
 * was moved there, so `COPYFILE_FICLONE` shares blocks: the clone costs no space
 * until one side is written, and embedding XMP into the clone never reaches
 * Lightroom's cached original.
 *
 * `fs.copyFileSync` calls `clonefile` in-process. Shelling out to `cp -c` spawns
 * 42 975 processes for a full run, which costs more than the copying does.
 *
 * A plain hardlink would share the inode instead, and writing metadata would
 * corrupt the cache. Cloning is not an optimisation here, it is the safety property.
 */
export function cloneFile(source: string, destination: string): void {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.rmSync(destination, { force: true });
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_FICLONE);
}

export function writeSidecar(targetPath: string, content: string): string {
  const sidecarPath = `${targetPath}.xmp`;
  fs.writeFileSync(sidecarPath, content);
  return sidecarPath;
}

export interface EmbedFailure {
  readonly targetPath: string;
  readonly message: string;
}

/**
 * Embeds each file's sidecar into the file itself, in one exiftool invocation.
 *
 * exiftool costs roughly 150 ms of startup per process, so one process per file is
 * about 100 minutes of pure spawning across this library. An argument file with
 * `-execute` separators runs the whole batch in a single process.
 */
export async function embedBatch(
  files: readonly { readonly targetPath: string; readonly sidecarPath: string }[],
): Promise<EmbedFailure[]> {
  if (files.length === 0) return [];

  const argLines = files.flatMap((f) => [
    '-overwrite_original',
    '-ignoreMinorErrors',
    `-xmp<=${f.sidecarPath}`,
    f.targetPath,
    '-execute',
  ]);

  const argFile = path.join(os.tmpdir(), `adobe-mcp-embed-${process.pid}-${files.length}.args`);
  fs.writeFileSync(argFile, `${argLines.join('\n')}\n`);

  try {
    // exiftool exits non-zero when any command in the batch failed, so stderr is
    // parsed either way rather than trusting the exit code alone.
    //
    // Only `Error:` counts. `Warning:` is exiftool reporting malformed EXIF it found
    // in the source — duplicate tags, bad MakerNotes offsets, unknown firmware — and
    // it still writes the XMP. Treating warnings as failures marked hundreds of
    // correctly-written files as failed, verified by reading the XMP back out.
    const result = await run('exiftool', ['-@', argFile], { maxBuffer: 64 * 1024 * 1024 }).catch(
      (error: { stderr?: string }) => ({ stderr: error.stderr ?? String(error) }),
    );
    const stderr = result.stderr ?? '';
    if (stderr.trim().length === 0) return [];

    const failures: EmbedFailure[] = [];
    for (const line of stderr.split('\n')) {
      const match = /^Error: (.*?) - (.*)$/.exec(line.trim());
      if (match) failures.push({ targetPath: match[2] ?? '', message: match[1] ?? line });
    }
    return failures;
  } finally {
    fs.rmSync(argFile, { force: true });
  }
}

/** exiftool refuses to write when the extension contradicts the content. */
export function isFormatMismatch(message: string): boolean {
  return /looks more like/i.test(message);
}

/**
 * Embeds XMP into a file whose extension lies about its format.
 *
 * 21 files in this library are named `.PNG` while holding JPEG data, or the reverse.
 * exiftool decides what it may write from the extension, so it refuses outright.
 * Copying to a temp file named after the *detected* type lets the write through, and
 * the result is copied back under the original name — which must stay as it is,
 * because Lightroom's catalog and the export manifest both reference it.
 */
export async function embedWithDetectedType(
  targetPath: string,
  sidecarPath: string,
): Promise<string | null> {
  try {
    const { stdout } = await run('exiftool', ['-s3', '-FileTypeExtension', targetPath]);
    const extension = stdout.trim().toLowerCase();
    if (extension.length === 0) return 'could not detect the real file type';

    const temp = path.join(os.tmpdir(), `adobe-mcp-retype-${process.pid}-${Date.now()}.${extension}`);
    try {
      fs.copyFileSync(targetPath, temp);
      await run('exiftool', ['-overwrite_original', '-ignoreMinorErrors', `-xmp<=${sidecarPath}`, temp]);
      fs.copyFileSync(temp, targetPath);
      return null;
    } finally {
      fs.rmSync(temp, { force: true });
    }
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr;
    return stderr?.trim() ?? (error instanceof Error ? error.message : String(error));
  }
}

export async function exiftoolVersion(): Promise<string> {
  const { stdout } = await run('exiftool', ['-ver']);
  return stdout.trim();
}
